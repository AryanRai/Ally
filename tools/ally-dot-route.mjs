// Return a recommendation only. Never send, create, or switch a chat here.
export function chooseProvider(snapshot, workload = 'standard', now = Date.now()) {
  if (!['standard', 'intensive'].includes(workload)) throw new Error('Choose standard or intensive.');
  const fresh = (stamp, ttl) => {
    const age = now - Date.parse(stamp);
    return Number.isFinite(age) && age >= 0 && age <= ttl;
  };
  const percent = n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100;
  const windowCurrent = w => w?.resetsAt == null || (Number.isFinite(w.resetsAt) && w.resetsAt > now);
  const c = snapshot?.codex;
  const cw = Array.isArray(c?.windows) ? c.windows : [];
  let codex = { status: 'unknown', remainingPercent: null };
  if (fresh(c?.checkedAt, 60_000) && cw.length && cw.every(w => windowCurrent(w) && percent(w?.remainingPercent))) {
    const remainingPercent = Math.min(...cw.map(w => w.remainingPercent));
    if (c.status === 'exhausted' && remainingPercent === 0) codex = { status: 'exhausted', remainingPercent };
    if (c.status === 'available' && remainingPercent > 0) codex = { status: 'available', remainingPercent };
  }
  const a = snapshot?.claude;
  const o = a?.observation;
  let claude = { status: 'unknown', remainingPercent: null };
  if (a?.allowanceAvailable === true && a.stale === false && a.status === o?.status && fresh(o?.checkedAt, 300_000) && windowCurrent(o)) {
    const remainingPercent = percent(o.usedPercent) ? 100 - o.usedPercent : null;
    if (o.status === 'rejected') claude = { status: 'exhausted', remainingPercent };
    else if (o.usingOverage === true) claude = { status: 'overage', remainingPercent };
    else if (o.usingOverage === false && ['allowed', 'allowed_warning'].includes(o.status) && remainingPercent !== 0) {
      claude = { status: 'available', remainingPercent };
    }
  }
  const providers = { claude, codex };
  const order = workload === 'intensive' ? ['claude', 'codex'] : ['codex', 'claude'];
  const hasHeadroom = name => providers[name].status === 'available' && (workload === 'standard' || (providers[name].remainingPercent ?? 0) >= 20);
  const recommended = order.find(hasHeadroom) ?? null;
  return {
    workload, recommended, providers,
    reason: recommended ? 'Fresh allowance meets this workload policy; recommend the preferred eligible provider.' : 'No provider has verified allowance for this workload. Unknown, stale, and overage accounts are not automatic candidates.',
    sent: false,
  };
}
