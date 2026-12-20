// Project AI search add-on. Loaded automatically by _worker.js. You never edit index.html.
(function () {
  const MAX_STEPS = 6, NUM_CTX = 8192;

  // ---- settings defaults -------------------------------------------------
  try {
    const raw = JSON.parse(localStorage.getItem(SEARCH_KEY) || '{}');
    if (!('tunnelUrl' in raw)) {
      webSearchSettings.tunnelUrl = '';
      if (!raw.tavilyApiKey && !raw.braveApiKey) webSearchSettings.provider = 'searxng';
    }
  } catch (e) {}
  if (webSearchSettings.tunnelUrl === undefined) webSearchSettings.tunnelUrl = '';

  const normTunnel = v => { try { return new URL((v || '').trim()).origin; } catch (e) { return ''; } };

  // ---- keep login alive (tokens expire after about an hour) ---------------
  async function refreshAuthSession() {
    const s = supabaseClient.auth.getSession();
    if (!s || !s.refresh_token) return false;
    try {
      const r = await fetch(SUPABASE_URL + '/auth/v1/token?grant_type=refresh_token', {
        method: 'POST', headers: { apikey: SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: s.refresh_token })
      });
      if (!r.ok) return false;
      const ns = await r.json();
      supabaseClient.auth.setSession(ns);
      if (localStorage.getItem(REMEMBER_KEY)) saveRememberedSession(ns, true);
      return true;
    } catch (e) { return false; }
  }
  setTimeout(async () => {
    if (signedInProfile) return;
    const saved = loadRememberedSession();
    if (!saved) return;
    supabaseClient.auth.setSession(saved);
    if (await refreshAuthSession()) await loadSignedInProfile(false);
  }, 1500);
  setInterval(() => { if (signedInProfile) refreshAuthSession(); }, 45 * 60 * 1000);

  async function authFetch(path) {
    const go = () => {
      const s = supabaseClient.auth.getSession();
      return fetch(path, { headers: s && s.access_token ? { Authorization: 'Bearer ' + s.access_token } : {} });
    };
    let r = await go();
    if (r.status === 401 && await refreshAuthSession()) r = await go();
    return r;
  }

  async function searxSearch(query) {
    const t = normTunnel(webSearchSettings.tunnelUrl);
    if (!t) throw new Error('No tunnel address set. Paste it in Settings > Search.');
    const r = await authFetch('/api/search?q=' + encodeURIComponent(query) + '&t=' + encodeURIComponent(t));
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Search error ' + r.status);
    return d.results || [];
  }

  // ---- Search settings panel ---------------------------------------------
  renderSearchPanel = function () {
    const p = webSearchSettings.provider, esc = escapeHtml;
    settingsContent.innerHTML = `<h2>Search</h2>
      <div class="settings-row"><label>Search Provider</label><select id="spProvider">
        <option value="searxng" ${p === 'searxng' ? 'selected' : ''}>SearXNG (free, your own server)</option>
        <option value="tavily" ${p === 'tavily' ? 'selected' : ''}>Tavily</option>
        <option value="brave" ${p === 'brave' ? 'selected' : ''}>Brave Search</option></select></div>
      <div class="settings-row" id="spRowSx"><label>Tunnel Address</label>
        <input id="spTunnel" placeholder="https://random-words.trycloudflare.com" value="${esc(webSearchSettings.tunnelUrl)}">
        <div style="font-size:12px;color:var(--muted);margin-top:6px;">Changes whenever Docker or your PC restarts. Paste the new one here.</div></div>
      <div class="settings-row" id="spRowTv"><label>Tavily API Key</label><input id="spTavily" placeholder="tvly-..." value="${esc(webSearchSettings.tavilyApiKey)}"></div>
      <div class="settings-row" id="spRowBr"><label>Brave Search API Key</label><input id="spBrave" placeholder="BSA..." value="${esc(webSearchSettings.braveApiKey)}"></div>
      <div style="display:flex;gap:8px;"><button class="settings-btn" id="spSave">Save</button><button class="settings-btn secondary" id="spTest">Test search</button></div>
      <div id="spStatus" style="margin-top:10px;font-size:12.5px;color:var(--muted);"></div>`;
    const sel = document.getElementById('spProvider'), st = document.getElementById('spStatus');
    const toggle = () => {
      document.getElementById('spRowSx').style.display = sel.value === 'searxng' ? 'block' : 'none';
      document.getElementById('spRowTv').style.display = sel.value === 'tavily' ? 'block' : 'none';
      document.getElementById('spRowBr').style.display = sel.value === 'brave' ? 'block' : 'none';
    };
    toggle(); sel.addEventListener('change', toggle);
    const save = () => {
      webSearchSettings.provider = sel.value;
      webSearchSettings.tunnelUrl = normTunnel(document.getElementById('spTunnel').value) || document.getElementById('spTunnel').value.trim();
      webSearchSettings.tavilyApiKey = document.getElementById('spTavily').value.trim();
      webSearchSettings.braveApiKey = document.getElementById('spBrave').value.trim();
      localStorage.setItem(SEARCH_KEY, JSON.stringify(webSearchSettings));
    };
    document.getElementById('spSave').addEventListener('click', () => { save(); st.style.color = 'var(--success)'; st.textContent = 'Saved.'; });
    document.getElementById('spTest').addEventListener('click', async () => {
      save(); st.style.color = 'var(--muted)'; st.textContent = 'Testing...';
      try {
        const res = webSearchSettings.provider === 'searxng' ? await searxSearch('test') : await runWebSearch('test', 3);
        st.style.color = 'var(--success)'; st.textContent = 'Working. Got ' + res.length + ' results.';
      } catch (e) { st.style.color = 'var(--danger)'; st.textContent = 'Failed: ' + e.message; }
    });
  };

  // Tavily/Brave only. The old version sent the Brave key through a third-party proxy, which leaked it.
  runWebSearch = async function (query, maxResults = 4) {
    if (webSearchSettings.provider === 'brave') {
      if (!webSearchSettings.braveApiKey) throw new Error('No Brave API key set.');
      const res = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${maxResults}`, { headers: { Accept: 'application/json', 'X-Subscription-Token': webSearchSettings.braveApiKey } });
      const data = await res.json();
      return ((data.web && data.web.results) || []).map(r => ({ title: r.title || 'Untitled', url: r.url || '', content: r.description || '' }));
    }
    if (!webSearchSettings.tavilyApiKey) throw new Error('No Tavily API key set.');
    const res = await fetch('https://api.tavily.com/search', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + webSearchSettings.tavilyApiKey }, body: JSON.stringify({ query, max_results: maxResults, include_answer: false }) });
    const data = await res.json();
    return (data.results || []).map(r => ({ title: r.title || 'Untitled', url: r.url || '', content: r.content || r.snippet || '' }));
  };

  // ---- tools the model can call -------------------------------------------
  const TOOLS = [
    { type: 'function', function: { name: 'web_search', description: 'Search the web for current information: news, prices, recent events, or anything you are unsure about.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } },
    { type: 'function', function: { name: 'read_page', description: 'Fetch and read the full text of a web page URL taken from search results.', parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } } },
    { type: 'function', function: { name: 'calculate', description: 'Evaluate a math expression exactly, for example (1234*5678)/12.', parameters: { type: 'object', properties: { expression: { type: 'string' } }, required: ['expression'] } } }
  ];
  const TOOL_RULES = 'You have tools. Use web_search for anything time-sensitive or that you are not sure about (news, prices, versions, recent events). Do not search for greetings, opinions or things you know well. After searching, use read_page on the 1-2 most relevant results before answering. Use calculate for arithmetic. Mention which sources you used. If a tool reports a problem, tell the user plainly.';

  async function runTool(name, args, ctx) {
    try {
      if (name === 'web_search') {
        ctx.setStatus('Searching: ' + args.query);
        const res = await searxSearch(String(args.query || ''));
        res.forEach(x => ctx.hits.push({ title: x.title, url: x.url }));
        return JSON.stringify(res.slice(0, 6).map(x => ({ title: x.title, url: x.url, snippet: (x.content || '').slice(0, 220) })));
      }
      if (name === 'read_page') {
        let host = args.url; try { host = new URL(args.url).hostname; } catch (e) {}
        ctx.setStatus('Reading: ' + host);
        const r = await authFetch('/api/fetch?url=' + encodeURIComponent(args.url));
        if (!r.ok) return 'Could not read that page (error ' + r.status + '). Use the search snippets instead.';
        const hit = ctx.hits.find(h => h.url === args.url);
        ctx.read.push({ title: hit ? hit.title : host, url: args.url });
        return (await r.text()).slice(0, 5000);
      }
      if (name === 'calculate') {
        const expr = String(args.expression || '');
        if (!/^[\d\s+\-*/().%,^]+$/.test(expr)) return 'Invalid expression';
        return String(Function('"use strict";return (' + expr.replace(/\^/g, '**') + ')')());
      }
      return 'Unknown tool: ' + name;
    } catch (e) { return 'Tool problem: ' + e.message; }
  }

  // ---- sending a message ---------------------------------------------------
  handleSend = async function () {
    const input = document.getElementById('userInput'), promptText = input.value.trim();
    if (!promptText && pendingAttachments.length === 0) return;
    if (!activeChatId) createNewChat();
    const chat = getActiveChat();
    chat.messages.push({ role: 'user', content: promptText, attachments: [...pendingAttachments] });
    input.value = ''; input.style.height = 'auto'; pendingAttachments = []; renderPendingAttachments(); saveChats(); renderSidebar(); renderChat();

    document.getElementById('sendBtn').disabled = true;
    const hasImages = chat.messages.filter(m => !m.pending).slice(-10).some(m => (m.attachments || []).some(a => a.type === 'image'));
    const base = (connSettings.baseUrl || '').replace(/\/$/, '');
    const model = hasImages ? getBestVisionModel(connSettings.modelName || 'qwen3:8b') : (connSettings.modelName || 'qwen3:8b');
    const useTools = webSearchActive && connSettings.apiType === 'ollama' && webSearchSettings.provider === 'searxng' && !hasImages;
    chat.messages.push({ role: 'assistant', content: hasImages ? 'analyzing image...' : (webSearchActive ? 'searching...' : 'thinking...'), pending: true });
    renderChat();
    const setStatus = t => { const last = chat.messages[chat.messages.length - 1]; if (last && last.pending) { last.content = t; renderChat(); } };
    const ctx = { setStatus, hits: [], read: [] };

    try {
      let snippetSources = null, searchNote = '';
      const systemPrompts = [GLOBAL_SYSTEM_PROMPT, `Current date: ${new Date().toLocaleDateString()}`];
      if (trainerMemory.length > 0) systemPrompts.push('Standing instructions:\n' + trainerMemory.join('\n'));
      if (chat.systemPrompt) systemPrompts.push('Chat instructions:\n' + chat.systemPrompt);
      if (useTools) systemPrompts.push(TOOL_RULES);
      else if (webSearchActive && promptText) {
        try {
          const res = webSearchSettings.provider === 'searxng' ? (await searxSearch(promptText)).slice(0, 5) : await runWebSearch(promptText, 4);
          if (res.length) { snippetSources = res; systemPrompts.push('LIVE WEB SEARCH RESULTS:\n' + res.map((r, i) => `[${i + 1}] ${r.title} (${r.url})\n${r.content}`).join('\n\n')); }
        } catch (e) { searchNote = '(Search unavailable: ' + e.message + ')\n\n'; }
      }
      const rawHistory = chat.messages.filter(m => !m.pending).slice(-10);
      let replyText = '';

      if (connSettings.apiType === 'ollama') {
        const msgs = [{ role: 'system', content: systemPrompts.join('\n\n') }];
        rawHistory.forEach(m => {
          let tc = m.content || ''; const tfs = (m.attachments || []).filter(a => a.type === 'text');
          if (tfs.length) tc += '\n\n' + tfs.map(f => `[Attached: ${f.name}]\n${f.data}`).join('\n\n');
          const obj = { role: m.role, content: tc }, imgs = (m.attachments || []).filter(a => a.type === 'image');
          if (imgs.length) obj.images = imgs.map(i => i.data.includes(',') ? i.data.split(',')[1] : i.data);
          msgs.push(obj);
        });
        const options = { temperature: chat.temperature ?? 0.5, num_ctx: NUM_CTX };
        replyText = 'I ran out of search steps before finishing. Try asking again more simply.';
        for (let step = 0; step < MAX_STEPS; step++) {
          const body = { model, messages: msgs, stream: false, options };
          if (useTools && step < MAX_STEPS - 1) body.tools = TOOLS;   // last step: force a plain answer
          if (!webSearchSettings.think) body.think = false;           // fast mode: skip the long hidden thinking
          const post = b => fetch(base + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
          let r = await post(body);
          if (!r.ok && body.think === false) { delete body.think; r = await post(body); }   // some models reject the flag
          if (!r.ok) throw new Error('HTTP ' + r.status);
          const msg = (await r.json()).message || {};
          msgs.push(msg);
          if (!msg.tool_calls || !msg.tool_calls.length) { replyText = msg.content || '(no response)'; break; }
          for (const call of msg.tool_calls) {
            let a = call.function.arguments || {};
            if (typeof a === 'string') { try { a = JSON.parse(a); } catch (e) { a = {}; } }
            msgs.push({ role: 'tool', tool_name: call.function.name, content: String(await runTool(call.function.name, a, ctx)) });
          }
          setStatus('Thinking...');
        }
      } else {
        const msgs = [{ role: 'system', content: systemPrompts.join('\n\n') }];
        rawHistory.forEach(m => msgs.push({ role: m.role, content: m.content || '' }));
        const r = await fetch(base + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, messages: msgs, temperature: chat.temperature ?? 0.5 }) });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        replyText = (await r.json()).choices?.[0]?.message?.content || '(no response)';
      }
      const sources = useTools ? (ctx.read.length ? ctx.read : ctx.hits.slice(0, 3)) : snippetSources;
      chat.messages[chat.messages.length - 1] = { role: 'assistant', content: searchNote + replyText, sources: sources && sources.length ? sources.map(s => ({ title: s.title, url: s.url })) : null };
    } catch (err) { chat.messages[chat.messages.length - 1] = { role: 'assistant', content: 'Error: ' + err.message }; }
    saveChats(); renderSidebar(); renderChat(); document.getElementById('sendBtn').disabled = false; input.focus();
  };

  // The send button was wired to the old function when the page loaded, so rewire it.
  const oldBtn = document.getElementById('sendBtn'), newBtn = oldBtn.cloneNode(true);
  oldBtn.replaceWith(newBtn);
  newBtn.addEventListener('click', () => handleSend());

  // ---- thinking toggle button, placed next to the globe button ----
  const css = document.createElement('style');
  css.textContent = `#thinkBtn{background:transparent;border:none;color:var(--muted);width:34px;height:34px;border-radius:50%;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;}
    #thinkBtn:hover{background:rgba(255,255,255,0.08);color:#fff;}
    #thinkBtn.active{background:#fff;color:#0d0d0d;}`;
  document.head.appendChild(css);

  const thinkBtn = document.createElement('button');
  thinkBtn.id = 'thinkBtn'; thinkBtn.type = 'button';
  thinkBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.2 1 2V17h6v-.3c0-.8.4-1.5 1-2A7 7 0 0 0 12 2z"/></svg>';
  const paintThink = () => {
    thinkBtn.classList.toggle('active', !!webSearchSettings.think);
    thinkBtn.title = webSearchSettings.think ? 'Thinking: ON (smarter, slower)' : 'Thinking: OFF (faster)';
  };
  thinkBtn.addEventListener('click', () => {
    webSearchSettings.think = !webSearchSettings.think;
    try { localStorage.setItem(SEARCH_KEY, JSON.stringify(webSearchSettings)); } catch (e) {}
    paintThink();
  });
  const globe = document.getElementById('webSearchBtn');
  globe.parentNode.insertBefore(thinkBtn, globe);
  paintThink();
})();
