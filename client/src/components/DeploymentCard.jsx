import React from 'react';
import './DeploymentCard.css';

function DeploymentCard({ deployment }) {
  const { deployInfo = {}, repoUrl, status } = deployment;
  return (
    <div className="deployment-card">
      <h3>{repoUrl}</h3>
      <p>Build: {status}{deployInfo.status && <> · Container: <strong>{deployInfo.status}</strong></>}</p>
      <p>URL: {deployInfo.url ? (
        <a href={deployInfo.url} target="_blank" rel="noopener noreferrer">{deployInfo.url}</a>
      ) : 'N/A'}</p>
      {deployInfo.imageRef && (
        <p>
          Running: <code>{deployInfo.imageRef}</code>
          {deployInfo.commitSha && <> (commit <code>{deployInfo.commitSha.slice(0, 7)}</code>)</>}
        </p>
      )}
      <div className="deployment-actions">
        <button onClick={() => alert('Stop deployment')}>Stop</button>
        <button onClick={() => alert('Restart deployment')}>Restart</button>
        <button onClick={() => alert('Delete deployment')}>Delete</button>
      </div>
    </div>
  );
}

export default DeploymentCard;