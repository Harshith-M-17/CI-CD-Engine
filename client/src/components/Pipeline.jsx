import PipelineStep from './PipelineStep';
import './Pipeline.css';

function Pipeline({ steps }) {
  const pipelineSteps = [
    {
      name: 'Clone Repository',
      key: 'clone',
      icon: '📥',
      status: steps?.clone?.status || 'pending',
      logs: steps?.clone?.logs || '',
    },
    {
      name: 'Build Image',
      key: 'build',
      icon: '🐳',
      status: steps?.build?.status || 'pending',
      logs: steps?.build?.logs || '',
    },
    {
      name: 'Run Tests',
      key: 'test',
      icon: '🧪',
      status: steps?.test?.status || 'pending',
      logs: steps?.test?.logs || '',
    },
    {
      name: 'Deploy',
      key: 'deploy',
      icon: '🚀',
      status: steps?.deploy?.status || 'pending',
      logs: steps?.deploy?.logs || '',
    },
  ];

  return (
    <div className="pipeline-container">
      <div className="pipeline-header">
        <h3>📊 Pipeline Progress</h3>
        <div className="pipeline-legend">
          <span className="legend-item">
            <span className="legend-dot pending"></span> Not started
          </span>
          <span className="legend-item">
            <span className="legend-dot running"></span> Running
          </span>
          <span className="legend-item">
            <span className="legend-dot success"></span> Success
          </span>
          <span className="legend-item">
            <span className="legend-dot skipped"></span> Skipped
          </span>
          <span className="legend-item">
            <span className="legend-dot failure"></span> Failure
          </span>
        </div>
      </div>
      <div className="pipeline-steps">
        {pipelineSteps.map((step) => (
          <div key={step.key} className="pipeline-step-wrapper">
            <PipelineStep
              step={step.name}
              status={step.status}
              logs={step.logs}
              icon={step.icon}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

export default Pipeline;
