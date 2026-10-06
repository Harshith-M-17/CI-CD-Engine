import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import BuildLogs from '../components/BuildLogs';
import Pipeline from '../components/Pipeline';
import { getBuildById, triggerDeploy, refreshDeployInfo } from '../api';
import './Logs.css';

const POLL_FAST = 2000;   // 2s while build/deploy is active
const POLL_SLOW = 10000;  // 10s once settled

// Active = something is actually happening. A deploy step that is 'pending'
// has simply never been started, so it must not trigger fast polling.
const isActive = (b) => {
  if (!b) return false;
  return b.status === 'in-progress' || b.steps?.deploy?.status === 'running';
};

function Logs() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [build, setBuild] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [deploying, setDeploying] = useState(false);
  const [deployMessage, setDeployMessage] = useState('');
  const [deployProgress, setDeployProgress] = useState('');

  // Refs to avoid stale closures and interval stacking
  const intervalRef = useRef(null);
  const buildRef = useRef(null);
  const deployingRef = useRef(false);

  const fetchBuildDetails = useCallback(async () => {
    try {
      const data = await getBuildById(id);
      setBuild(data.build);
      buildRef.current = data.build;
      setError('');
      return data.build;
    } catch (err) {
      setError(err.error || 'Failed to fetch build details');
      return null;
    } finally {
      setLoading(false);
    }
  }, [id]);

  // Start / restart polling with the right interval
  const startPolling = useCallback((fast = false) => {
    // Clear any existing interval first
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }

    const ms = fast ? POLL_FAST : POLL_SLOW;
    intervalRef.current = setInterval(async () => {
      const b = await fetchBuildDetails();
      // If nothing is active anymore and we're in fast mode, downgrade to slow
      if (fast && b && !isActive(b) && !deployingRef.current) {
        startPolling(false);
      }
    }, ms);
  }, [fetchBuildDetails]);

  // Initial fetch + set up polling
  useEffect(() => {
    let cancelled = false;

    (async () => {
      const b = await fetchBuildDetails();
      if (cancelled) return;
      // Start fast polling if build/deploy is active, slow otherwise
      startPolling(isActive(b));
    })();

    return () => {
      cancelled = true;
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [fetchBuildDetails, startPolling]); // both change only when the route id changes

  const handleDeploy = async () => {
    setDeploying(true);
    deployingRef.current = true;
    setDeployMessage('');
    setDeployProgress('Initiating deployment...');

    // Switch to fast polling so the pipeline UI updates in real-time
    startPolling(true);

    // Simulate progress stages while waiting for the API
    const progressStages = [
      { msg: 'Cloning repository for deployment...', delay: 3000 },
      { msg: 'Building Docker image...', delay: 8000 },
      { msg: 'Starting container...', delay: 5000 },
    ];

    const progressTimers = [];
    let cumulativeDelay = 0;
    for (const stage of progressStages) {
      cumulativeDelay += stage.delay;
      const timer = setTimeout(() => {
        // Only update if we're still deploying
        if (deployingRef.current) {
          setDeployProgress(stage.msg);
        }
      }, cumulativeDelay);
      progressTimers.push(timer);
    }

    try {
      const result = await triggerDeploy(id);
      const urlPart = result.url ? ` Available at: ${result.url}` : '';
      setDeployMessage(`✅ ${result.message}${urlPart}`);
      setDeployProgress('');

      // Refresh to get persisted deployInfo
      await fetchBuildDetails();
    } catch (err) {
      setDeployMessage(`❌ ${err.error || err.message || 'Failed to trigger deployment'}`);
      setDeployProgress('');
    } finally {
      setDeploying(false);
      deployingRef.current = false;
      // Clear progress timers
      progressTimers.forEach(clearTimeout);

      // Downgrade polling now that deploy finished
      const latestBuild = buildRef.current;
      if (latestBuild && !isActive(latestBuild)) {
        startPolling(false);
      }
    }
  };

  const handleRefreshDeployInfo = async () => {
    try {
      setDeploying(true);
      deployingRef.current = true;
      await refreshDeployInfo(id);
      setDeployMessage('✅ Deployment info refreshed');
      await fetchBuildDetails();
    } catch (err) {
      setDeployMessage(`❌ ${err.error || err.message || 'Failed to refresh deployment info'}`);
    } finally {
      setDeploying(false);
      deployingRef.current = false;
    }
  };

  const getStatusIcon = (status) => {
    switch (status) {
      case 'success':
        return '✅';
      case 'failed':
        return '❌';
      case 'in-progress':
        return '🟡';
      default:
        return '⚪';
    }
  };

  const formatDate = (dateString) => {
    const date = new Date(dateString);
    return date.toLocaleString();
  };

  if (loading) {
    return (
      <div className="logs-page">
        <div className="loading-container">
          <div className="spinner"></div>
          <p>Loading build details...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="logs-page">
        <div className="error-container">
          <h2>❌ Error</h2>
          <p>{error}</p>
          <button onClick={() => navigate('/dashboard')} className="back-btn">
            ← Back to Dashboard
          </button>
        </div>
      </div>
    );
  }

  if (!build) {
    return (
      <div className="logs-page">
        <div className="error-container">
          <h2>Build not found</h2>
          <button onClick={() => navigate('/dashboard')} className="back-btn">
            ← Back to Dashboard
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="logs-page">
      <div className="logs-header-section">
        <button onClick={() => navigate('/dashboard')} className="back-btn">
          ← Back to Dashboard
        </button>
        <h1>Build Details</h1>
      </div>

      <div className="build-info-card">
        <div className="info-row">
          <span className="info-label">Status:</span>
          <span className={`info-value status-${build.status}`}>
            {getStatusIcon(build.status)} {build.status.toUpperCase()}
          </span>
        </div>
        <div className="info-row">
          <span className="info-label">Repository:</span>
          <a 
            href={build.repoUrl} 
            target="_blank" 
            rel="noopener noreferrer"
            className="info-link"
          >
            {build.repoUrl}
          </a>
        </div>
        <div className="info-row">
          <span className="info-label">Started:</span>
          <span className="info-value">{formatDate(build.createdAt)}</span>
        </div>
        <div className="info-row">
          <span className="info-label">Last Updated:</span>
          <span className="info-value">{formatDate(build.updatedAt)}</span>
        </div>
        {build.deployInfo && build.deployInfo.url && (
          <div className="info-row">
            <span className="info-label">Deployed URL:</span>
            <a
              href={build.deployInfo.url}
              target="_blank"
              rel="noopener noreferrer"
              className="info-link"
            >
              {build.deployInfo.url}
            </a>
          </div>
        )}

        {build.deployInfo && build.deployInfo.containerId && (
          <div className="info-row">
            <span className="info-label">Container:</span>
            <span className="info-value">{build.deployInfo.containerId}</span>
          </div>
        )}

        {build.deployInfo && build.deployInfo.deployedAt && (
          <div className="info-row">
            <span className="info-label">Deployed At:</span>
            <span className="info-value">{formatDate(build.deployInfo.deployedAt)}</span>
          </div>
        )}
      </div>

      {build.status === 'success' && (
        <div className="deploy-section">
          <button 
            onClick={handleDeploy} 
            disabled={deploying}
            className="deploy-btn"
          >
            {deploying ? '🔄 Deploying...' : '🚀 Deploy to Platform'}
          </button>
          {/* If container exists but URL missing, allow refresh */}
          {build.deployInfo && build.deployInfo.containerId && !build.deployInfo.url && (
            <button onClick={handleRefreshDeployInfo} disabled={deploying} className="deploy-btn refresh">
              🔁 Refresh deployment info
            </button>
          )}
          {deployProgress && (
            <div className="deploy-progress">
              <div className="spinner-small"></div>
              <span>{deployProgress}</span>
            </div>
          )}
          {deployMessage && (
            <div className={`deploy-message ${deployMessage.includes('✅') ? 'success' : 'error'}`}>
              {deployMessage}
            </div>
          )}
        </div>
      )}

      <Pipeline steps={build.steps} />

      <BuildLogs logs={build.logs} />

      {(build.status === 'in-progress' || deploying) && (
        <div className="refresh-notice">
          🔄 {deploying ? 'Deployment in progress' : 'Build in progress'}... Auto-refreshing every 2 seconds
        </div>
      )}
    </div>
  );
}

export default Logs;
