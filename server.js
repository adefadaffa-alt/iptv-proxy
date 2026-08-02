const http = require('http');
const https = require('https');
const { URL } = require('url');

const PORT = process.env.PORT || 10000;

// Forward request via proxy
function pipeRequest(req, res, targetUrl) {
  const parsed = new URL(targetUrl);
  const mod = parsed.protocol === 'https:' ? https : http;

  const opts = {
    hostname: parsed.hostname,
    port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
    path: parsed.pathname + parsed.search,
    method: req.method,
    headers: {
      // Clean browser-specific headers that might be blocked
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36',
      'Accept': '*/*',
      'Accept-Encoding': 'identity',
      'Connection': 'keep-alive',
    },
    timeout: 30000,
    followRedirects: true,
  };

  const proxy = mod.request(opts, (upstream) => {
    // Follow redirects manually
    if (upstream.statusCode >= 300 && upstream.statusCode < 400 && upstream.headers.location) {
      return pipeRequest(req, res, new URL(upstream.headers.location, targetUrl).href);
    }

    const headers = { ...upstream.headers };
    delete headers['transfer-encoding']; // chunked handled by node
    res.writeHead(upstream.statusCode, headers);
    upstream.pipe(res);
  });

  proxy.on('timeout', () => { proxy.destroy(); if (!res.headersSent) { res.writeHead(504); res.end('Timeout'); }});
  proxy.on('error', (e) => { if (!res.headersSent) { res.writeHead(502); res.end(e.message); }});

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    req.pipe(proxy);
  } else {
    proxy.end();
  }
}

const server = http.createServer((req, res) => {
  // CORS headers on every response
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  // Root — show info
  if (req.url === '/' || req.url === '') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(`<html><body style="font-family:sans-serif;padding:20px">
      <h2>🔁 IPTV US Proxy — Ready</h2>
      <p>Gunakan: <code>http://YOUR_RENDER_URL/http://line.trxdnscloud.ru/live/.../stream.ts</code></p>
    </body></html>`);
  }

  // Health check for Render free tier (keeps service alive)
  if (req.url === '/health') {
    res.writeHead(200);
    return res.end('OK');
  }

  // Proxy: /http://.... or /https://....
  const targetUrl = req.url.substring(1);
  if (!targetUrl.startsWith('http')) {
    res.writeHead(400);
    return res.end('Usage: /http://target-url');
  }

  pipeRequest(req, res, targetUrl);
});

server.listen(PORT, () => console.log(`IPTV Proxy running on port ${PORT}`));
