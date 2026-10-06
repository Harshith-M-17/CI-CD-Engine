import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { createProject, getProjects } from '../api';
import WebhookSetup from '../components/WebhookSetup';
import '../components/BuildForm.css';
import './Projects.css';

const EMPTY = { name: '', repoUrl: '', branch: 'main', autoDeploy: true };

function Projects() {
  const [projects, setProjects] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [created, setCreated] = useState(null);
  const [error, setError] = useState('');

  const load = () => getProjects().then((data) => setProjects(data.projects), (err) => setError(err.error));
  useEffect(() => {
    load();
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const result = await createProject(form);
      setCreated(result);
      setForm(EMPTY);
      load();
    } catch (err) {
      setError(err.error);
    }
  };

  const update = (key) => (e) =>
    setForm({ ...form, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  return (
    <div className="projects-page">
      <h1>📁 Projects</h1>
      <p className="muted">A project is a GitHub repository + branch. Pushes to that branch build, test and deploy automatically.</p>

      {created && (
        <div className="build-info-card">
          <p>✅ Project <b>{created.project.name}</b> created.</p>
          <WebhookSetup webhook={created.webhook} />
          <Link to={`/projects/${created.project.id}`}>Open project →</Link>
        </div>
      )}

      <div className="build-form-container">
        <form className="build-form" onSubmit={submit}>
          <h3>New project</h3>
          <div className="settings-grid">
            <div className="form-group">
              <label htmlFor="name">Name</label>
              <input id="name" value={form.name} onChange={update('name')} required />
            </div>
            <div className="form-group">
              <label htmlFor="repoUrl">GitHub repository URL</label>
              <input id="repoUrl" value={form.repoUrl} onChange={update('repoUrl')} placeholder="https://github.com/owner/repo" required />
            </div>
            <div className="form-group">
              <label htmlFor="branch">Branch</label>
              <input id="branch" value={form.branch} onChange={update('branch')} required />
            </div>
            <div className="form-group">
              <label className="checkbox-label">
                <input type="checkbox" checked={form.autoDeploy} onChange={update('autoDeploy')} />
                Deploy automatically after a successful build
              </label>
            </div>
          </div>
          {error && <div className="error-message">{error}</div>}
          <button className="submit-btn" type="submit">Create project</button>
        </form>
      </div>

      <div className="projects-list">
        {projects.map((p) => (
          <Link key={p.id} to={`/projects/${p.id}`} className="project-card">
            <h3>{p.name}</h3>
            <p className="muted">{p.repoUrl.replace('https://github.com/', '')} · {p.branch}</p>
            <p>
              Latest build: {p.latestBuild ? `${p.latestBuild.status} (${p.latestBuild.trigger?.source || 'manual'})` : '—'}
            </p>
            <p>Live: {p.liveDeployment?.deployInfo?.url || '—'}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}

export default Projects;
