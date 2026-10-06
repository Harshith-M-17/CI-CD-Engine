/** "healthy · GET /health → 200 in 12 ms" for a deployment's last health check */
function HealthBadge({ health }) {
  if (!health?.status) return null;
  const ok = health.status === 'healthy';
  return (
    <span className={`health-badge ${ok ? 'healthy' : 'unhealthy'}`} title={health.error || ''}>
      {ok ? '💚 healthy' : '💔 unhealthy'} · GET {health.path}
      {health.httpStatus ? ` → ${health.httpStatus}` : ''}
      {ok && health.latencyMs != null ? ` in ${health.latencyMs} ms` : ''}
    </span>
  );
}

export default HealthBadge;
