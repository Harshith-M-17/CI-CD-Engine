import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import BuildLogs from '../components/BuildLogs';
import Pipeline from '../components/Pipeline';
import { getBuildById, triggerDeploy, refreshDeployInfo } from '../api';
import { useBuildStream, useSocketConnected } from '../realtime';
import HealthBadge from '../components/HealthBadge';
import './Logs.css';
import './Projects.css';

const FALLBACK_POLL_MS = 30000; // only while the live connection is down
const MAX_LIVE_LOG = 200_000; // characters of streamed output kept in memory

// Active = something is actually happening (queued, building, deploy action in flight)
const isActive = (b) => {
  if (!b) return false;
  return (
    b.status === 'queued' ||
    b.status === 'in-progress' ||
    b.steps?.deploy?.status === 'running' ||
    ['created', 'starting', 'health-checking', 'stopping'].includes(b.deployInfo?.state)
  );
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
  // Output streamed since the last REST load (the next load includes it once the step ends)
  const [liveLog, setLiveLog] = useState('');
  const connected = useSocketConnected();

  const fetchBuildDetails = useCallback(async () => {
    try {
      const data = await getBuildById(id);
      setBuild(data.build);
      setError('');
      return data.build;
    } catch (err) {
      setError(err.error || 'Failed to fetch build details');
      return null;
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchBuildDetails();
  }, [fetchBuildDetails]);

  // Live updates: a status change reloads the build from REST (the source of
  // truth); log chunks are appended as they arrive. After a reconnect we reload,
  // because events sent while disconnected are not replayed.
  useBuildStream(id, {
    onBuild: () => {
      setLiveLog('');
      fetchBuildDetails();
    },
    onLog: (chunk) => setLiveLog((current) => (current + chunk).slice(-MAX_LIVE_LOG)),
    onReconnect: () => {
      setLiveLog('');
      fetchBuildDetails();
    },
  });

  // Fallback only: poll slowly while the live connection is down
  useEffect(() => {
    if (connected) return undefined;
    const timer = setInterval(fetchBuildDetails, FALLBACK_POLL_MS);
    return () => clearInterval(timer);
  }, [connected, fetchBuildDetails]);

  const handleDeploy = async () => {
    setDeploying(true);
    setDeployMessage('');
    setDeployProgress('Queuing deployment...');
    try {
      const result = await triggerDeploy(id);
      // 202 Accepted: the worker deploys it; live events update this page
      setDeployMessage(`✅ ${result.message} — the worker is starting the container`);
    } catch (err) {
      setDeployMessage(`❌ ${err.error || err.message || 'Failed to trigger deployment'}`);
    } finally {
      setDeploying(false);
      setDeployProgress('');
    }
  };

  const handleRefreshDeployInfo = async () => {
    try {
      setDeploying(true);
      await refreshDeployInfo(id);
      setDeployMessage('✅ Deployment info refreshed');
      await fetchBuildDetails();
    } catch (err) {
      setDeployMessage(`❌ ${err.error || err.message || 'Failed to refresh deployment info'}`);
    } finally {
      setDeploying(false);
    }
  };

  const getStatusIcon = (status) => {
    switch (status) {
      case 'success':
        return '✅';
      case 'failed':
        return '❌';
      case 'queued':
        return '⏳';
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

  // Only a tested, kept image can be deployed
  const artifact = build.artifact;
  const canDeploy = artifact?.status === 'available';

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
        {build.commitSha && (
          <div className="info-row">
            <span className="info-label">Commit:</span>
            <a
              href={`${build.repoUrl.replace(/(\.git)?\/?$/, '')}/commit/${build.commitSha}`}
              target="_blank"
              rel="noopener noreferrer"
              className="info-link"
            >
              {build.commitSha.slice(0, 7)}
            </a>
            {build.branch && <span className="info-value"> on {build.branch}</span>}
          </div>
        )}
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
            <span className="info-value">
              {build.deployInfo.containerName || build.deployInfo.containerId.slice(0, 12)}
              {(build.deployInfo.state || build.deployInfo.status) && (
                <span className={`container-status container-${build.deployInfo.state || build.deployInfo.status}`}>
                  {build.deployInfo.state || build.deployInfo.status}
                </span>
              )}
            </span>
          </div>
        )}

        {build.deployInfo?.health?.status && (
          <div className="info-row">
            <span className="info-label">Health:</span>
            <HealthBadge health={build.deployInfo.health} />
          </div>
        )}

        {build.deployInfo && build.deployInfo.containerPort && (
          <div className="info-row">
            <span className="info-label">Ports:</span>
            <span className="info-value">
              localhost:{build.deployInfo.hostPort} → container:{build.deployInfo.containerPort}
            </span>
          </div>
        )}

        {build.deployInfo && build.deployInfo.deployedAt && (
          <div className="info-row">
            <span className="info-label">Deployed At:</span>
            <span className="info-value">{formatDate(build.deployInfo.deployedAt)}</span>
          </div>
        )}
      </div>

      {build.config && build.config.runtime && (
        <div className="build-info-card">
          <h3 className="card-title">⚙️ Build settings used</h3>
          {[
            ['Runtime', build.config.runtime === 'node' ? 'Node.js (generated Dockerfile)' : 'Repository Dockerfile'],
            ['Node.js', build.config.nodeVersion],
            ['Install', build.config.installCommand],
            ['Build', build.config.buildCommand],
            ['Test', build.config.testCommand],
            ['Start', build.config.startCommand],
            ['Container port', build.config.containerPort],
          ]
            .filter(([, value]) => value !== null && value !== undefined)
            .map(([label, value]) => (
              <div className="info-row" key={label}>
                <span className="info-label">{label}:</span>
                {value === '' ? (
                  <span className="info-value muted">skipped</span>
                ) : (
                  <code className="info-value">{value}</code>
                )}
              </div>
            ))}
        </div>
      )}

      {artifact && artifact.imageRef && (
        <div className="build-info-card artifact-card">
          <h3 className="card-title">📦 Artifact</h3>
          <div className="info-row">
            <span className="info-label">Status:</span>
            <span className={`artifact-status artifact-${artifact.status}`}>{artifact.status}</span>
          </div>
          <div className="info-row">
            <span className="info-label">Image:</span>
            <code className="info-value">{artifact.imageRef}</code>
          </div>
          {artifact.imageId && (
            <div className="info-row">
              <span className="info-label">Image ID:</span>
              <code className="info-value" title={artifact.imageId}>
                {artifact.imageId.replace('sha256:', '').slice(0, 12)}
              </code>
              {artifact.sizeBytes && (
                <span className="info-value"> · {(artifact.sizeBytes / 1e6).toFixed(0)} MB</span>
              )}
            </div>
          )}
        </div>
      )}

      {build.status === 'success' && (
        <div className="deploy-section">
          <button
            onClick={handleDeploy}
            disabled={deploying || !canDeploy}
            className="deploy-btn"
          >
            {deploying
              ? '🔄 Deploying...'
              : build.deployInfo?.containerId
                ? '🚀 Redeploy'
                : '🚀 Deploy to Platform'}
          </button>
          {!canDeploy && (
            <div className="deploy-note">
              No deployable artifact (status: {artifact?.status || 'none'}). Start a new build of
              this repository to deploy it. Deploys never rebuild code.
            </div>
          )}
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

      <BuildLogs logs={(build.logs || '') + liveLog} live={isActive(build) && connected} />

      {isActive(build) && (
        <div className="refresh-notice">
          {connected
            ? '🟢 Live — status and output stream in as they happen'
            : '🟠 Live connection lost — refreshing every 30 seconds until it is back'}
        </div>
      )}
    </div>
  );
}

export default Logs;
