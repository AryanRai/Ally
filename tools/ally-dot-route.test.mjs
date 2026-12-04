import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseProvider } from './ally-dot-route.mjs';
const now = Date.parse('2026-12-04T09:45:00Z');
const stamp = new Date(now).toISOString();
const snapshot = () => ({
  codex: { checkedAt: stamp, status: 'available', windows: [{ remainingPercent: 75 },{remainingPercent: 60}] },
  claude: { status: 'allowed', stale: false, allowanceAvailable: true, observation: { status:'allowed', checkedAt: stamp, usedPercent: 45, usingOverage: false } },
});
test('uses Claude for intensive and Codex for standard, without dispatch', () => {
  const s = snapshot();
  assert.equal(chooseProvider(s,'intensive',now).recommended,'claude');
  const r = chooseProvider(s,'standard',now);
  assert.equal(r.recommended,'codex');
  assert.equal(r.sent,false);
});
test('respects smallest Codex window and does not treat unknown Claude as available', () => {
  const s = snapshot();
  s.codex.status = 'exhausted';
  s.codex.windows[1].remainingPercent = 0;
  s.claude.stale = true;
  const r = chooseProvider(s,'standard',now);
  assert.equal(r.recommended,null);
  assert.equal(r.providers.codex.status,'exhausted');
  assert.equal(r.providers.claude.status,'unknown');
});
test('fresh limits below the intensive budget favor the other provider', () => {
  const s = snapshot();
  s.claude.observation.usedPercent = 87;
  assert.equal(chooseProvider(s,'intensive',now).recommended,'codex');
});
test('rejects paid overage, expired windows, and future readings as routing signals', () => {
  const s = snapshot();
  s.claude.observation.usingOverage = true;
  s.codex.windows[0].resetsAt = now;
  assert.equal(chooseProvider(s,'standard',now).recommended,null);
  assert.equal(chooseProvider(snapshot(),'intensive',now-1).recommended,null);
});
test('a missing Claude percentage is not treated as full allowance', () => {
  const s = snapshot();
  s.claude.observation.usedPercent = null;
  assert.equal(chooseProvider(s,'intensive',now).recommended,'codex');
});
