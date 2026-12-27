import { requireThat } from './protocol.mjs';

function permits(mode, m) {
  if (mode === 'paused') return false;
  if (mode === 'normal') return true;
  if (m.tier !== 'local') return m.independent === true;
  return mode === 'small' && m.small === true;
}
export function canUse(stations, m) {
  if (!m.device) return true;
  const s = stations[m.device];
  return permits(s.mode, m) && (!s.target || permits(s.target, m));
}

// A force request is a stop intent. Only an executor acknowledgement can free an assignment.
export function stationControl(state, r) {
  const station = state.stations[r.device];
  if (r.action === 'cancel') {
    requireThat(!station.releasing, 'RELEASE_UNCONFIRMED');
    delete station.target;
    delete station.force;
  } else if (r.action === 'confirm') {
    requireThat(station.target, 'NO_PENDING_MODE');
  } else {
    requireThat(!station.target || station.target === r.mode, 'MODE_CONFLICT');
    station.target = r.mode;
    station.force = r.action === 'force';
  }
  const occupants = [];
  for (const t of state.tasks) {
    if (!station.target || !['assigned', 'unknown'].includes(t.state)) continue;
    const a = t.attempts.at(-1);
    const m = state.config.models.find((m) => m.id === a.modelId);
    if (m.device !== r.device || permits(station.target, m)) continue;
    occupants.push({
      taskId: t.taskId,
      attempt: t.attempts.length,
      modelId: m.id,
      runningMs: Math.max(0, r.now - a.started),
      state: t.state,
      reroute: t.reroute,
    });
  }
  let phase = 'ready';
  if (station.target) {
    if (occupants.length) {
      requireThat(r.action !== 'confirm' && !r.released, 'STATION_BUSY');
      phase = station.force ? 'stopping' : 'draining';
    } else if (r.released === true) {
      delete station.releasing;
      station.mode = station.target;
      delete station.target;
      delete station.force;
    } else {
      if (r.released === false) station.releasing = true;
      phase = 'unconfirmed';
    }
  }
  return { device: r.device, mode: station.mode, target: station.target ?? null, phase, occupants };
}
