import http from 'node:http';

/** Forward the authenticated MCP path through Ally's existing HTTPS tunnel. */
export function proxyCloudMcp(req: http.IncomingMessage, res: http.ServerResponse, endpoint: string): void {
  const target = new URL(endpoint);
  const incoming = new URL(req.url ?? '/', 'http://localhost');
  if (req.headers.origin || incoming.pathname !== target.pathname) {
    res.writeHead(404).end();
    return;
  }
  if (!['POST', 'GET', 'DELETE'].includes(req.method ?? '')) {
    res.writeHead(405, { Allow: 'POST, GET, DELETE' }).end();
    return;
  }
  const headers: http.OutgoingHttpHeaders = {};
  for (const name of ['content-type', 'accept', 'mcp-protocol-version']) {
    if (req.headers[name]) headers[name] = req.headers[name];
  }
  // Caller identity is for locally launched agents. Cloud clients do not set it.
  const upstream = http.request(target, { method: req.method, headers }, response => {
    res.writeHead(response.statusCode ?? 502, { 'Content-Type': response.headers['content-type'] ?? 'application/json' });
    response.on('error', () => res.destroy());
    response.pipe(res);
  });
  let size = 0;
  req.on('data', (chunk: Buffer) => {
    size += chunk.length;
    if (size > 1024 * 1024) { upstream.destroy(); res.writeHead(413).end(); }
  });
  req.on('aborted', () => upstream.destroy());
  res.on('close', () => { if (!res.writableEnded) upstream.destroy(); });
  upstream.on('error', () => { if (!res.headersSent) res.writeHead(502).end(); else res.destroy(); });
  upstream.setTimeout(15 * 60_000, () => upstream.destroy());
  req.pipe(upstream);
}
