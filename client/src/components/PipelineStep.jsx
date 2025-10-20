import { useState } from 'react';
import './PipelineStep.css';

function PipelineStep({ step, status, logs, icon }) {
  const [showTooltip, setShowTooltip] = useState(false);

  const getStatusClass = () => {
    switch (status) {
      case 'success':
        return 'step-success';
      case 'failure':
        return 'step-failure';
      case 'skipped':
        return 'step-skipped';
      case 'pending':
      default:
        return 'step-pending';
    }
  };

  const getStatusIcon = () => {
    switch (status) {
      case 'success':
        return '✓';
      case 'failure':
        return '✗';
      case 'skipped':
        return '⊘';
      case 'pending':
      default:
        return '○';
    }
  };

  return (
    <div 
      className="pipeline-step"
      onMouseEnter={() => setShowTooltip(true)}
      onMouseLeave={() => setShowTooltip(false)}
    >
      <div className={`step-indicator ${getStatusClass()}`}>
        {status === 'pending' ? (
          <span className="step-status-icon spinner-svg">
            <svg width="40" height="40" viewBox="0 0 40 40">
              <defs>
                <linearGradient id="spinner-gradient" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#6dd5ed"/>
                  <stop offset="100%" stopColor="#2980b9"/>
                </linearGradient>
              </defs>
              <circle
                className="spinner-fg spinner-arc"
                cx="20" cy="20" r="16" fill="none" stroke="url(#spinner-gradient)" strokeWidth="6"
                strokeDasharray="100" strokeDashoffset="60"
                strokeLinecap="round"
                filter="url(#spinner-shadow)"
              />
              <defs>
                <filter id="spinner-shadow" x="-20%" y="-20%" width="140%" height="140%">
                  <feDropShadow dx="0" dy="2" stdDeviation="2" flood-color="#2980b9" flood-opacity="0.25"/>
                </filter>
              </defs>
            </svg>
          </span>
        ) : status === 'success' ? (
          <span className="step-status-icon fill-status">
            <svg width="80" height="80" viewBox="0 0 80 80">
              <circle cx="40" cy="40" r="36" fill="#27ae60" />
            </svg>
            <span className="status-mark">✓</span>
          </span>
        ) : status === 'failure' ? (
          <span className="step-status-icon fill-status">
            <svg width="80" height="80" viewBox="0 0 80 80">
              <circle cx="40" cy="40" r="36" fill="#e74c3c" />
            </svg>
            <span className="status-mark">✗</span>
          </span>
        ) : status === 'skipped' ? (
          <span className="step-status-icon fill-status">
            <svg width="80" height="80" viewBox="0 0 80 80">
              <circle cx="40" cy="40" r="36" fill="#f39c12" />
            </svg>
            <span className="status-mark">!</span>
          </span>
        ) : (
          <span className="step-status-icon">○</span>
        )}
      </div>
      <div className="step-content">
        <div className="step-icon">{icon}</div>
        <div className="step-name">{step}</div>
      </div>
      {showTooltip && logs && (
        <div className="step-tooltip">
          <div className="tooltip-header">{step} Logs</div>
          <div className="tooltip-content">{logs || 'No logs available'}</div>
        </div>
      )}
    </div>
  );
}

export default PipelineStep;
