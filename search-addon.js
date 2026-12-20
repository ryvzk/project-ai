// Project AI search add-on. Loaded automatically by _worker.js. You never edit index.html.
(function () {
  const NUM_CTX = 8192;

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

  // ---- deterministic search helpers ---------------------------------------
  async function rewriteSearchQuery(base, model, promptText) {
    const sys = `Convert the user's message into a concise web search query (3 to 10 words). Today is ${new Date().toLocaleDateString()}. Reply with ONLY the search query, no quotes or explanation.`;
    try {
      let raw = '';
      if (connSettings.apiType === 'ollama') {
        const body = {
          model,
          messages: [{ role: 'system', content: sys }, { role: 'user', content: promptText }],
          stream: false,
          think: false,
          options: { temperature: 0.1, num_predict: 32, num_ctx: NUM_CTX }
        };
        const post = b => fetch(base + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
        let r = await post(body);
        if (!r.ok) { delete body.think; r = await post(body); }
        if (r.ok) raw = (await r.json()).message?.content || '';
      } else {
        const r = await fetch(base + '/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, messages: [{ role: 'system', content: sys }, { role: 'user', content: promptText }], temperature: 0.1, max_tokens: 32 })
        });
        if (r.ok) raw = (await r.json()).choices?.[0]?.message?.content || '';
      }
      const cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/["'\n\r]+/g, ' ').trim();
      return cleaned && cleaned.length <= 160 ? cleaned : promptText;
    } catch (e) {
      return promptText;
    }
  }

  async function fetchPageText(url, fallbackSnippet) {
    try {
      const r = await authFetch('/api/fetch?url=' + encodeURIComponent(url));
      if (!r.ok) return (fallbackSnippet || '').slice(0, 3000);
      const txt = (await r.text()).trim();
      return txt ? txt.slice(0, 3000) : (fallbackSnippet || '').slice(0, 3000);
    } catch (e) {
      return (fallbackSnippet || '').slice(0, 3000);
    }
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
    const doSearch = webSearchActive && !!promptText && !hasImages;

    chat.messages.push({ role: 'assistant', content: hasImages ? 'analyzing image...' : (doSearch ? 'Preparing search...' : 'thinking...'), pending: true });
    renderChat();
    const setStatus = t => { const last = chat.messages[chat.messages.length - 1]; if (last && last.pending) { last.content = t; renderChat(); } };

    try {
      let usedSources = null, searchNote = '';
      const systemPrompts = [GLOBAL_SYSTEM_PROMPT, `Current date: ${new Date().toLocaleDateString()}`];
      if (trainerMemory.length > 0) systemPrompts.push('Standing instructions:\n' + trainerMemory.join('\n'));
      if (chat.systemPrompt) systemPrompts.push('Chat instructions:\n' + chat.systemPrompt);

      if (doSearch) {
        try {
          const query = await rewriteSearchQuery(base, model, promptText);
          setStatus('Searching: ' + query);
          const results = webSearchSettings.provider === 'searxng'
            ? await searxSearch(query)
            : await runWebSearch(query, 4);

          const top = (results || []).slice(0, 2);
          if (!top.length) {
            searchNote = '⚠️ Web search returned no results.\n\n';
            systemPrompts.push('Web search returned no results. Tell the user you have no search results for this query. Never guess or invent names or facts.');
          } else {
            const pages = [];
            for (const item of top) {
              let host = item.url;
              try { host = new URL(item.url).hostname; } catch (e) {}
              setStatus('Reading: ' + host);
              const text = await fetchPageText(item.url, item.content);
              pages.push({ title: item.title || host, url: item.url, text });
            }
            usedSources = pages.map(p => ({ title: p.title, url: p.url }));
            const formatted = pages.map((p, i) => `[${i + 1}] ${p.title} (${p.url})\n${p.text}`).join('\n\n');
            systemPrompts.push(
              'These search results are current and more reliable than your training memory. Answer using them. If they do not contain the answer, say so. Never guess or invent names or facts. Cite sources by number.\n\n' +
              formatted
            );
          }
        } catch (e) {
          searchNote = '⚠️ Web search failed: ' + e.message + '\n\n';
          systemPrompts.push('Web search failed and returned no search results. Tell the user you have no search results available. Never guess or invent names or facts.');
        }
        setStatus('Answering...');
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
        const body = { model, messages: msgs, stream: false, options: { temperature: chat.temperature ?? 0.5, num_ctx: NUM_CTX } };
        if (doSearch || !webSearchSettings.think) body.think = false;
        const post = b => fetch(base + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
        let r = await post(body);
        if (!r.ok && body.think === false) { delete body.think; r = await post(body); }
        if (!r.ok) throw new Error('HTTP ' + r.status);
        replyText = (await r.json()).message?.content || '(no response)';
      } else {
        const msgs = [{ role: 'system', content: systemPrompts.join('\n\n') }];
        rawHistory.forEach(m => msgs.push({ role: m.role, content: m.content || '' }));
        const r = await fetch(base + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, messages: msgs, temperature: chat.temperature ?? 0.5 }) });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        replyText = (await r.json()).choices?.[0]?.message?.content || '(no response)';
      }

      chat.messages[chat.messages.length - 1] = {
        role: 'assistant',
        content: searchNote + replyText,
        sources: usedSources
      };
    } catch (err) {
      chat.messages[chat.messages.length - 1] = { role: 'assistant', content: 'Error: ' + err.message };
    }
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
