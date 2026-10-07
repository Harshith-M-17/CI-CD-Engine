import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getProjectDeployments, rollbackProject } from '../api';
import HealthBadge from './HealthBadge';

const RESTORABLE = ['superseded', 'rolled-back', 'stopped', 'deleted'];

const duration = (ms) => (ms == null ? '—' : ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60_000)}m`);

/**
 * Every deploy of the project as a version. Rolling back redeploys that version's
 * existing image (no rebuild) and is itself recorded as a new version.
 * `refreshKey` changes whenever a live event arrives for this project.
 */
function DeploymentHistory({ projectId, refreshKey }) {
  const [versions, setVersions] = useState([]);
  const [message, setMessage] = useState('');

  const load = useCallback(
    () => getProjectDeployments(projectId).then((data) => setVersions(data.deployments), (err) => setMessage(err.error)),
    [projectId],
  );
  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const rollback = async (version) => {
    if (!window.confirm(`Roll back to v${version.version} (${(version.commitSha || '').slice(0, 7)})? Its existing image is redeployed — nothing is rebuilt.`)) {
      return;
    }
    try {
      const result = await rollbackProject(projectId, version._id);
      setMessage(`✅ Rollback queued as v${result.version}`);
      load();
    } catch (err) {
      setMessage(`❌ ${err.error}`);
    }
  };

  return (
    <div className="build-info-card">
      <h3>🚀 Deployments</h3>
      {message && <p>{message}</p>}
      {versions.length === 0 && <p className="muted">No deployments yet.</p>}
      <div className="build-history">
        {versions.map((v) => (
          <div key={v._id} className={`version-row ${v.status === 'running' ? 'live' : ''}`}>
            <strong>v{v.version}</strong>
            <span className={`version-status status-${v.status}`}>{v.status === 'running' ? '● live' : v.status}</span>
            <span>
              {v.kind === 'rollback' ? `↩︎ rollback of v${v.rollbackOfVersion}` : v.trigger === 'auto' ? '🔔 auto' : '👤 manual'}
            </span>
            <code title={v.imageId}>{(v.commitSha || '').slice(0, 7) || '—'}</code>
            <span><HealthBadge health={v.health} /></span>
            <span className="muted">{new Date(v.requestedAt).toLocaleString()} · {duration(v.durationMs)}</span>
            <span>
              <Link to={`/logs/${v.build}`}>build</Link>
              {RESTORABLE.includes(v.status) && v.health?.status === 'healthy' && (
                v.imageAvailable ? (
                  <button className="rollback-btn" onClick={() => rollback(v)}>↩︎ Roll back</button>
                ) : (
                  <span className="muted" title="Image pruned by the retention policy"> image pruned</span>
                )
              )}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default DeploymentHistory;
