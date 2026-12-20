// Project AI helper. Cloudflare Pages runs this next to your index.html.
// It answers /api/search and /api/fetch, and serves your website for everything else.

const SUPABASE_URL = 'https://zsfxcvoxmhespcktjuow.supabase.co';
const SUPABASE_KEY = 'sb_publishable_hsEa-hsoHGJMRwZNYItNxg_70T0z3an';

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

// Only signed-in Project AI users may use the search tools.
async function isLoggedIn(request) {
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return false;
  try {
    const r = await fetch(SUPABASE_URL + '/auth/v1/user', {
      headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + token }
    });
    return r.ok;
  } catch (e) { return false; }
}

async function handleSearch(url, env) {
  const q = (url.searchParams.get('q') || '').trim();
  if (!q) return json({ error: 'Missing search text.' }, 400);

  // Later, if you get a permanent address, set SEARXNG_URL in Cloudflare and it is used instead.
  const rawBase = env.SEARXNG_URL || url.searchParams.get('t') || '';
  let base;
  try { base = new URL(rawBase); }
  catch (e) { return json({ error: 'No search address set. Paste your tunnel address in Settings > Search.' }, 400); }

  if (!env.SEARXNG_URL && !(base.protocol === 'https:' && base.hostname.endsWith('.trycloudflare.com'))) {
    return json({ error: 'The search address must look like https://something.trycloudflare.com' }, 400);
  }

  const headers = {};
  if (env.CF_ACCESS_ID && env.CF_ACCESS_SECRET) {
    headers['CF-Access-Client-Id'] = env.CF_ACCESS_ID;
    headers['CF-Access-Client-Secret'] = env.CF_ACCESS_SECRET;
  }

  try {
    const r = await fetch(base.origin + '/search?format=json&q=' + encodeURIComponent(q), {
      headers, signal: AbortSignal.timeout(12000)
    });
    if (!r.ok) return json({ error: 'Search server answered with error ' + r.status + '. Is the tunnel running?' }, 502);
    const d = await r.json();
    const results = (d.results || []).slice(0, 8).map(x => ({
      title: x.title || 'Untitled', url: x.url || '', content: x.content || ''
    }));
    return json({ results });
  } catch (e) {
    return json({ error: 'Could not reach your search server. Is Docker running and is the tunnel address current?' }, 502);
  }
}

async function handleFetch(url) {
  let target;
  try { target = new URL(url.searchParams.get('url') || ''); }
  catch (e) { return new Response('Bad URL', { status: 400 }); }
  if (!/^https?:$/.test(target.protocol)) return new Response('Bad URL', { status: 400 });

  // Refuse local and private network addresses.
  const h = target.hostname.toLowerCase();
  if (/^(localhost|.*\.local|.*\.internal|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[)/.test(h)) {
    return new Response('Blocked address', { status: 400 });
  }

  try {
    const r = await fetch(target, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ProjectAI/1.0)', 'Accept': 'text/html,text/plain' },
      redirect: 'follow', signal: AbortSignal.timeout(10000)
    });
    if (!r.ok) return new Response('Page answered with error ' + r.status, { status: 502 });
    const type = r.headers.get('content-type') || '';
    if (!/text\/|html|json|xml/i.test(type)) return new Response('Not a text page', { status: 415 });

    const html = (await r.text()).slice(0, 600000);
    const text = html
      .replace(/<(script|style|nav|footer|header|aside|noscript|svg|form)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/\s+/g, ' ').trim();
    return new Response(text.slice(0, 8000), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  } catch (e) {
    return new Response('Could not load that page', { status: 502 });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      if (!(await isLoggedIn(request))) return json({ error: 'Not signed in. Sign out and back in.' }, 401);
      if (url.pathname === '/api/search') return handleSearch(url, env);
      if (url.pathname === '/api/fetch') return handleFetch(url);
      return json({ error: 'Not found' }, 404);
    }
    // Everything else is your normal website. We add the search add-on to the page automatically.
    const res = await env.ASSETS.fetch(request);
    if ((res.headers.get('content-type') || '').includes('text/html')) {
      return new HTMLRewriter()
        .on('body', { element(el) { el.append('<script src="/search-addon.js?v=4"></script>', { html: true }); } })
        .transform(res);
    }
    return res;
  }
};
