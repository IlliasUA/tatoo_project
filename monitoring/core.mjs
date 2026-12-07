// Pure monitor decisions; the Worker persists these states before queuing alerts.
export function probeTransition(previous, ok) {
  const state = { status: 'up', failures: 0, successes: 0, ...previous };
  state.failures = ok ? 0 : Math.min(state.failures + 1, 3);
  state.successes = ok ? Math.min(state.successes + 1, 2) : 0;
  const next = state.status === 'up' && state.failures >= 3 ? 'down'
    : state.status === 'down' && state.successes >= 2 ? 'up' : state.status;
  const changed = next !== state.status;
  return { ...state, status: next, changed };
}

export function diskLevel(usedPercent, previous = 'ok') {
  if (usedPercent >= 90) return 'critical';
  if (previous === 'critical' && usedPercent >= 85) return 'critical';
  if (usedPercent >= 80) return 'warning';
  if (previous !== 'ok' && usedPercent >= 75) return 'warning';
  return 'ok';
}

export function validateDisk(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  if (Object.keys(data).sort().join(',') !== 'freeBytes,totalBytes,usedPercent') return false;
  return Number.isSafeInteger(data.totalBytes) && data.totalBytes > 0
    && Number.isSafeInteger(data.freeBytes) && data.freeBytes >= 0
    && data.freeBytes <= data.totalBytes
    && Number.isFinite(data.usedPercent) && data.usedPercent >= 0 && data.usedPercent <= 100
    && Math.abs(data.usedPercent - (1 - data.freeBytes / data.totalBytes) * 100) < 0.1;
}
