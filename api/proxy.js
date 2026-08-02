/**
 * ZAHRA TV Proxy — Vercel Serverless Function
 * Deploy: vercel --prod (dari folder vercel-proxy/)
 */

// Domain → Referer mapping
const DOMAIN_REFERER = {
  'cloudfront.net': 'https://www.visionplus.id/',
  'firstmedia.com': 'https://www.firstmedia.com/',
  'vidio.com': 'https://www.vidio.com/',
  'visionplus.id': 'https://www.visionplus.id/',
  'tvri.go.id': 'https://tvri.go.id/',
  'cnnindonesia.com': 'https://www.cnnindonesia.com/',
  'cnbcindonesia.com': 'https://www.cnbcindonesia.com/',
};

function getReferer(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    for (const [d, r] of Object.entries(DOMAIN_REFERER)) {
      if (host.includes(d)) return r;
    }
    return new URL(url).origin + '/';
  } catch { return 'https://www.visionplus.id/'; }
}

export default async function handler(req, res) {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const { proxy, url, referer, useragent, _seg } = req.query;

  // === SEGMENT PROXY ===
  if (_seg) {
    const slash = _seg.indexOf('/');
    if (slash === -1) return res.status(400).json({ error: 'invalid seg' });

    const b64config = _seg.substring(0, slash);
    const segPath = _seg.substring(slash + 1);

    let config;
    try {
      const json = Buffer.from(b64config.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString();
      config = JSON.parse(json);
    } catch { return res.status(400).json({ error: 'bad config' }); }

    const segUrl = config.b.replace(/\/$/, '') + '/' + segPath;
    const headers = {
      'User-Agent': config.u || 'Mozilla/5.0 Chrome/125',
      'Referer': config.r || 'https://www.visionplus.id/',
    };

    try {
      const r = await fetch(segUrl, { headers });
      if (!r.ok) return res.status(r.status).end();
      res.setHeader('Content-Type', r.headers.get('content-type') || 'video/mp4');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      const cl = r.headers.get('content-length');
      if (cl) res.setHeader('Content-Length', cl);
      r.body.pipe(res);
    } catch (e) {
      res.status(502).json({ error: 'fetch failed' });
    }
    return;
  }

  // === MPD / MEDIA PROXY ===
  const targetUrl = proxy || url;
  if (!targetUrl) return res.status(200).json({ status: 'ok', service: 'ZAHRA TV Vercel Proxy' });

  const headers = {
    'User-Agent': useragent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/125.0.0.0 Safari/537.36',
    'Referer': referer || getReferer(targetUrl),
    'Accept': '*/*',
  };

  try {
    const r = await fetch(targetUrl, { headers });
    if (!r.ok) return res.status(r.status).end();

    const ct = r.headers.get('content-type') || '';
    res.setHeader('Content-Type', ct);
    res.setHeader('Cache-Control', 'no-cache');

    const isMpd = targetUrl.endsWith('.mpd') || ct.includes('dash');
    const isM3u8 = targetUrl.endsWith('.m3u8') || ct.includes('mpegurl');

    if (isMpd) {
      let text = await r.text();
      const baseUrl = targetUrl.substring(0, targetUrl.lastIndexOf('/') + 1);
      const segConfig = Buffer.from(JSON.stringify({ b: baseUrl, r: headers['Referer'], u: headers['User-Agent'] }))
        .toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

      const host = req.headers.host;
      const proto = req.headers['x-forwarded-proto'] || 'https';
      const segBase = `${proto}://${host}/api/proxy?_seg=${segConfig}/`;

      text = text.replace(/<BaseURL>[^<]*<\/BaseURL>/gi, '');
      text = text.replace(/<Location>[^<]*<\/Location>/gi, '');
      text = text.replace(/(<MPD[^>]*>)/i, `$1\n  <BaseURL>${segBase}</BaseURL>`);

      res.setHeader('Content-Type', 'application/dash+xml');
      return res.send(text);
    }

    if (isM3u8) {
      let text = await r.text();
      const baseUrl = targetUrl.substring(0, targetUrl.lastIndexOf('/') + 1);
      const lines = text.split('\n');
      const out = [];
      for (let line of lines) {
        const t = line.trim();
        if (!t || t.startsWith('#')) {
          out.push(t);
        } else {
          const full = t.startsWith('http') ? t : baseUrl + t;
          out.push(`/api/proxy?proxy=${encodeURIComponent(full)}`);
        }
      }
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      return res.send(out.join('\n'));
    }

    // Passthrough binary
    const cl = r.headers.get('content-length');
    if (cl) res.setHeader('Content-Length', cl);
    r.body.pipe(res);
  } catch (e) {
    res.status(502).json({ error: 'fetch failed', detail: e.message });
  }
}
