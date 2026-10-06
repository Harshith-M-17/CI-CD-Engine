import { useState } from 'react';
import './BuildForm.css';

function BuildForm({ onSubmit }) {
  const [repoUrl, setRepoUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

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
      await onSubmit(repoUrl);
      setRepoUrl('');
    } catch (err) {
      setError(err.error || err.message || 'Failed to start build');
    } finally {
      setLoading(false);
    }
  };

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

        {error && <div className="error-message">{error}</div>}

        <button type="submit" className="submit-btn" disabled={loading}>
          {loading ? '🔄 Starting Build...' : '🚀 Start Build'}
        </button>
      </form>
    </div>
  );
}

export default BuildForm;
