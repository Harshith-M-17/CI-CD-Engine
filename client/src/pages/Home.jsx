import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import BuildForm from '../components/BuildForm';
import { startBuild } from '../api';
import './Home.css';

function Home() {
  const [successMessage, setSuccessMessage] = useState('');
  const navigate = useNavigate();

  const handleBuildSubmit = async (repoUrl) => {
    try {
      const result = await startBuild(repoUrl);
      setSuccessMessage(`✅ Build started successfully! Build ID: ${result.buildId}`);
      
      // Redirect to dashboard after 2 seconds
      setTimeout(() => {
        navigate('/dashboard');
      }, 2000);
    } catch (error) {
      throw error;
    }
  };

  return (
    <div className="home-page">
      <div className="hero-section">
        <h1 className="hero-title">🚀 CI/CD Platform</h1>
        <p className="hero-subtitle">
          Automated build, test, and deployment for your GitHub repositories
        </p>
      </div>

      <div className="welcome-section">
        <h2>Welcome to Your CI/CD Pipeline</h2>
        <p>
          Enter your GitHub repository URL below to start an automated build and test process.
          Our platform will clone your repository, run Docker-based builds and tests,
          and store the results for easy access.
        </p>
      </div>

      {successMessage && (
        <div className="success-message">
          {successMessage}
        </div>
      )}

      <BuildForm onSubmit={handleBuildSubmit} />

      <div className="features-section">
        <h3>Features</h3>
        <div className="features-grid">
          <div className="feature-card">
            <div className="feature-icon">🔄</div>
            <h4>Automated Builds</h4>
            <p>Clone and build your repository automatically</p>
          </div>
          <div className="feature-card">
            <div className="feature-icon">🧪</div>
            <h4>Test Execution</h4>
            <p>Run tests in isolated Docker containers</p>
          </div>
          <div className="feature-card">
            <div className="feature-icon">📊</div>
            <h4>Build History</h4>
            <p>Track all builds with detailed logs</p>
          </div>
          <div className="feature-card">
            <div className="feature-icon">🚀</div>
            <h4>Deploy Integration</h4>
            <p>Deploy built repositories to your platform with a unique URL (no Docker login required)</p>
          </div>
        </div>
      </div>
    </div>
  );
}

export default Home;
