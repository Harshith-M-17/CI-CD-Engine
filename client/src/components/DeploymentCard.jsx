import { useState } from 'react';
import { Link } from 'react-router-dom';
import { deleteDeployment, deploymentAction } from '../api';
import HealthBadge from './HealthBadge';
import './DeploymentCard.css';
import '../pages/Projects.css';

// Which buttons make sense in each state (mirrors the server's state machine)
const ACTIONS_BY_STATE = {
  running: ['stop', 'restart', 'delete'],
  stopped: ['start', 'restart', 'delete'],
  failed: ['start', 'restart', 'delete'],
};

const LABELS = { stop: '⏹ Stop', start: '▶️ Start', restart: '🔁 Restart', delete: '🗑 Delete' };

function DeploymentCard({ deployment, onChanged }) {
  const { _id: buildId, deployInfo = {}, repoUrl } = deployment;
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');

  // Builds deployed before Phase 4 have no state yet; the server fills it in
  const state = deployInfo.state || deployInfo.status || 'unknown';
  const actions = ACTIONS_BY_STATE[state] || [];

  const run = async (action) => {
    if (action === 'delete' && !window.confirm('Delete this deployment? The build artifact is kept, so you can redeploy it.')) {
      return;
    }
    setBusy(action);
    setError('');
    try {
      if (action === 'delete') await deleteDeployment(buildId);
      else await deploymentAction(buildId, action);
    } catch (err) {
      setError(err.error || 'Action failed');
    } finally {
      setBusy(null);
      onChanged?.();
    }
  };

  return (
    <div className="deployment-card">
      <div className="deployment-header">
        <h3>{repoUrl.replace('https://github.com/', '')}</h3>
        <span className={`state-badge state-${state}`}>{busy ? `${busy}ing…` : state}</span>
      </div>
      <p>URL: {state === 'running' && deployInfo.url ? (
        <a href={deployInfo.url} target="_blank" rel="noopener noreferrer">{deployInfo.url}</a>
      ) : <span className="muted">not serving</span>}</p>
      {deployInfo.imageRef && (
        <p>
          Running: <code>{deployInfo.imageRef}</code>
          {deployInfo.commitSha && <> (commit <code>{deployInfo.commitSha.slice(0, 7)}</code>)</>}
        </p>
      )}
      <p><HealthBadge health={deployInfo.health} /></p>
      {deployInfo.error && state !== 'running' && <p className="deployment-error">{deployInfo.error.split('\n')[0]}</p>}
      {error && <p className="deployment-error">{error.split('\n')[0]}</p>}
      <div className="deployment-actions">
        {actions.map((action) => (
          <button
            key={action}
            onClick={() => run(action)}
            disabled={busy !== null}
            className={action === 'delete' ? 'danger' : ''}
          >
            {LABELS[action]}
          </button>
        ))}
        <Link to={`/logs/${buildId}`} className="details-link">Details →</Link>
      </div>
    </div>
  );
}

export default DeploymentCard;
