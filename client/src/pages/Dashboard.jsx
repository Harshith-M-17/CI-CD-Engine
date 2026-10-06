import { useState, useEffect, useRef, useCallback } from 'react';
import BuildCard from '../components/BuildCard';
import DeploymentCard from '../components/DeploymentCard';
import { getAllBuilds, getAllDeployments } from '../api';
import { useSocketConnected, useUserBuildEvents } from '../realtime';
import './Dashboard.css';

const FALLBACK_POLL_MS = 60000; // only while the live connection is down

function Dashboard() {
  const [builds, setBuilds] = useState([]);
  const [deployments, setDeployments] = useState([]);
  const [loading, setLoading] = useState(true);  // only true on first load
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState('builds');

  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const reloadTimer = useRef(null);
  const connected = useSocketConnected();

  const hasInProgressBuilds = (buildsList) =>
    buildsList.some((b) => b.status === 'queued' || b.status === 'in-progress');

  const fetchBuilds = useCallback(async () => {
    try {
      const data = await getAllBuilds();
      setBuilds(data.builds || []);
      setError('');
    } catch (err) {
      setError(err.error || 'Failed to fetch builds');
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchDeployments = useCallback(async () => {
    try {
      const data = await getAllDeployments();
      setDeployments(data.deployments || []);
      setError('');
    } catch (err) {
      setError(err.error || 'Failed to fetch deployments');
    } finally {
      setLoading(false);
    }
  }, []);

  const reload = useCallback(
    () => (activeTabRef.current === 'builds' ? fetchBuilds() : fetchDeployments()),
    [fetchBuilds, fetchDeployments],
  );

  // Load when the tab changes
  useEffect(() => {
    setLoading(true);
    reload();
  }, [activeTab, reload]);

  // Live: any change to one of my builds (or a reconnect) reloads the list.
  // Bursts of events (one per step) are coalesced into a single reload.
  useUserBuildEvents(() => {
    clearTimeout(reloadTimer.current);
    reloadTimer.current = setTimeout(reload, 300);
  });
  useEffect(() => () => clearTimeout(reloadTimer.current), []);

  // Fallback only: poll slowly while the live connection is down
  useEffect(() => {
    if (connected) return undefined;
    const timer = setInterval(reload, FALLBACK_POLL_MS);
    return () => clearInterval(timer);
  }, [connected, reload]);

  const renderContent = () => {
    if (loading) {
      return (
        <div className="loading-container">
          <div className="spinner"></div>
          <p>Loading...</p>
        </div>
      );
    }

    if (error) {
      return <div className="error-banner">{error}</div>;
    }

    if (activeTab === 'builds') {
      return builds.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon">
            📦
          </div>
          <h3>No builds yet</h3>
          <p>Start your first build from the home page</p>
        </div>
      ) : (
        <div className="builds-grid">
          {builds.map((build) => (
            <BuildCard key={build._id} build={build} />
          ))}
        </div>
      );
    } else if (activeTab === 'deployments') {
      return deployments.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon">
            🚀
          </div>
          <h3>No deployments yet</h3>
          <p>Deploy your first build to see it here</p>
        </div>
      ) : (
        <div className="deployments-grid">
          {deployments.map((deployment) => (
            <DeploymentCard key={deployment._id} deployment={deployment} onChanged={() => fetchDeployments()} />
          ))}
        </div>
      );
    }
  };

  return (
    <div className="dashboard-page">
      <div className="dashboard-header">
        <h1>📊 Build Dashboard</h1>
        <p>Monitor all your builds and deployments in real-time</p>
      </div>

      <div className="tabs-container">
        <button
          className={`tab-button ${activeTab === 'builds' ? 'active' : ''}`}
          onClick={() => setActiveTab('builds')}
        >
          Builds
        </button>
        <button
          className={`tab-button ${activeTab === 'deployments' ? 'active' : ''}`}
          onClick={() => setActiveTab('deployments')}
        >
          Deployments
        </button>
      </div>

      {renderContent()}

      <div className="auto-refresh-notice">
        {connected
          ? `🟢 Live updates${activeTab === 'builds' && hasInProgressBuilds(builds) ? ' — builds in progress' : ''}`
          : '🟠 Live connection lost — refreshing every 60 seconds'}
      </div>
    </div>
  );
}

export default Dashboard;
