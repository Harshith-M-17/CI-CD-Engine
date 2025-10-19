import './BuildLogs.css';

function BuildLogs({ logs }) {
  return (
    <div className="build-logs-container">
      <div className="logs-header">
        <h3>📋 Build Logs</h3>
      </div>
      <div className="logs-content">
        <pre>{logs || 'No logs available'}</pre>
      </div>
    </div>
  );
}

export default BuildLogs;
