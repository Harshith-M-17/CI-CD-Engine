import { useState, useEffect, useRef, useCallback } from 'react';
import BuildCard from '../components/BuildCard';
import DeploymentCard from '../components/DeploymentCard';
import { getAllBuilds, getAllDeployments } from '../api';
import './Dashboard.css';

const POLL_FAST = 3000;   // 3s while builds are queued/running or deployments are changing state
const TRANSITIONAL = ['created', 'starting', 'stopping'];
const POLL_SLOW = 15000;  // 15s when everything is settled

function Dashboard() {
  const [builds, setBuilds] = useState([]);
  const [deployments, setDeployments] = useState([]);
  const [loading, setLoading] = useState(true);  // only true on first load
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState('builds');

  const intervalRef = useRef(null);
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;

  const hasInProgressBuilds = useCallback(
    (buildsList) => buildsList.some((b) => b.status === 'queued' || b.status === 'in-progress'),
    [],
  );

  const fetchBuilds = useCallback(async (isInitial = false) => {
    try {
      const data = await getAllBuilds();
      setBuilds(data.builds || []);
      setError('');
      return data.builds || [];
    } catch (err) {
      setError(err.error || 'Failed to fetch builds');
      return [];
    } finally {
      if (isInitial) setLoading(false);
    }
  }, []);

  const fetchDeployments = useCallback(async (isInitial = false) => {
    try {
      const data = await getAllDeployments();
      setDeployments(data.deployments || []);
      setError('');
      return data.deployments || [];
    } catch (err) {
      setError(err.error || 'Failed to fetch deployments');
    } finally {
      if (isInitial) setLoading(false);
    }
  }, []);

  // Smart polling: adjusts speed based on whether builds are active
  const startPolling = useCallback(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }

    const tick = async () => {
      if (activeTabRef.current === 'builds') {
        const currentBuilds = await fetchBuilds();
        // Re-schedule: fast if there are in-progress builds, slow otherwise
        const ms = hasInProgressBuilds(currentBuilds) ? POLL_FAST : POLL_SLOW;
        if (intervalRef.current) clearInterval(intervalRef.current);
        intervalRef.current = setInterval(tick, ms);
      } else {
        const current = (await fetchDeployments()) || [];
        // Actions run in the worker: poll fast until every deployment has settled
        const changing = current.some((d) => TRANSITIONAL.includes(d.deployInfo?.state));
        if (intervalRef.current) clearInterval(intervalRef.current);
        intervalRef.current = setInterval(tick, changing ? POLL_FAST : POLL_SLOW);
      }
    };

    // Start first tick at a reasonable initial speed
    intervalRef.current = setInterval(tick, POLL_FAST);
  }, [fetchBuilds, fetchDeployments, hasInProgressBuilds]);

  // Initial load + start polling when tab changes
  useEffect(() => {
    setLoading(true);

    if (activeTab === 'builds') {
      fetchBuilds(true).then(() => {
        startPolling();
      });
    } else {
      fetchDeployments(true).then(() => {
        startPolling();
      });
    }

    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [activeTab, fetchBuilds, fetchDeployments, startPolling]); // the callbacks are stable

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
        🔄 {activeTab === 'builds' && hasInProgressBuilds(builds)
          ? 'Active builds detected — refreshing every 3 seconds'
          : 'Auto-refreshing every 15 seconds'}
      </div>
    </div>
  );
}

export default Dashboard;
