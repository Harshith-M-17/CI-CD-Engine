import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import BuildLogs from '../components/BuildLogs';
import Pipeline from '../components/Pipeline';
import { getBuildById, triggerDeploy } from '../api';
import './Logs.css';

function Logs() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [build, setBuild] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [deploying, setDeploying] = useState(false);
  const [deployMessage, setDeployMessage] = useState('');

  const fetchBuildDetails = async () => {
    try {
      const data = await getBuildById(id);
      setBuild(data.build);
      setError('');
    } catch (err) {
      setError(err.error || 'Failed to fetch build details');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBuildDetails();

    // Poll for updates every 5 seconds if build is in progress
    const interval = setInterval(() => {
      if (build?.status === 'in-progress') {
        fetchBuildDetails();
      }
    }, 5000);

    return () => clearInterval(interval);
  }, [id, build?.status]);

  const handleDeploy = async () => {
    setDeploying(true);
    setDeployMessage('');
    
    try {
      const result = await triggerDeploy(id);
      setDeployMessage(`✅ ${result.message}`);
    } catch (err) {
      setDeployMessage(`❌ ${err.error || err.message || 'Failed to trigger deployment'}`);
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
      </div>

      {build.status === 'success' && (
        <div className="deploy-section">
          <button 
            onClick={handleDeploy} 
            disabled={deploying}
            className="deploy-btn"
          >
            {deploying ? '🔄 Deploying...' : '🚀 Deploy to Render'}
          </button>
          {deployMessage && (
            <div className={`deploy-message ${deployMessage.includes('✅') ? 'success' : 'error'}`}>
              {deployMessage}
            </div>
          )}
        </div>
      )}

      <Pipeline steps={build.steps} />

      <BuildLogs logs={build.logs} />

      {build.status === 'in-progress' && (
        <div className="refresh-notice">
          🔄 Build in progress... Auto-refreshing every 5 seconds
        </div>
      )}
    </div>
  );
}

export default Logs;
