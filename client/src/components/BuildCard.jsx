import { useNavigate } from 'react-router-dom';
import './BuildCard.css';

function BuildCard({ build }) {
  const navigate = useNavigate();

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

  const getStatusClass = (status) => {
    switch (status) {
      case 'success':
        return 'status-success';
      case 'failed':
        return 'status-failed';
      case 'in-progress':
        return 'status-progress';
      default:
        return '';
    }
  };

  const formatDate = (dateString) => {
    const date = new Date(dateString);
    return date.toLocaleString();
  };

  const handleViewLogs = () => {
    navigate(`/logs/${build._id}`);
  };

  return (
    <div className="build-card">
      <div className="build-card-header">
        <div className="build-status">
          <span className={`status-badge ${getStatusClass(build.status)}`}>
            {getStatusIcon(build.status)} {build.status.toUpperCase()}
          </span>
        </div>
        <div className="build-time">
          {formatDate(build.createdAt)}
        </div>
      </div>

      <div className="build-card-body">
        <div className="repo-info">
          <span className="repo-label">Repository:</span>
          <a 
            href={build.repoUrl} 
            target="_blank" 
            rel="noopener noreferrer"
            className="repo-link"
          >
            {build.repoUrl}
          </a>
        </div>
      </div>

      <div className="build-card-footer">
        <button onClick={handleViewLogs} className="view-logs-btn">
          📋 View Logs
        </button>
      </div>
    </div>
  );
}

export default BuildCard;
