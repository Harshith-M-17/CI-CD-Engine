import './BuildLogs.css';

function BuildLogs({ logs, live = false }) {
  return (
    <div className="build-logs-container">
      <div className="logs-header">
        <h3>📋 Build Logs {live && <span className="live-dot">● live</span>}</h3>
      </div>
      <div className="logs-content">
        <pre>{logs || 'No logs available'}</pre>
      </div>
    </div>
  );
}

export default BuildLogs;
