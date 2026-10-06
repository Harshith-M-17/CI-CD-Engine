import { useState } from 'react';
import './BuildForm.css';

const DEFAULT_SETTINGS = {
  runtime: 'auto',
  nodeVersion: '24',
  installCommand: '',
  buildCommand: '',
  testCommand: '',
  startCommand: '',
  containerPort: '',
  skipTests: false,
};

// Only send what the user actually set; the API auto-detects everything else
const toConfig = (settings) => {
  const config = {};
  if (settings.runtime !== 'auto') config.runtime = settings.runtime;
  if (settings.nodeVersion !== DEFAULT_SETTINGS.nodeVersion) config.nodeVersion = settings.nodeVersion;
  for (const key of ['installCommand', 'buildCommand', 'startCommand', 'testCommand']) {
    if (settings[key].trim()) config[key] = settings[key].trim();
  }
  if (settings.skipTests) config.testCommand = ''; // "" = skip this step
  if (settings.containerPort) config.containerPort = Number(settings.containerPort);
  return Object.keys(config).length > 0 ? config : undefined;
};

function BuildForm({ onSubmit }) {
  const [repoUrl, setRepoUrl] = useState('');
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const update = (key) => (e) =>
    setSettings((current) => ({
      ...current,
      [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value,
    }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    // Validate GitHub URL (same rule as the API's StartBuildDto)
    const githubUrlPattern = /^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/?$/;
    if (!githubUrlPattern.test(repoUrl)) {
      setError('Please enter a valid GitHub repository URL');
      return;
    }

    setLoading(true);
    try {
      await onSubmit(repoUrl, toConfig(settings));
      setRepoUrl('');
    } catch (err) {
      setError(err.error || err.message || 'Failed to start build');
    } finally {
      setLoading(false);
    }
  };

  const usesRepoDockerfile = settings.runtime === 'dockerfile';

  return (
    <div className="build-form-container">
      <form onSubmit={handleSubmit} className="build-form">
        <div className="form-group">
          <label htmlFor="repoUrl">GitHub Repository URL</label>
          <input
            type="text"
            id="repoUrl"
            value={repoUrl}
            onChange={(e) => setRepoUrl(e.target.value)}
            placeholder="https://github.com/username/repository"
            disabled={loading}
            required
          />
        </div>

        <details className="build-settings">
          <summary>⚙️ Build settings (optional — blank fields are auto-detected)</summary>
          <div className="settings-grid">
            <div className="form-group">
              <label htmlFor="runtime">Runtime</label>
              <select id="runtime" value={settings.runtime} onChange={update('runtime')} disabled={loading}>
                <option value="auto">Auto-detect</option>
                <option value="node">Node.js (generated Dockerfile)</option>
                <option value="dockerfile">Repository Dockerfile</option>
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="nodeVersion">Node.js version</label>
              <select
                id="nodeVersion"
                value={settings.nodeVersion}
                onChange={update('nodeVersion')}
                disabled={loading || usesRepoDockerfile}
              >
                <option value="24">24 (LTS)</option>
                <option value="22">22 (LTS)</option>
              </select>
            </div>
            {[
              ['installCommand', 'Install command', 'npm ci (with lockfile) or npm install'],
              ['buildCommand', 'Build command', 'npm run build (if the script exists)'],
              ['startCommand', 'Start command', 'npm start'],
            ].map(([key, label, placeholder]) => (
              <div className="form-group" key={key}>
                <label htmlFor={key}>{label}</label>
                <input
                  id={key}
                  value={settings[key]}
                  onChange={update(key)}
                  placeholder={usesRepoDockerfile ? 'defined by the Dockerfile' : placeholder}
                  disabled={loading || usesRepoDockerfile}
                />
              </div>
            ))}
            <div className="form-group">
              <label htmlFor="testCommand">Test command</label>
              <input
                id="testCommand"
                value={settings.testCommand}
                onChange={update('testCommand')}
                placeholder="npm test"
                disabled={loading || settings.skipTests}
              />
              <label className="checkbox-label">
                <input type="checkbox" checked={settings.skipTests} onChange={update('skipTests')} />
                Skip tests
              </label>
            </div>
            <div className="form-group">
              <label htmlFor="containerPort">Container port</label>
              <input
                id="containerPort"
                type="number"
                min="1"
                max="65535"
                value={settings.containerPort}
                onChange={update('containerPort')}
                placeholder="3000 (passed to the app as PORT)"
                disabled={loading}
              />
            </div>
          </div>
        </details>

        {error && <div className="error-message">{error}</div>}

        <button type="submit" className="submit-btn" disabled={loading}>
          {loading ? '🔄 Starting Build...' : '🚀 Start Build'}
        </button>
      </form>
    </div>
  );
}

export default BuildForm;
