// Serves the built static files. Source code never reaches this host.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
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
