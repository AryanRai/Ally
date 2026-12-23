// Direct client for the local Antigravity 2.0+ hub Language Server (Connect-RPC),
// adapted from tysonnbt/Antigravity-Deck so Ally can create, continue, stream,
// cancel, and list models for live Antigravity desktop app conversations.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AgentModel } from './types.js';

const LS_SERVICE_PATH = '/exa.language_server_pb.LanguageServerService';
const CONNECT_FLAG_DATA = 0x00;
const FALLBACK_MODEL_ID = 'MODEL_PLACEHOLDER_M26';

export interface AntigravityLsConnection {
  pid: string;
  port: number;
  csrfToken: string;
  useTls: boolean;
  host: string;
  defaultModel?: string;
}

export interface AntigravityCascadeStatus {
  status: string;
  stepCount: number;
  trajectoryId: string | null;
  summary: string | null;
}

export interface AntigravityMediaItem {
  mimeType: string;
  inlineData: string;
}

export interface AntigravityStepsPage {
  steps: any[];
  apiStartedAt: number;
}

// ---------------------------------------------------------------------------
// Low-level Connect-RPC transport (http/https.request so self-signed TLS works)
// ---------------------------------------------------------------------------

function baseHeaders(csrfToken: string, contentType = 'application/json'): Record<string, string> {
  return {
    'Content-Type': contentType,
    'Connect-Protocol-Version': '1',
    'X-Codeium-Csrf-Token': csrfToken,
  };
}

function connectPost(
  conn: Pick<AntigravityLsConnection, 'host' | 'port' | 'useTls' | 'csrfToken'>,
  method: string,
  body: string,
  timeoutMs = 15000,
  signal?: AbortSignal,
): Promise<{ ok: boolean; status: number; statusText: string; body: string }> {
  return new Promise((resolve, reject) => {
    const transport = conn.useTls ? https : http;
    const req = transport.request(
      {
        hostname: conn.host,
        port: conn.port,
        path: `${LS_SERVICE_PATH}/${method}`,
        method: 'POST',
        headers: {
          ...baseHeaders(conn.csrfToken),
          'Content-Length': String(Buffer.byteLength(body)),
        },
        timeout: timeoutMs,
        ...(conn.useTls ? { rejectUnauthorized: false } : {}),
      },
      res => {
        const chunks: Buffer[] = [];
        res.on('data', c => chunks.push(c));
        res.on('error', reject);
        res.on('end', () => {
          const full = Buffer.concat(chunks).toString('utf8');
          const status = res.statusCode ?? 0;
          resolve({
            ok: status >= 200 && status < 300,
            status,
            statusText: res.statusMessage ?? '',
            body: full,
          });
        });
      },
    );

    const onAbort = () => {
      req.destroy(new Error('Aborted'));
    };
    if (signal) {
      if (signal.aborted) { onAbort(); return; }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    const cleanup = () => { if (signal) signal.removeEventListener('abort', onAbort); };

    req.on('error', err => { cleanup(); reject(err); });
    req.on('timeout', () => { cleanup(); req.destroy(); reject(new Error(`Antigravity LS timeout (${method})`)); });
    req.on('close', cleanup);
    req.write(body);
    req.end();
  });
}

export async function callAntigravityApi<T = any>(
  conn: Pick<AntigravityLsConnection, 'host' | 'port' | 'useTls' | 'csrfToken'>,
  method: string,
  body: Record<string, unknown> = {},
  timeoutMs = 15000,
): Promise<T> {
  const res = await connectPost(conn, method, JSON.stringify(body), timeoutMs);
  if (!res.ok) {
    throw new Error(`Antigravity LS ${method} failed (${res.status}): ${res.body.slice(0, 200)}`);
  }
  try {
    return JSON.parse(res.body) as T;
  } catch (err) {
    throw new Error(`Antigravity LS ${method} parse error: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function callAntigravityStream(
  conn: Pick<AntigravityLsConnection, 'host' | 'port' | 'useTls' | 'csrfToken'>,
  method: string,
  body: Record<string, unknown> = {},
  timeoutMs = 120000,
  signal?: AbortSignal,
): Promise<{ status: number; data: string }> {
  const res = await connectPost(conn, method, JSON.stringify(body), timeoutMs, signal);
  if (!res.ok) {
    throw new Error(`Antigravity LS ${method} failed (${res.status}): ${res.body.slice(0, 200)}`);
  }
  return { status: res.status, data: res.body };
}

/** Fire-and-forget for streaming interaction RPCs where stream close means accepted. */
export function callAntigravityFireAndForget(
  conn: Pick<AntigravityLsConnection, 'host' | 'port' | 'useTls' | 'csrfToken'>,
  method: string,
  body: Record<string, unknown> = {},
): Promise<{ ok: boolean; status?: number; error?: string }> {
  return new Promise(resolve => {
    const data = JSON.stringify(body);
    const transport = conn.useTls ? https : http;
    const req = transport.request(
      {
        hostname: conn.host,
        port: conn.port,
        path: `${LS_SERVICE_PATH}/${method}`,
        method: 'POST',
        headers: {
          ...baseHeaders(conn.csrfToken),
          'Content-Length': String(Buffer.byteLength(data)),
        },
        timeout: 3000,
        ...(conn.useTls ? { rejectUnauthorized: false } : {}),
      },
      res => {
        res.resume();
        res.on('end', () => resolve({ ok: (res.statusCode ?? 500) < 400, status: res.statusCode }));
      },
    );
    req.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ECONNRESET' || err.message.includes('socket hang up')) {
        resolve({ ok: true, status: 0 });
      } else {
        resolve({ ok: false, error: err.message });
      }
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: 'timeout' }); });
    req.write(data);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// Connect 5-byte envelope streaming (StreamAgentStateUpdates)
// ---------------------------------------------------------------------------

export function encodeConnectEnvelope(jsonBody: Record<string, unknown>): Buffer {
  const payload = Buffer.from(JSON.stringify(jsonBody), 'utf8');
  const envelope = Buffer.allocUnsafe(5 + payload.length);
  envelope[0] = CONNECT_FLAG_DATA;
  envelope.writeUInt32BE(payload.length, 1);
  payload.copy(envelope, 5);
  return envelope;
}

export function subscribeAntigravityAgentState(
  conn: Pick<AntigravityLsConnection, 'host' | 'port' | 'useTls' | 'csrfToken'>,
  conversationId: string,
  onUpdate: () => void,
): () => void {
  let destroyed = false;
  let activeReq: http.ClientRequest | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  const subscriberId = crypto.randomUUID();

  const teardown = () => {
    destroyed = true;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    if (activeReq) { try { activeReq.destroy(); } catch { /* ignore */ } activeReq = null; }
  };

  const connect = async () => {
    if (destroyed) return;
    const body = encodeConnectEnvelope({ conversationId, subscriberId });
    const transport = conn.useTls ? https : http;
    try {
      const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
        const req = transport.request(
          {
            hostname: conn.host,
            port: conn.port,
            path: `${LS_SERVICE_PATH}/StreamAgentStateUpdates`,
            method: 'POST',
            headers: {
              ...baseHeaders(conn.csrfToken, 'application/connect+json'),
              'Content-Length': String(body.length),
            },
            ...(conn.useTls ? { rejectUnauthorized: false } : {}),
          },
          resolve,
        );
        activeReq = req;
        req.on('error', reject);
        req.write(body);
        req.end();
      });

      if ((res.statusCode ?? 500) >= 400) {
        res.resume();
        if (!destroyed) retryTimer = setTimeout(connect, 5000);
        return;
      }

      // Only that something changed matters. The first update holds the whole chat (172 MB for a long one), so none are kept.
      const header = Buffer.alloc(5);
      let have = 0, left = 0;
      for await (const chunk of res) {
        if (destroyed) break;
        const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        for (let at = 0; at < part.length;) {
          if (have < 5) {
            const n = part.copy(header, have, at, at + 5 - have);
            have += n; at += n;
            if (have < 5) break;
            left = header.readUInt32BE(1);
          }
          const n = Math.min(left, part.length - at);
          left -= n; at += n;
          if (left) break;
          have = 0;
          if (header[0] === CONNECT_FLAG_DATA) onUpdate();
        }
      }
    } catch {
      if (!destroyed) retryTimer = setTimeout(connect, 5000);
    }
  };

  void connect();
  return teardown;
}

// ---------------------------------------------------------------------------
// Hub process & port auto-detection
// ---------------------------------------------------------------------------

// The standalone app publishes authenticated loopback endpoints in this directory.
export async function findAntigravityDesktopHub(home = os.homedir()): Promise<AntigravityLsConnection | null> {
  const dir = path.join(home, '.gemini', 'antigravity', 'daemon');
  const files = await fsp.readdir(dir).catch(() => []);
  const candidates = await Promise.all(files.filter(file => /^hub_\d+\.json$/.test(file)).map(async file => {
    try {
      const { pid, httpsPort, httpPort, csrfToken } = JSON.parse(await fsp.readFile(path.join(dir, file), 'utf8'));
      if (!Number.isSafeInteger(pid) || pid <= 0 || typeof csrfToken !== 'string' || !csrfToken.trim()) return null;
      process.kill(pid, 0); // Stale manifests remain after the app exits.
      for (const { port, useTls } of [{ port: httpsPort, useTls: true }, { port: httpPort, useTls: false }]) {
        if (!Number.isInteger(port) || port <= 0 || port > 65535) continue;
        const conn: AntigravityLsConnection = { pid: String(pid), port, useTls, csrfToken, host: '127.0.0.1' };
        const result = await connectPost(conn, 'GetUserStatus', '{}', 1500).catch(() => null);
        if (result?.ok && JSON.parse(result.body)?.userStatus) return conn;
      }
    } catch { /* The app may be replacing this manifest during startup. */ }
    return null;
  }));
  return candidates.find(conn => conn !== null) ?? null;
}

const HUB_CACHE_TTL_MS = 5_000;
let cachedHub: { conn: AntigravityLsConnection | null; checkedAt: number } | null = null;
let inflightDetect: Promise<AntigravityLsConnection | null> | null = null;

export function clearAntigravityHubCache(): void {
  cachedHub = null;
}

export async function detectAntigravityHub(force = false): Promise<AntigravityLsConnection | null> {
  if (!force && cachedHub && Date.now() - cachedHub.checkedAt < HUB_CACHE_TTL_MS) {
    return cachedHub.conn;
  }
  if (inflightDetect) return inflightDetect;

  inflightDetect = (async () => {
    try {
      const conn = await findAntigravityDesktopHub();
      cachedHub = { conn, checkedAt: Date.now() };
      return conn;
    } finally {
      inflightDetect = null;
    }
  })();

  return inflightDetect;
}

// ---------------------------------------------------------------------------
// High-level Cascade & Model operations
// ---------------------------------------------------------------------------

export async function listAntigravityLsModels(
  conn: Pick<AntigravityLsConnection, 'host' | 'port' | 'useTls' | 'csrfToken'>,
): Promise<{ models: AgentModel[]; defaultModel: string }> {
  const data = await callAntigravityApi<any>(conn, 'GetCascadeModelConfigData', {});
  const configs: any[] = (data.clientModelConfigs ?? []).filter((m: any) => !m?.disabled);
  const byLabel = new Map<string, any>();
  for (const m of configs) {
    if (m?.label) byLabel.set(m.label, m);
  }

  const ordered: any[] = [];
  const used = new Set<string>();
  const primarySort = (data.clientModelSorts ?? [])[0];
  if (primarySort?.groups) {
    for (const g of primarySort.groups) {
      for (const label of g.modelLabels ?? []) {
        const m = byLabel.get(label);
        if (m && !used.has(m.label)) {
          used.add(m.label);
          ordered.push(m);
        }
      }
    }
  }
  for (const m of configs) {
    if (m?.label && !used.has(m.label)) {
      used.add(m.label);
      ordered.push(m);
    }
  }

  const models: AgentModel[] = [{ id: 'default', name: 'Default', description: 'Antigravity default model' }];
  for (const m of ordered) {
    const id = m.modelOrAlias?.model || m.modelOrAlias?.alias || '';
    if (!id) continue;
    models.push({
      id,
      name: m.label || id,
      description: m.tagTitle || undefined,
    });
  }
  const defaultModel = data.defaultOverrideModelConfig?.modelOrAlias?.model || ordered[0]?.modelOrAlias?.model || FALLBACK_MODEL_ID;
  return { models, defaultModel };
}

export async function startAntigravityCascade(
  conn: Pick<AntigravityLsConnection, 'host' | 'port' | 'useTls' | 'csrfToken'>,
  cwd?: string,
): Promise<string> {
  const body: Record<string, unknown> = {
    source: 'CORTEX_TRAJECTORY_SOURCE_CASCADE_CLIENT',
    trajectoryType: 'CORTEX_TRAJECTORY_TYPE_CASCADE',
  };
  if (cwd && fs.existsSync(cwd)) {
    try {
      body.workspaceUris = [pathToFileURL(cwd).href];
    } catch { /* ignore invalid cwd */ }
  }
  const res = await callAntigravityApi<{ cascadeId?: string }>(conn, 'StartCascade', body);
  if (!res.cascadeId) throw new Error('Antigravity LS StartCascade did not return a cascadeId');
  return res.cascadeId;
}

export function encodeLocalImagesAsMedia(images?: string[]): AntigravityMediaItem[] {
  if (!images?.length) return [];
  const media: AntigravityMediaItem[] = [];
  for (const file of images) {
    try {
      const mimeType = /\.jpe?g$/i.test(file)
        ? 'image/jpeg'
        : /\.gif$/i.test(file)
          ? 'image/gif'
          : /\.webp$/i.test(file)
            ? 'image/webp'
            : 'image/png';
      media.push({ mimeType, inlineData: fs.readFileSync(file).toString('base64') });
    } catch { /* skip unreadable image */ }
  }
  return media;
}

export async function sendAntigravityMessage(
  conn: AntigravityLsConnection,
  cascadeId: string,
  text: string,
  opts: { model?: string; images?: string[]; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<{ status: number; data: string }> {
  let modelId = opts.model && opts.model !== 'default' ? opts.model : conn.defaultModel;
  if (!modelId) {
    try {
      const { defaultModel } = await listAntigravityLsModels(conn);
      conn.defaultModel = defaultModel;
      modelId = defaultModel;
    } catch {
      modelId = FALLBACK_MODEL_ID;
    }
  }

  const body: Record<string, unknown> = {
    metadata: {},
    cascadeId,
    items: [{ text }],
    cascadeConfig: {
      plannerConfig: {
        plannerTypeConfig: { case: 'conversational', value: {} },
        planModel: modelId,
        requestedModel: { modelId },
      },
    },
  };

  const media = encodeLocalImagesAsMedia(opts.images);
  if (media.length) body.media = media;

  return callAntigravityStream(conn, 'SendUserCascadeMessage', body, opts.timeoutMs ?? 180000, opts.signal);
}

export async function cancelAntigravityCascade(
  conn: Pick<AntigravityLsConnection, 'host' | 'port' | 'useTls' | 'csrfToken'>,
  cascadeId: string,
): Promise<void> {
  await callAntigravityApi(conn, 'CancelCascadeInvocation', { cascadeId }, 5000);
}

export interface AntigravityTrajectorySummary {
  status?: string;
  stepCount?: number;
  trajectoryId?: string;
  summary?: string;
  createdTime?: string;
  lastModifiedTime?: string;
  trajectoryType?: string;
  trajectoryMetadata?: { parentConversationId?: string };
}

export async function listAntigravityTrajectories(conn: AntigravityLsConnection): Promise<Record<string, AntigravityTrajectorySummary>> {
  const data = await callAntigravityApi<{ trajectorySummaries?: Record<string, AntigravityTrajectorySummary> }>(
    conn, 'GetAllCascadeTrajectories', {}, 10000,
  );
  return data.trajectorySummaries ?? {};
}

export async function getAntigravityCascadeStatus(
  conn: AntigravityLsConnection,
  cascadeId: string,
): Promise<AntigravityCascadeStatus | null> {
  const info = (await listAntigravityTrajectories(conn))[cascadeId];
  if (!info) return null;
  return {
    status: info.status ?? '',
    stepCount: info.stepCount ?? 0,
    trajectoryId: info.trajectoryId ?? null,
    summary: info.summary ?? null,
  };
}

/** A hub that ignores the offset returns the whole chat, so at least `endIndex` steps. Steps added meanwhile also make the list longer than asked. */
export function detectApiStartIndex(stepsLength: number, requestedFrom: number, endIndex: number): number {
  return stepsLength >= endIndex ? 0 : requestedFrom;
}

export async function getAntigravityCascadeSteps(
  conn: Pick<AntigravityLsConnection, 'host' | 'port' | 'useTls' | 'csrfToken'>,
  cascadeId: string,
  startIndex: number,
  endIndex: number,
): Promise<AntigravityStepsPage> {
  const data = await callAntigravityApi<any>(conn, 'GetCascadeTrajectorySteps', {
    cascadeId,
    // The one current hubs follow. Without it a long chat returns every step (61 MB, 6 s) on each poll.
    stepOffset: startIndex,
    startIndex,
    endIndex,
  }, 15000);
  const steps: any[] = Array.isArray(data?.steps) ? data.steps : [];
  return { steps, apiStartedAt: detectApiStartIndex(steps.length, startIndex, endIndex) };
}

export function extractAntigravityStepText(step: any): string | null {
  if (!step || typeof step !== 'object') return null;
  const raw =
    step.notifyUser?.notificationContent
    || step.notifyUser?.message
    || step.notifyUser?.text
    || step.notifyUser?.content
    || step.plannerResponse?.modifiedResponse
    || step.plannerResponse?.response
    || (Array.isArray(step.plannerResponse?.content)
      ? step.plannerResponse.content.map((c: any) => c?.text || c?.parts?.[0]?.text || '').join('')
      : null)
    || step.plannerResponse?.text
    || step.plannerResponse?.message
    || step.plannerResponse?.rawText
    || step.response?.message
    || step.response?.text
    || null;
  return typeof raw === 'string' && raw.trim().length > 0 ? raw : null;
}

export function extractAntigravityStepThinking(step: any): string | null {
  const raw = step?.plannerResponse?.thinking;
  return typeof raw === 'string' && raw.trim().length > 0 ? raw : null;
}

/** Build an auto-accept interaction payload for full-access turns (adapted from Antigravity-Deck). */
export function buildAutoAcceptInteraction(step: any, trajectoryId: string, stepIndex: number): Record<string, unknown> | null {
  const ri = step?.requestedInteraction;
  if (ri && typeof ri === 'object') {
    if (ri.permission) return { trajectoryId, stepIndex, permission: { allow: true } };
    if (ri.runCommand) return { trajectoryId, stepIndex, runCommand: { confirm: true } };
    if (ri.mcp) return { trajectoryId, stepIndex, mcp: { confirm: true } };
    if (ri.filePermission) return { trajectoryId, stepIndex, filePermission: { allow: true } };
    if (ri.confirmCommand) return { trajectoryId, stepIndex, confirmCommand: { confirm: true } };
    if (ri.approval) return { trajectoryId, stepIndex, approval: { approved: true } };
    return null;
  }
  const type = String(step?.type ?? '').replace(/^CORTEX_STEP_TYPE_/, '');
  if (type === 'RUN_COMMAND') return { trajectoryId, stepIndex, runCommand: { confirm: true } };
  if (type === 'MCP_TOOL') return { trajectoryId, stepIndex, mcp: { confirm: true } };
  if (type === 'FILE_PERMISSION') return { trajectoryId, stepIndex, filePermission: { allow: true } };
  return null;
}

export async function handleAntigravityInteraction(
  conn: Pick<AntigravityLsConnection, 'host' | 'port' | 'useTls' | 'csrfToken'>,
  cascadeId: string,
  interaction: Record<string, unknown>,
): Promise<boolean> {
  const res = await callAntigravityFireAndForget(conn, 'HandleCascadeUserInteraction', { cascadeId, interaction });
  return res.ok;
}
