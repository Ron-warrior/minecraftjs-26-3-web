// Serves the built static files. Source code never reaches this host.
// Mojang's asset CDN (resources.download.minecraft.net) sends no
// Access-Control-Allow-Origin, so a page cannot fetch it. The client asks
// this route for those bytes and gets them with the CORS header it needs.
// Only that one host is proxied, so this is not an open relay.
async function cdn(request, url) {
  const target = url.searchParams.get('u') || '';
  let t;
  try { t = new URL(target); } catch { return new Response('bad url', { status: 400 }); }
  if (t.protocol !== 'https:' || t.hostname !== 'resources.download.minecraft.net') {
    return new Response('host not allowed', { status: 403 });
  }
  const up = await fetch(t.toString(), { cf: { cacheEverything: true, cacheTtl: 2592000 } });
  const headers = new Headers();
  headers.set('content-type', up.headers.get('content-type') || 'application/octet-stream');
  headers.set('access-control-allow-origin', '*');
  headers.set('cache-control', 'public, max-age=2592000, immutable');
  const len = up.headers.get('content-length');
  if (len) headers.set('content-length', len);
  return new Response(up.body, { status: up.status, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/cdn') return cdn(request, url);
    const res = await env.ASSETS.fetch(request);
    if (res.status !== 404) return res;
    // SPA deep links: serve index.html, keep the URL.
    if (url.pathname === '/play.html') return res;
    const index = await env.ASSETS.fetch(new Request(new URL('/index.html', url), request));
    return new Response(index.body, {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60' },
    });
  },
};
