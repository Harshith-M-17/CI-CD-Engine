import { useState, useEffect } from 'react';
import BuildCard from '../components/BuildCard';
import { getAllBuilds } from '../api';
import './Dashboard.css';

function Dashboard() {
  const [builds, setBuilds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchBuilds = async () => {
    try {
      const data = await getAllBuilds();
      setBuilds(data.builds || []);
      setError('');
    } catch (err) {
      setError(err.error || 'Failed to fetch builds');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBuilds();

    // Poll for updates every 10 seconds
    const interval = setInterval(() => {
      fetchBuilds();
    }, 10000);

    return () => clearInterval(interval);
  }, []);

  const getStatusCounts = () => {
    const counts = {
      total: builds.length,
      success: builds.filter(b => b.status === 'success').length,
      failed: builds.filter(b => b.status === 'failed').length,
      inProgress: builds.filter(b => b.status === 'in-progress').length,
    };
    return counts;
  };

  const stats = getStatusCounts();

  return (
    <div className="dashboard-page">
      <div className="dashboard-header">
        <h1>📊 Build Dashboard</h1>
        <p>Monitor all your builds in real-time</p>
      </div>

      <div className="stats-container">
        <div className="stat-card">
          <div className="stat-value">{stats.total}</div>
          <div className="stat-label">Total Builds</div>
        </div>
        <div className="stat-card success">
          <div className="stat-value">{stats.success}</div>
          <div className="stat-label">✅ Successful</div>
        </div>
        <div className="stat-card failed">
          <div className="stat-value">{stats.failed}</div>
          <div className="stat-label">❌ Failed</div>
        </div>
        <div className="stat-card progress">
          <div className="stat-value">{stats.inProgress}</div>
          <div className="stat-label">🟡 In Progress</div>
        </div>
      </div>

      {error && (
        <div className="error-banner">
          {error}
        </div>
      )}

      {loading ? (
        <div className="loading-container">
          <div className="spinner"></div>
          <p>Loading builds...</p>
        </div>
      ) : builds.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon">📦</div>
          <h3>No builds yet</h3>
          <p>Start your first build from the home page</p>
        </div>
      ) : (
        <div className="builds-grid">
          {builds.map((build) => (
            <BuildCard key={build._id} build={build} />
          ))}
        </div>
      )}

      <div className="auto-refresh-notice">
        🔄 Auto-refreshing every 10 seconds
      </div>
    </div>
  );
}

export default Dashboard;
