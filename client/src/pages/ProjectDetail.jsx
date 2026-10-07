import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { buildProject, getProject, getProjectBuilds, rotateWebhookSecret, updateProject } from '../api';
import WebhookSetup from '../components/WebhookSetup';
import EnvVars from '../components/EnvVars';
import HealthBadge from '../components/HealthBadge';
import DeploymentHistory from '../components/DeploymentHistory';
import { useSocketConnected, useUserBuildEvents } from '../realtime';
import './Projects.css';

function TriggerBadge({ trigger }) {
  if (trigger?.source === 'webhook') {
    return <span className="trigger-badge webhook" title={trigger.message || ''}>🔔 push{trigger.pusher ? ` by ${trigger.pusher}` : ''}</span>;
  }
  return <span className="trigger-badge manual">👤 manual</span>;
}

function ProjectDetail() {
  const { id } = useParams();
  const [project, setProject] = useState(null);
  const [builds, setBuilds] = useState([]);
  const [webhook, setWebhook] = useState(null);
  const [branch, setBranch] = useState('');
  const [healthPath, setHealthPath] = useState('');
  const [startupTimeout, setStartupTimeout] = useState(60);
  const [message, setMessage] = useState('');
  const [eventCount, setEventCount] = useState(0); // bumps on live events → history reloads

  const load = useCallback(async () => {
    try {
      const [p, b] = await Promise.all([getProject(id), getProjectBuilds(id)]);
      setProject(p.project);
      setBuilds(b.builds);
      return b.builds;
    } catch (err) {
      setMessage(err.error);
      return [];
    }
  }, [id]);

  const connected = useSocketConnected();
  useEffect(() => {
    load();
  }, [load]);

  // Live: reload when one of this project's builds changes (or after a reconnect)
  useUserBuildEvents((event) => {
    if (!event || event.projectId === id) {
      load();
      setEventCount((n) => n + 1);
    }
  });

  // Fallback only: poll slowly while the live connection is down
  useEffect(() => {
    if (connected) return undefined;
    const timer = setInterval(load, 60000);
    return () => clearInterval(timer);
  }, [connected, load]);

  useEffect(() => {
    if (project) {
      setBranch(project.branch);
      setHealthPath(project.healthCheckPath || '');
      setStartupTimeout(project.startupTimeoutSeconds || 60);
    }
  }, [project]);

  const run = async (action, success) => {
    setMessage('');
    try {
      await action();
      setMessage(success);
      load();
    } catch (err) {
      setMessage(`❌ ${err.error}`);
    }
  };

  if (!project) return <div className="projects-page"><p>{message || 'Loading…'}</p></div>;

  return (
    <div className="projects-page">
      <Link to="/projects">← Projects</Link>
      <h1>{project.name}</h1>
      <p className="muted">
        <a href={project.repoUrl} target="_blank" rel="noopener noreferrer">{project.repoUrl}</a> · branch <code>{project.branch}</code>
      </p>

      <div className="build-info-card">
        <p>
          Live deployment:{' '}
          {project.liveDeployment?.deployInfo?.url ? (
            <a href={project.liveDeployment.deployInfo.url} target="_blank" rel="noopener noreferrer">
              {project.liveDeployment.deployInfo.url}
            </a>
          ) : '—'}
          {project.liveDeployment?.commitSha && <> (commit <code>{project.liveDeployment.commitSha.slice(0, 7)}</code>)</>}{' '}
          <HealthBadge health={project.liveDeployment?.deployInfo?.health} />
        </p>
        <div className="project-actions">
          <button onClick={() => run(() => buildProject(id), '✅ Build queued')}>▶️ Build now</button>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={project.autoDeploy}
              onChange={(e) => run(() => updateProject(id, { autoDeploy: e.target.checked }), '✅ Saved')}
            />
            Auto-deploy
          </label>
          <span>
            Branch <input value={branch} onChange={(e) => setBranch(e.target.value)} size={12} />
            <button disabled={branch === project.branch} onClick={() => run(() => updateProject(id, { branch }), '✅ Branch saved')}>Save</button>
          </span>
        </div>
        {message && <p>{message}</p>}
      </div>

      <div className="build-info-card">
        <h3>💓 Health check</h3>
        <p className="muted">
          After a deploy starts, DeployForge requests this path until it answers. Empty = "/" and any answer
          below 500; a custom path must answer 2xx/3xx.
        </p>
        <div className="project-actions">
          <span>
            Path <input value={healthPath} onChange={(e) => setHealthPath(e.target.value)} placeholder="/" size={14} />
          </span>
          <span>
            Startup timeout <input type="number" min={5} max={600} value={startupTimeout} onChange={(e) => setStartupTimeout(Number(e.target.value))} style={{ width: '5rem' }} /> s
          </span>
          <button
            onClick={() =>
              run(
                () => updateProject(id, { healthCheckPath: healthPath.trim() || null, startupTimeoutSeconds: startupTimeout }),
                '✅ Health check saved — applies on the next deploy',
              )
            }
          >
            Save
          </button>
        </div>
      </div>

      <DeploymentHistory projectId={id} refreshKey={eventCount} />

      <EnvVars projectId={id} />

      <div className="build-info-card">
        <h3>Webhook</h3>
        <p>Payload URL: <code>{project.webhookUrl}</code></p>
        {webhook ? (
          <WebhookSetup webhook={webhook} />
        ) : (
          <button
            onClick={() =>
              window.confirm('Create a new secret? GitHub deliveries signed with the old one will be rejected.') &&
              run(async () => setWebhook((await rotateWebhookSecret(id)).webhook), '✅ New secret created — update it in GitHub')
            }
          >
            🔑 Rotate secret
          </button>
        )}
      </div>

      <h2>Build history</h2>
      <div className="build-history">
        {builds.map((b) => (
          <Link key={b._id} to={`/logs/${b._id}`} className="history-row">
            <span className={`status-badge status-${b.status}`}>{b.status}</span>
            <TriggerBadge trigger={b.trigger} />
            <code>{(b.commitSha || b.trigger?.commitSha || '').slice(0, 7) || '—'}</code>
            <span className="history-message">{b.trigger?.message || ''}</span>
            <span className="muted">{b.deployInfo?.state ? `deploy: ${b.deployInfo.state}` : ''}</span>
            <span className="muted">{new Date(b.createdAt).toLocaleString()}</span>
          </Link>
        ))}
        {builds.length === 0 && <p className="muted">No builds yet. Push to {project.branch} or click Build now.</p>}
      </div>
    </div>
  );
}

export default ProjectDetail;
