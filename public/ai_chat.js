(function (window, document) {
  'use strict';

  if (window.__arduiblokAIChatLoaded) return;
  window.__arduiblokAIChatLoaded = true;

  var els = {};
  var state = {
    initialised: false,
    panelOpen: false,
    historyOpen: false,
    memoryOpen: false,
    memoryEnabled: true,
    streaming: false,
    abortController: null,
    sessionId: null,
    loadedCount: 0,
    hasMore: false,
    loadingOlder: false,
    statusChecked: false,
    statusPollTimer: null,
    enabled: true,
    ready: true,
    inputEnabled: true,
    assistantText: '',
    assistantBubble: null,
    assistantTextEl: null,
    typingEl: null,
    typingTimer: null,
    reasoningPanel: null,
    reasoningStartedAt: null,
    replyErrorShown: false,
    abortedByUser: false,
    rafId: null,
    suppressTimer: null,
    anchorRaf: null,
    includeEditorCode: true,
    autoApplyCode: true,
    agentMode: true,
    scope: 'coding',
    agentRequired: false,
    agentTurn: null,
    agentCompiled: false,
    lastAssistantNode: null,
    panelRegistered: false,
    panelDrag: null
  };

  var limits = { maxChars: 4000, contextMessages: 10, pageSize: 50 };

  function authApi() {
    return window.ArduiBlokAuth || null;
  }

  function hasAuthToken() {
    var auth = authApi();
    if (auth && typeof auth.isLoggedIn === 'function' && auth.isLoggedIn()) return true;
    // Token di localStorage sudah cukup untuk menampilkan bubble segera,
    // selagi /api/auth/me masih memvalidasi sesi di latar belakang;
    // server tetap menegakkan autentikasi pada setiap permintaan.
    try {
      return !!window.localStorage.getItem('arduiblok_token');
    } catch (e) {
      return false;
    }
  }

  function getToken() {
    var auth = authApi();
    return auth && typeof auth.getToken === 'function' ? auth.getToken() : null;
  }

  function showAuthModal() {
    var auth = authApi();
    if (auth && typeof auth.showAuthModal === 'function') auth.showAuthModal();
  }

  function isMobileLayout() {
    return !!(window.matchMedia && window.matchMedia('(max-width: 640px)').matches);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function escapeAttr(value) {
    return escapeHtml(value).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function renderInline(text) {
    var escaped = escapeHtml(text).replace(/[\uE000\uE001]/g, '');
    var codeTokens = [];
    var tokenized = escaped.replace(/`([^`\n]+)`/g, function (_, code) {
      var idx = codeTokens.length;
      codeTokens.push(code);
      return '\uE000AICODE_' + idx + '\uE001';
    });
    return applyInlineMarkdown(tokenized).replace(/\uE000AICODE_(\d+)\uE001/g, function (_, idx) {
      return '<code>' + codeTokens[Number(idx)] + '</code>';
    });
  }

  function applyInlineMarkdown(part) {
    return String(part)
      .replace(/^#{1,4}\s+(.+)$/gm, '<strong class="ai-md-heading">$1</strong>')
      .replace(/^\s*[-*]\s+/gm, '• ')
      .replace(/^\s*>\s?/gm, '▎ ')
      .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
      .replace(/(^|[^*])\*\*([^\n]+?)\*\*/g, '$1<strong>$2</strong>')
      .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');
  }

  function splitTableRow(line) {
    var trimmed = String(line || '').trim();
    if (!trimmed || trimmed.indexOf('|') === -1) return null;
    if (trimmed.charAt(0) === '|') trimmed = trimmed.slice(1);
    if (trimmed.length > 0 && trimmed.charAt(trimmed.length - 1) === '|' && trimmed.charAt(trimmed.length - 2) !== '\\') {
      trimmed = trimmed.slice(0, -1);
    }
    var cells = [];
    var current = '';
    var inCode = false;
    for (var i = 0; i < trimmed.length; i += 1) {
      var ch = trimmed.charAt(i);
      if (ch === '\\' && i + 1 < trimmed.length && trimmed.charAt(i + 1) === '|') {
        current += '|';
        i += 1;
        continue;
      }
      if (ch === '`') {
        inCode = !inCode;
        current += ch;
        continue;
      }
      if (ch === '|' && !inCode) {
        cells.push(current.trim());
        current = '';
        continue;
      }
      current += ch;
    }
    cells.push(current.trim());
    return cells;
  }

  function parseTableAlignments(line) {
    var cells = splitTableRow(line);
    if (!cells || !cells.length) return null;
    var aligns = [];
    for (var i = 0; i < cells.length; i += 1) {
      var cell = cells[i];
      if (!/^:?-{1,}:?$/.test(cell)) return null;
      var left = cell.charAt(0) === ':';
      var right = cell.charAt(cell.length - 1) === ':';
      if (left && right) aligns.push('center');
      else if (right) aligns.push('right');
      else if (left) aligns.push('left');
      else aligns.push('');
    }
    return aligns;
  }

  function renderTableHtml(headers, aligns, rows) {
    var html = '<div class="ai-md-table-wrap"><table class="ai-md-table"><thead><tr>';
    for (var h = 0; h < aligns.length; h += 1) {
      var alignStyle = aligns[h] ? ' style="text-align:' + aligns[h] + '"' : '';
      html += '<th' + alignStyle + '>' + renderInline(headers[h] || '') + '</th>';
    }
    html += '</tr></thead>';
    if (rows.length) {
      html += '<tbody>';
      for (var r = 0; r < rows.length; r += 1) {
        html += '<tr>';
        for (var c = 0; c < aligns.length; c += 1) {
          var cellStyle = aligns[c] ? ' style="text-align:' + aligns[c] + '"' : '';
          html += '<td' + cellStyle + '>' + renderInline(rows[r][c] || '') + '</td>';
        }
        html += '</tr>';
      }
      html += '</tbody>';
    }
    html += '</table></div>';
    return html;
  }

  function renderTextBlock(text) {
    var source = String(text == null ? '' : text);
    if (!source) return '';
    if (source.indexOf('|') === -1) {
      return renderInline(source);
    }
    var lines = source.split(/\r?\n/);
    var output = '';
    var textBuffer = [];
    var flushText = function (trimTrailingBlank) {
      if (trimTrailingBlank && textBuffer.length && textBuffer[textBuffer.length - 1].trim() === '') {
        textBuffer.pop();
      }
      if (textBuffer.length) {
        output += renderInline(textBuffer.join('\n'));
        textBuffer = [];
      }
    };

    for (var i = 0; i < lines.length; i += 1) {
      if (i + 1 < lines.length) {
        var aligns = parseTableAlignments(lines[i + 1]);
        if (aligns) {
          var headers = splitTableRow(lines[i]);
          if (headers && headers.length === aligns.length) {
            flushText(true);
            var rows = [];
            var j = i + 2;
            while (j < lines.length) {
              var rowLine = lines[j];
              if (!rowLine.trim() || rowLine.indexOf('|') === -1 || /^\s*#{1,6}\s+/.test(rowLine)) {
                break;
              }
              var rowCells = splitTableRow(rowLine);
              if (!rowCells) break;
              rows.push(rowCells);
              j += 1;
            }
            output += renderTableHtml(headers, aligns, rows);
            if (j < lines.length && lines[j].trim() === '') {
              j += 1;
            }
            i = j - 1;
            continue;
          }
        }
      }
      textBuffer.push(lines[i]);
    }
    flushText(false);
    return output;
  }

  function renderRichText(text) {
    var source = String(text == null ? '' : text);
    var fence = /```([^\n`]*)\n?([\s\S]*?)```/g;
    var output = '';
    var lastIndex = 0;
    var match;
    while ((match = fence.exec(source)) !== null) {
      output += renderTextBlock(source.slice(lastIndex, match.index));
      var lang = (match[1] || '').trim();
      var code = match[2].replace(/\n$/, '');
      var label = lang || 'kode';
      output +=
        '<div class="ai-code-block">' +
          '<div class="ai-code-header">' +
            '<span class="ai-code-lang">' + escapeHtml(label) + '</span>' +
            '<button type="button" class="ai-code-copy-btn" aria-label="Salin seluruh kode">📋 Salin</button>' +
          '</div>' +
          '<pre><code' + (lang ? ' data-lang="' + escapeAttr(lang) + '"' : '') + '>' + escapeHtml(code) + '</code></pre>' +
        '</div>';
      lastIndex = fence.lastIndex;
    }
    output += renderTextBlock(source.slice(lastIndex));
    return output;
  }

  function buildMessageNode(role, content) {
    var wrap = document.createElement('div');
    wrap.className = 'ai-chat-msg ai-chat-msg-' + role;
    if (role === 'assistant') {
      var avatar = document.createElement('span');
      avatar.className = 'ai-chat-msg-avatar';
      avatar.setAttribute('aria-hidden', 'true');
      avatar.textContent = '🤖';
      wrap.appendChild(avatar);
    }
    var body = document.createElement('div');
    body.className = 'ai-chat-msg-body';
    var text = document.createElement('div');
    text.className = 'ai-chat-msg-text';
    text.innerHTML = renderRichText(content);
    body.appendChild(text);
    wrap.appendChild(body);
    return wrap;
  }

  function appendMessage(role, content) {
    if (!els.messages) return null;
    var node = buildMessageNode(role, content);
    els.messages.appendChild(node);
    return node;
  }

  function isNearBottom() {
    var el = els.messages;
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }

  function scrollToBottom() {
    if (!els.messages) return;
    els.messages.scrollTop = els.messages.scrollHeight;
  }

  function appendMessageSmart(role, content) {
    var nearBottom = isNearBottom();
    var node = appendMessage(role, content);
    if (nearBottom) scrollToBottom();
    return node;
  }

  function showSystem(message) {
    appendMessageSmart('system', message);
  }

  function showError(message) {
    appendMessageSmart('error', message || 'Terjadi kesalahan.');
  }

  function showWelcome() {
    if (!els.messages) return;
    els.messages.innerHTML = '';
    appendMessage('assistant', 'Halo! Saya Asisten AI ArduiBlok. Tanya apa saja tentang Arduino, blok, kode, atau perangkat Anda.');
  }

  function showTyping(baseLabel) {
    removeTyping();
    if (!els.messages) return null;
    var wrap = document.createElement('div');
    wrap.className = 'ai-chat-msg ai-chat-msg-assistant ai-chat-msg-typing';
    var avatar = document.createElement('span');
    avatar.className = 'ai-chat-msg-avatar';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = '🤖';
    var body = document.createElement('div');
    body.className = 'ai-chat-msg-body';
    var typingWrap = document.createElement('div');
    typingWrap.className = 'ai-chat-typing-wrap';
    var typing = document.createElement('div');
    typing.className = 'ai-chat-typing';
    typing.setAttribute('aria-label', 'Asisten sedang mengetik');
    typing.innerHTML = '<span></span><span></span><span></span>';
    var label = document.createElement('span');
    label.className = 'ai-chat-typing-label';
    label.id = 'aiChatTypingLabel';
    var base = baseLabel || 'AI sedang menyiapkan jawaban…';
    label.textContent = base;
    typingWrap.appendChild(typing);
    typingWrap.appendChild(label);
    body.appendChild(typingWrap);
    wrap.appendChild(avatar);
    wrap.appendChild(body);
    var nearBottom = isNearBottom();
    els.messages.appendChild(wrap);
    state.typingEl = wrap;
    var seconds = 0;
    state.typingTimer = window.setInterval(function () {
      seconds += 1;
      label.textContent = base + ' (' + seconds + ' dtk)';
    }, 1000);
    if (nearBottom) scrollToBottom();
    return wrap;
  }

  function removeTyping() {
    if (state.typingTimer !== null) {
      window.clearInterval(state.typingTimer);
      state.typingTimer = null;
    }
    if (state.typingEl && state.typingEl.parentNode) {
      state.typingEl.parentNode.removeChild(state.typingEl);
    }
    state.typingEl = null;
  }

  // ---- AI reasoning panel (chat & agent) ----
  // Penalaran model bersifat sementara: hanya ditampilkan sebagai teks biasa
  // (textContent), tidak pernah dirender sebagai markdown, dan tidak disimpan.

  var REASONING_DISPLAY_CAP = 20000;
  var reasoningSeq = 0;

  function formatReasoningCount(count) {
    var n = count > 0 ? count : 0;
    if (n < 1000) return n + ' karakter';
    var k = (n / 1000).toFixed(1);
    if (k.slice(-2) === '.0') k = k.slice(0, -2);
    return k + 'k karakter';
  }

  function elapsedSecondsSince(startedAt) {
    if (!startedAt) return null;
    return Math.max(0, Math.round((Date.now() - startedAt) / 1000));
  }

  function assistantBodyEl() {
    if (!state.assistantBubble) return null;
    return state.assistantBubble.querySelector('.ai-chat-msg-body');
  }

  function createReasoningPanel(container, beforeNode) {
    if (!container) return null;
    reasoningSeq += 1;
    var bodyId = 'aiReasoningBody' + reasoningSeq;
    var panel = document.createElement('div');
    panel.className = 'ai-reasoning';
    var toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'ai-reasoning-toggle';
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-controls', bodyId);
    var icon = document.createElement('span');
    icon.className = 'ai-reasoning-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = '🧠';
    var label = document.createElement('span');
    label.className = 'ai-reasoning-label';
    label.textContent = 'Proses berpikir…';
    var count = document.createElement('span');
    count.className = 'ai-reasoning-count';
    var body = document.createElement('pre');
    body.className = 'ai-reasoning-body';
    body.id = bodyId;
    body.hidden = true;
    toggle.appendChild(icon);
    toggle.appendChild(label);
    toggle.appendChild(count);
    panel.appendChild(toggle);
    panel.appendChild(body);
    toggle.addEventListener('click', function () {
      var expanded = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', expanded ? 'false' : 'true');
      body.hidden = expanded;
    });
    container.insertBefore(panel, beforeNode || null);
    return {
      node: panel,
      toggle: toggle,
      label: label,
      count: count,
      body: body,
      text: '',
      finalized: false
    };
  }

  function appendReasoningText(panel, chunk) {
    if (!panel) return;
    var piece = String(chunk == null ? '' : chunk);
    if (!piece) return;
    var room = REASONING_DISPLAY_CAP - panel.text.length;
    if (room <= 0) return;
    if (piece.length > room) piece = piece.slice(0, room);
    panel.text += piece;
    // Selalu textContent: reasoning bukan konten markdown/HTML.
    panel.body.textContent = panel.text;
    panel.count.textContent = formatReasoningCount(panel.text.length);
    var body = panel.body;
    if (body.scrollHeight - body.scrollTop - body.clientHeight < 24) {
      body.scrollTop = body.scrollHeight;
    }
  }

  function finalizeReasoning(panel, seconds) {
    if (!panel || panel.finalized) return;
    panel.finalized = true;
    var secs = typeof seconds === 'number' && isFinite(seconds) ? Math.max(0, Math.round(seconds)) : null;
    panel.label.textContent = secs === null
      ? 'Proses berpikir selesai'
      : 'Proses berpikir selesai · ' + secs + ' dtk';
  }

  function ensureAssistantBubble() {
    if (state.assistantBubble && state.assistantBubble.parentNode) return;
    removeTyping();
    if (!els.messages) return;
    var wrap = document.createElement('div');
    wrap.className = 'ai-chat-msg ai-chat-msg-assistant';
    var avatar = document.createElement('span');
    avatar.className = 'ai-chat-msg-avatar';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = '🤖';
    var body = document.createElement('div');
    body.className = 'ai-chat-msg-body';
    var text = document.createElement('div');
    text.className = 'ai-chat-msg-text';
    body.appendChild(text);
    wrap.appendChild(avatar);
    wrap.appendChild(body);
    els.messages.appendChild(wrap);
    state.assistantBubble = wrap;
    state.assistantTextEl = text;
    state.loadedCount += 1;
  }

  function flushAssistant() {
    if (!state.assistantBubble || !state.assistantTextEl) return;
    var nearBottom = isNearBottom();
    state.assistantTextEl.innerHTML = renderRichText(state.assistantText);
    state.lastAssistantNode = state.assistantBubble;
    if (nearBottom) scrollToBottom();
  }

  function queueAssistantText(chunk) {
    if (!chunk) return;
    state.assistantText += chunk;
    if (state.rafId !== null) return;
    state.rafId = window.requestAnimationFrame(function () {
      state.rafId = null;
      flushAssistant();
    });
  }

  function flushNow() {
    if (state.rafId !== null) {
      window.cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
    flushAssistant();
  }

  function setSendState() {
    if (!els.sendBtn) return;
    els.sendBtn.disabled = state.streaming || !state.inputEnabled;
  }

  function hintText() {
    return state.inputEnabled ? 'Enter kirim · Shift+Enter baris baru' : 'Asisten AI tidak tersedia.';
  }

  function setBusyUi(busy) {
    if (busy) {
      if (els.input) els.input.disabled = true;
      if (els.sendBtn) {
        els.sendBtn.disabled = true;
        els.sendBtn.textContent = '⏳';
        els.sendBtn.classList.add('is-busy');
      }
      if (els.hint) els.hint.textContent = 'AI sedang membalas… tunggu sebentar.';
      return;
    }
    if (els.input) els.input.disabled = !state.inputEnabled;
    if (els.sendBtn) {
      els.sendBtn.textContent = '➤';
      els.sendBtn.classList.remove('is-busy');
    }
    setSendState();
    if (els.hint) els.hint.textContent = hintText();
  }

  function setStreaming(value) {
    state.streaming = !!value;
    if (els.messages) els.messages.setAttribute('aria-busy', value ? 'true' : 'false');
    setSendState();
  }

  function finishStream() {
    if (!state.streaming) return;
    state.streaming = false;
    flushNow();
    removeTyping();
    var hadReply = !!state.assistantText;
    // Panel reasoning adalah elemen terpisah dari teks jawaban: bubble yang
    // hanya berisi reasoning tidak dibuang oleh pembersihan bubble teks.
    var hadReasoning = !!state.reasoningPanel;
    if (hadReasoning) finalizeReasoning(state.reasoningPanel, elapsedSecondsSince(state.reasoningStartedAt));
    if (state.assistantBubble && !hadReply && !hadReasoning && state.assistantBubble.parentNode) {
      state.assistantBubble.parentNode.removeChild(state.assistantBubble);
      state.loadedCount = Math.max(0, state.loadedCount - 1);
    }
    if (!hadReply && !state.replyErrorShown && !state.abortedByUser) {
      showSystem('Model AI tidak memberikan jawaban. Coba kirim ulang, atau periksa konfigurasi AI di panel admin.');
    }
    state.assistantBubble = null;
    state.assistantTextEl = null;
    state.assistantText = '';
    state.reasoningPanel = null;
    state.reasoningStartedAt = null;
    state.abortController = null;
    setBusyUi(false);
    setSendState();
    if (els.messages) els.messages.setAttribute('aria-busy', 'false');
    if (els.input && state.inputEnabled && state.panelOpen) {
      try { els.input.focus(); } catch (e) {}
    }
  }

  function abortStream() {
    state.abortedByUser = true;
    // Hentikan juga siklus agent yang sedang berjalan (dipakai closePanel,
    // percakapan baru, dan pemuatan riwayat).
    if (state.agentTurn) state.agentTurn.aborted = true;
    if (state.abortController) {
      try { state.abortController.abort(); } catch (e) {}
      state.abortController = null;
    }
    finishStream();
  }

  function resetPagination() {
    state.loadedCount = 0;
    state.hasMore = false;
    updateLoadMoreButton();
  }

  function applyEffectiveSessionId(id) {
    if (!id) return;
    var next = String(id);
    if (state.sessionId === next) return;
    state.sessionId = next;
    resetPagination();
  }

  function parseSSEBlock(block) {
    var eventName = 'message';
    var dataLines = [];
    block.split(/\r?\n/).forEach(function (line) {
      if (!line || line.charAt(0) === ':') return;
      var index = line.indexOf(':');
      var field = index === -1 ? line : line.slice(0, index);
      var value = index === -1 ? '' : line.slice(index + 1);
      if (value.charAt(0) === ' ') value = value.slice(1);
      if (field === 'event') eventName = value;
      else if (field === 'data') dataLines.push(value);
    });
    if (!dataLines.length) return null;
    var payload;
    try { payload = JSON.parse(dataLines.join('\n')); } catch (e) { return null; }
    if (!payload || typeof payload !== 'object') return null;
    return { event: eventName, payload: payload };
  }

  function handleSSEBlock(block) {
    var parsed = parseSSEBlock(block);
    if (!parsed) return;
    var eventName = parsed.event;
    var payload = parsed.payload;

    if (eventName === 'meta') {
      applyEffectiveSessionId(payload.sessionId);
      return;
    }
    if (eventName === 'reasoning') {
      if (!state.streaming) return;
      var reasoningChunk = payload.text == null ? '' : String(payload.text);
      if (!reasoningChunk) return;
      ensureAssistantBubble();
      if (!state.reasoningPanel) {
        state.reasoningPanel = createReasoningPanel(assistantBodyEl(), state.assistantTextEl);
        if (!state.reasoningPanel) return;
        state.reasoningStartedAt = Date.now();
      }
      appendReasoningText(state.reasoningPanel, reasoningChunk);
      return;
    }
    if (eventName === 'done') {
      applyEffectiveSessionId(payload.sessionId);
      if (payload.text && !state.assistantText) {
        ensureAssistantBubble();
        state.assistantText = String(payload.text);
        flushNow();
      }
      // Reasoning yang tidak terkirim sebagai stream tetap ditampilkan dari
      // payload done; durasinya tidak diketahui sehingga tanpa angka detik.
      if (payload.reasoning && !state.reasoningPanel) {
        ensureAssistantBubble();
        state.reasoningPanel = createReasoningPanel(assistantBodyEl(), state.assistantTextEl);
        state.reasoningStartedAt = null;
        if (state.reasoningPanel) appendReasoningText(state.reasoningPanel, payload.reasoning);
      }
      var rawReply = state.assistantText;
      var replyNode = state.assistantBubble;
      if (state.assistantText) applyStatusFromState();
      finishStream();
      if (rawReply && replyNode) processAssistantCode(replyNode, rawReply);
      return;
    }
    if (eventName === 'error') {
      state.replyErrorShown = true;
      setStatusIndicator('offline', payload.message);
      showError(payload.message || 'Terjadi kesalahan pada asisten AI.');
      finishStream();
      return;
    }
    if (eventName === 'delta') {
      if (!state.streaming) return;
      var chunk = payload.text == null ? '' : String(payload.text);
      if (!chunk) return;
      ensureAssistantBubble();
      queueAssistantText(chunk);
    }
  }

  function drainSSE(buffer) {
    var match;
    while ((match = buffer.match(/\r?\n\r?\n/)) !== null) {
      var block = buffer.slice(0, match.index);
      buffer = buffer.slice(match.index + match[0].length);
      if (block.trim()) handleSSEBlock(block);
    }
    return buffer;
  }

  var CONTEXT_LIMITS = { code: 20000, compileOutput: 4000 };
  var TRUNCATED_MARKER = '... (dipotong)';

  function truncateContext(value, max) {
    var text = String(value == null ? '' : value);
    if (text.length <= max) return text;
    return text.slice(0, max - TRUNCATED_MARKER.length) + TRUNCATED_MARKER;
  }

  // Potong dari awal, pertahankan ekor (untuk output kompilasi panjang).
  function truncateTail(value, max) {
    var text = String(value == null ? '' : value);
    if (text.length <= max) return text;
    var marker = TRUNCATED_MARKER + '\n';
    return marker + text.slice(text.length - Math.max(0, max - marker.length));
  }

  function collectEditorContext() {
    var mode = document.body && document.body.classList.contains('mode-text') ? 'text' : 'block';
    var code = '';
    try {
      if (mode === 'text') {
        if (window.ArduiBlokEditor && typeof window.ArduiBlokEditor.getValue === 'function') {
          code = window.ArduiBlokEditor.getValue() || '';
        }
      } else if (typeof arduinoGenerator !== 'undefined' && window.workspace) {
        code = arduinoGenerator.workspaceToCode(window.workspace) || '';
      }
    } catch (e) {
      code = '';
    }
    code = String(code).trim();
    var simSnap = null;
    try {
      if (window.ArduiBlokSimulatorUI && typeof window.ArduiBlokSimulatorUI.getAiContextSnapshot === 'function') {
        simSnap = window.ArduiBlokSimulatorUI.getAiContextSnapshot();
      }
    } catch (e) {
      simSnap = null;
    }
    if (!code && !simSnap) return null;

    var boardConfig = window.currentBoardConfig || null;
    var board = boardConfig ? String(boardConfig.displayName || boardConfig.shortLabel || '') : '';
    var fqbn = boardConfig ? String(boardConfig.fqbn || '') : '';

    var compileOutput = '';
    try {
      var outputEl = document.getElementById('outputContent');
      var rawOutput = outputEl ? String(outputEl.innerText || outputEl.textContent || '').trim() : '';
      if (rawOutput && rawOutput.indexOf('Klik tombol "Compile"') !== 0) {
        compileOutput = rawOutput;
      }
    } catch (e) {
      compileOutput = '';
    }

    var ctxObj = {
      code: truncateContext(code, CONTEXT_LIMITS.code),
      board: board,
      fqbn: fqbn,
      mode: mode,
      compileOutput: truncateContext(compileOutput, CONTEXT_LIMITS.compileOutput)
    };
    if (simSnap) ctxObj.simulator = simSnap;
    return ctxObj;
  }

  function setOptionItemState(btn, active) {
    if (!btn) return;
    btn.classList.toggle('is-active', !!active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
    var pill = btn.querySelector('.ai-chat-opt-pill');
    if (pill) pill.textContent = active ? 'ON' : 'OFF';
  }

  function updateOptionsSummary() {
    var count = (state.autoApplyCode ? 1 : 0) + (state.agentMode ? 1 : 0) + (state.includeEditorCode ? 1 : 0);
    if (els.optionsCount) {
      els.optionsCount.textContent = count > 0 ? (count + ' aktif') : 'mati';
    }
    if (els.optionsTrigger) {
      els.optionsTrigger.classList.toggle('is-active', count > 0);
    }
  }

  function setOptionsOpen(open) {
    var show = !!open;
    if (els.optionsMenu) els.optionsMenu.classList.toggle('hidden', !show);
    if (els.optionsTrigger) els.optionsTrigger.setAttribute('aria-expanded', show ? 'true' : 'false');
  }

  function updateAttachButton() {
    var active = !!state.includeEditorCode;
    setOptionItemState(els.attachCodeBtn, active);
    if (els.attachLabel) {
      els.attachLabel.textContent = active ? 'Kode editor disertakan' : 'Sertakan kode editor';
    }
    if (els.attachHint) els.attachHint.hidden = !active;
    updateOptionsSummary();
  }

  function updateAutoApplyButton() {
    var active = !!state.autoApplyCode;
    setOptionItemState(els.autoApplyBtn, active);
    if (els.autoApplyLabel) {
      els.autoApplyLabel.textContent = active ? 'Edit otomatis: aktif' : 'Edit otomatis: mati';
    }
    updateOptionsSummary();
  }

  function updateAgentButton() {
    var active = !!state.agentMode;
    var locked = !!state.agentRequired;
    setOptionItemState(els.agentBtn, active);
    if (els.agentBtn) {
      if (locked) {
        els.agentBtn.setAttribute('aria-disabled', 'true');
        els.agentBtn.title = 'Lingkup coding: mode Agent selalu aktif dan tidak bisa dimatikan.';
      } else {
        els.agentBtn.removeAttribute('aria-disabled');
        els.agentBtn.removeAttribute('title');
      }
    }
    if (els.agentLabel) {
      els.agentLabel.textContent = locked
        ? 'Agent: wajib (coding)'
        : (active ? 'Agent: aktif' : 'Agent: mati');
    }
    updateOptionsSummary();
  }

  function appendAttachedNote(userNode, context) {
    if (!userNode) return;
    var body = userNode.querySelector('.ai-chat-msg-body');
    if (!body) return;
    var code = context && context.code ? context.code : '';
    var board = context && context.board ? context.board : '';
    var lines = code ? code.split('\n').length : 0;
    var chars = code.length;
    var text = '📎 kode editor disertakan' +
      (board ? ' · ' + board : '') +
      (lines ? ' · ' + lines + ' baris' : '') +
      (chars >= 1000 ? ' · ' + Math.round(chars / 1000) + 'k karakter' : '') +
      (context && context.simulator ? ' · + simulasi & peta track' : '');
    if (chars > 12000) text += ' · kode besar, ringkas bila perlu';
    var note = document.createElement('span');
    note.className = chars > 12000 ? 'ai-chat-attached-note is-warning' : 'ai-chat-attached-note';
    note.textContent = text;
    body.appendChild(note);
  }

  function sendMessage() {
    if (!els.input || state.streaming || state.agentTurn || !state.inputEnabled) return;
    var text = els.input.value.trim();
    if (!text) return;
    state.replyErrorShown = false;
    state.abortedByUser = false;
    if (text.length > limits.maxChars) {
      showError('Pesan terlalu panjang (maksimal ' + limits.maxChars + ' karakter).');
      return;
    }
    setOptionsOpen(false);
    // Mode agent: alur tool-loop terpisah saat di mode teks; di mode blok fallback ke chat.
    if (state.agentMode && isTextMode()) {
      runAgentTurn(text);
      return;
    }
    var context = null;
    if (state.includeEditorCode) {
      context = collectEditorContext();
    }
    var userNode = appendMessageSmart('user', text);
    if (context) appendAttachedNote(userNode, context);
    state.loadedCount += 1;
    els.input.value = '';
    autoGrow();
    state.assistantText = '';
    state.assistantBubble = null;
    state.assistantTextEl = null;
    state.reasoningPanel = null;
    state.reasoningStartedAt = null;
    setStreaming(true);
    setBusyUi(true);
    showTyping(context ? 'AI sedang membaca kode editor…' : 'AI sedang menyiapkan jawaban…');

    var controller = window.AbortController ? new window.AbortController() : null;
    state.abortController = controller;
    var headers = { 'Content-Type': 'application/json', 'Accept': 'text/event-stream' };
    var token = getToken();
    if (token) headers.Authorization = 'Bearer ' + token;
    var body = { message: text };
    if (state.sessionId) body.sessionId = state.sessionId;
    if (context) body.context = context;

    fetch('/api/ai/chat', {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(body),
      signal: controller ? controller.signal : undefined
    }).then(function (response) {
      if (response.status === 401) {
        showAuthModal();
        closePanel();
        return;
      }
      var contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (contentType.indexOf('application/json') !== -1) {
        return response.json().then(function (data) {
          var message = data && (data.error || data.message);
          state.replyErrorShown = true;
          setStatusIndicator('offline', message);
          showError(message || 'Permintaan gagal (' + response.status + ').');
        }, function () {
          state.replyErrorShown = true;
          setStatusIndicator('offline');
          showError('Permintaan gagal (' + response.status + ').');
        });
      }
      if (!response.ok || !response.body || !response.body.getReader) {
        state.replyErrorShown = true;
        setStatusIndicator('offline');
        showError('Koneksi ke server gagal. Coba lagi.');
        return;
      }
      var reader = response.body.getReader();
      var decoder = new TextDecoder('utf-8');
      var buffer = '';
      function pump() {
        return reader.read().then(function (result) {
          if (result.done) {
            if (buffer.trim()) handleSSEBlock(buffer);
            return;
          }
          if (!state.streaming) {
            try { reader.cancel(); } catch (e) {}
            return;
          }
          buffer += decoder.decode(result.value, { stream: true });
          buffer = drainSSE(buffer);
          return pump();
        });
      }
      return pump();
    }).catch(function (error) {
      if (error && error.name === 'AbortError') return;
      if (!state.streaming) return;
      state.replyErrorShown = true;
      setStatusIndicator('offline');
      showError('Koneksi ke server gagal. Coba lagi.');
    }).then(function () {
      finishStream();
    });
  }

  // ---- AI code edit diff (text mode) ----

  var DIFF_LCS_LIMIT = 4000000;
  var DIFF_RENDER_CAP = 150;
  var APPLICABLE_LANGS = { c: 1, cpp: 1, 'c++': 1, ino: 1, arduino: 1, 'arduino-cpp': 1 };
  var ARDUINO_HINT = /(void\s+setup\s*\(|void\s+loop\s*\(|#include\s*<)/;
  var CODE_FENCE = /```([a-zA-Z0-9_+\-]*)\r?\n([\s\S]*?)```/g;

  function isTextMode() {
    return !!(document.body && document.body.classList.contains('mode-text'));
  }

  function editorApi() {
    return window.ArduiBlokEditor || null;
  }

  function editorApiFn(name) {
    var api = editorApi();
    return api && typeof api[name] === 'function' ? api[name] : null;
  }

  function isApplicableBlock(lang, body) {
    var normalized = String(lang || '').toLowerCase();
    if (APPLICABLE_LANGS[normalized]) return true;
    if (!normalized) return ARDUINO_HINT.test(body);
    return false;
  }

  function extractApplicableCode(rawText) {
    var source = String(rawText == null ? '' : rawText);
    var regex = new RegExp(CODE_FENCE.source, 'g');
    var match;
    var last = null;
    while ((match = regex.exec(source)) !== null) {
      var lang = match[1] || '';
      var body = match[2] || '';
      if (isApplicableBlock(lang, body)) last = body;
    }
    if (last === null) return null;
    return last.replace(/\n$/, '');
  }

  function splitCodeLines(code) {
    var text = String(code == null ? '' : code);
    if (!text) return [];
    return text.split(/\r?\n/);
  }

  function computeLineDiff(oldLines, newLines) {
    oldLines = oldLines || [];
    newLines = newLines || [];
    var oldLen = oldLines.length;
    var newLen = newLines.length;
    var ops = [];
    var i;
    var j;

    if (oldLen * newLen > DIFF_LCS_LIMIT) {
      for (i = 0; i < oldLen; i++) ops.push({ type: 'del', oldIndex: i });
      for (j = 0; j < newLen; j++) ops.push({ type: 'add', newIndex: j });
      return ops;
    }

    var cols = newLen + 1;
    var dp = new Int32Array((oldLen + 1) * cols);
    for (i = oldLen - 1; i >= 0; i--) {
      var rowBase = i * cols;
      var nextBase = (i + 1) * cols;
      for (j = newLen - 1; j >= 0; j--) {
        if (oldLines[i] === newLines[j]) dp[rowBase + j] = dp[nextBase + j + 1] + 1;
        else dp[rowBase + j] = Math.max(dp[nextBase + j], dp[rowBase + j + 1]);
      }
    }

    i = 0;
    j = 0;
    while (i < oldLen && j < newLen) {
      if (oldLines[i] === newLines[j]) {
        ops.push({ type: 'eq', oldIndex: i, newIndex: j });
        i++;
        j++;
      } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
        ops.push({ type: 'del', oldIndex: i });
        i++;
      } else {
        ops.push({ type: 'add', newIndex: j });
        j++;
      }
    }
    while (i < oldLen) { ops.push({ type: 'del', oldIndex: i }); i++; }
    while (j < newLen) { ops.push({ type: 'add', newIndex: j }); j++; }
    return ops;
  }

  function summarizeDiff(ops, oldLines, newLines) {
    var addedRanges = [];
    var removedLines = [];
    var removedHunks = [];
    var addedCount = 0;
    var removedCount = 0;
    var rangeStart = -1;
    var rangeEnd = -1;
    var delHunk = null;
    var currentNewRow = 0;

    function closeRange() {
      if (rangeStart !== -1) {
        addedRanges.push({ start: rangeStart, end: rangeEnd });
        rangeStart = -1;
        rangeEnd = -1;
      }
    }

    function closeDelHunk() {
      if (delHunk && delHunk.lines.length) {
        removedHunks.push(delHunk);
      }
      delHunk = null;
    }

    for (var k = 0; k < ops.length; k++) {
      var op = ops[k];
      if (op.type === 'add') {
        closeDelHunk();
        addedCount++;
        if (rangeStart === -1) rangeStart = op.newIndex;
        else if (op.newIndex !== rangeEnd + 1) { closeRange(); rangeStart = op.newIndex; }
        rangeEnd = op.newIndex;
        currentNewRow = op.newIndex + 1;
      } else {
        closeRange();
        if (op.type === 'del') {
          removedCount++;
          var oldText = oldLines[op.oldIndex];
          removedLines.push({ index: op.oldIndex + 1, text: oldText });
          if (!delHunk) {
            delHunk = { anchorNewLine: currentNewRow, lines: [] };
          }
          delHunk.lines.push(oldText);
        } else {
          closeDelHunk();
          currentNewRow = op.newIndex + 1;
        }
      }
    }
    closeRange();
    closeDelHunk();

    return {
      addedRanges: addedRanges,
      removedLines: removedLines,
      removedHunks: removedHunks,
      addedCount: addedCount,
      removedCount: removedCount,
      addedIndexes: ops.filter(function (o) { return o.type === 'add'; }).map(function (o) { return o.newIndex; })
    };
  }

  function diffCodes(oldCode, newCode) {
    var oldLines = splitCodeLines(oldCode);
    var newLines = splitCodeLines(newCode);
    var ops = computeLineDiff(oldLines, newLines);
    var summary = summarizeDiff(ops, oldLines, newLines);
    summary.oldLines = oldLines;
    summary.newLines = newLines;
    return summary;
  }

  function appendNote(container, text) {
    if (!container) return null;
    var note = document.createElement('div');
    note.className = 'ai-diff-note';
    note.textContent = text;
    container.appendChild(note);
    return note;
  }

  function makeDiffButton(label, extraClass) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'ai-diff-btn' + (extraClass ? ' ' + extraClass : '');
    button.textContent = label;
    return button;
  }

  function copyText(value) {
    var text = String(value == null ? '' : value);
    if (window.navigator && window.navigator.clipboard && window.navigator.clipboard.writeText) {
      return window.navigator.clipboard.writeText(text).then(
        function () { return true; },
        function () { return legacyCopy(text); }
      );
    }
    return Promise.resolve(legacyCopy(text));
  }

  function legacyCopy(text) {
    try {
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      var ok = document.execCommand && document.execCommand('copy');
      document.body.removeChild(area);
      return ok ? true : false;
    } catch (e) {
      return false;
    }
  }

  function buildDiffSummary(diff) {
    var summary = document.createElement('div');
    summary.className = 'ai-diff-summary hidden';

    function addRow(kind, lineNumber, text) {
      var row = document.createElement('div');
      row.className = 'ai-diff-line ' + kind;
      var num = document.createElement('span');
      num.className = 'ai-diff-num';
      num.textContent = String(lineNumber);
      var sign = document.createElement('span');
      sign.className = 'ai-diff-sign';
      sign.textContent = kind === 'add' ? '+' : '-';
      var code = document.createElement('span');
      code.className = 'ai-diff-code';
      code.textContent = text;
      row.appendChild(num);
      row.appendChild(sign);
      row.appendChild(code);
      summary.appendChild(row);
    }

    var removedShown = Math.min(diff.removedLines.length, DIFF_RENDER_CAP);
    for (var r = 0; r < removedShown; r++) {
      addRow('del', diff.removedLines[r].index, diff.removedLines[r].text);
    }
    if (diff.removedLines.length > removedShown) {
      appendNote(summary, '… dan ' + (diff.removedLines.length - removedShown) + ' baris lainnya');
    }

    var addedShown = Math.min(diff.addedIndexes.length, DIFF_RENDER_CAP);
    for (var a = 0; a < addedShown; a++) {
      var idx = diff.addedIndexes[a];
      addRow('add', idx + 1, diff.newLines[idx]);
    }
    if (diff.addedIndexes.length > addedShown) {
      appendNote(summary, '… dan ' + (diff.addedIndexes.length - addedShown) + ' baris lainnya');
    }

    return summary;
  }

  function processAssistantCode(messageEl, rawText) {
    var proposed = extractApplicableCode(rawText);
    if (proposed === null) return;
    var body = messageEl ? messageEl.querySelector('.ai-chat-msg-body') : null;
    if (!body) return;
    if (!String(proposed).trim()) {
      appendNote(body, 'Blok kode kosong diabaikan.');
      return;
    }
    if (body.querySelector('.ai-diff-actions')) return;

    if (!isTextMode()) {
      appendNote(body, 'Beralih ke mode teks untuk menerapkan perubahan kode.');
      return;
    }
    var getValue = editorApiFn('getValue');
    if (!getValue) {
      appendNote(body, 'Editor kode belum siap untuk menerapkan perubahan.');
      return;
    }
    var current = String(getValue() || '');
    if (current.replace(/\s+$/, '') === proposed.replace(/\s+$/, '')) {
      appendNote(body, 'Tidak ada perubahan kode.');
      return;
    }

    var diff = diffCodes(current, proposed);
    var summaryEl = buildDiffSummary(diff);

    var actions = document.createElement('div');
    actions.className = 'ai-diff-actions';
    var applyBtn = makeDiffButton('📝 Terapkan ke Editor', 'ai-diff-apply');
    var viewBtn = makeDiffButton('🔍 Lihat Diff');
    var copyBtn = makeDiffButton('📋 Salin');

    var record = { applied: false, finalised: false, summaryEl: summaryEl };

    viewBtn.addEventListener('click', function () {
      var hidden = summaryEl.classList.toggle('hidden');
      viewBtn.classList.toggle('is-active', !hidden);
    });

    copyBtn.addEventListener('click', function () {
      copyText(proposed).then(function (ok) {
        copyBtn.textContent = ok ? '📋 Tersalin' : '📋 Gagal menyalin';
        window.setTimeout(function () { copyBtn.textContent = '📋 Salin'; }, 1500);
      });
    });

    applyBtn.addEventListener('click', function () {
      runApply();
    });

    actions.appendChild(applyBtn);
    actions.appendChild(viewBtn);
    actions.appendChild(copyBtn);
    body.appendChild(actions);
    body.appendChild(summaryEl);

    function runApply() {
      if (record.applied || record.finalised) return;
      var applyEdit = editorApiFn('applyAiEdit');
      var hasEdit = editorApiFn('hasAiEdit');
      if (!applyEdit) {
        appendNote(body, 'Editor teks tidak mendukung penerapan otomatis.');
        return;
      }
      if (hasEdit && hasEdit()) {
        appendNote(body, 'Selesaikan perubahan sebelumnya dulu.');
        return;
      }
      var result = applyEdit(proposed, diff.addedRanges, diff.removedHunks);
      if (!result) {
        appendNote(body, 'Gagal menerapkan perubahan ke editor.');
        return;
      }
      record.applied = true;
      summaryEl.classList.remove('hidden');

      while (actions.firstChild) actions.removeChild(actions.firstChild);
      var acceptBtn = makeDiffButton('✅ Terima', 'ai-diff-accept');
      var revertBtn = makeDiffButton('↩️ Batalkan', 'ai-diff-revert');

      acceptBtn.addEventListener('click', function () {
        if (record.finalised) return;
        var accept = editorApiFn('acceptAiEdit');
        if (!accept || accept() !== true) {
          appendNote(body, 'Perubahan sudah tidak aktif (kode mungkin telah dimuat ulang).');
          return;
        }
        record.finalised = true;
        summaryEl.classList.add('hidden');
        while (actions.firstChild) actions.removeChild(actions.firstChild);
        appendNote(body, 'Perubahan diterima.');
      });

      revertBtn.addEventListener('click', function () {
        if (record.finalised) return;
        var revert = editorApiFn('revertAiEdit');
        if (!revert || revert() !== true) {
          appendNote(body, 'Perubahan sudah tidak aktif (kode mungkin telah dimuat ulang).');
          return;
        }
        record.finalised = true;
        summaryEl.classList.add('hidden');
        while (actions.firstChild) actions.removeChild(actions.firstChild);
        appendNote(body, 'Perubahan dibatalkan.');
      });

      actions.appendChild(acceptBtn);
      actions.appendChild(revertBtn);
    }

    if (state.autoApplyCode) {
      runApply();
    }
  }

  // ---- AI agent mode (coding-only tool loop) ----

  var AGENT_MAX_STEPS = 4;
  var AGENT_POLL_INTERVAL = 500;
  var AGENT_COMPILE_TIMEOUT = 90000;

  function randomTurnId() {
    var hex = '0123456789abcdef';
    var values = null;
    try {
      if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
        values = new Uint8Array(16);
        window.crypto.getRandomValues(values);
      }
    } catch (e) {
      values = null;
    }
    var out = '';
    for (var i = 0; i < 16; i++) {
      out += values
        ? hex.charAt(values[i] % 16)
        : hex.charAt(Math.floor(Math.random() * 16));
    }
    return out;
  }

  // Output kompilasi mentah dari panel output (selalu string).
  function agentCompileOutputRaw() {
    var el = document.getElementById('outputContent');
    if (!el) return '';
    var raw = '';
    try { raw = String(el.textContent || ''); } catch (e) { raw = ''; }
    return raw.replace(/\s+$/, '');
  }

  // Output kompilasi tanpa placeholder bawaan panel output.
  function agentCompileOutputBody() {
    var raw = agentCompileOutputRaw().replace(/^\s+/, '');
    if (raw.indexOf('Klik tombol "Compile"') === 0) return '';
    return raw;
  }

  function agentSetText(bubble, text) {
    if (!bubble || !bubble.text) return;
    // Satu-satunya innerHTML di jalur agent: renderRichText sudah meng-escape input.
    bubble.text.innerHTML = renderRichText(text);
  }

  function createAgentBubble() {
    if (!els.messages) return null;
    var wrap = document.createElement('div');
    wrap.className = 'ai-chat-msg ai-chat-msg-assistant';
    var avatar = document.createElement('span');
    avatar.className = 'ai-chat-msg-avatar';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = '🤖';
    var body = document.createElement('div');
    body.className = 'ai-chat-msg-body';
    var steps = document.createElement('div');
    steps.className = 'ai-agent-steps';
    var text = document.createElement('div');
    text.className = 'ai-chat-msg-text';
    body.appendChild(steps);
    body.appendChild(text);
    wrap.appendChild(avatar);
    wrap.appendChild(body);
    var nearBottom = isNearBottom();
    els.messages.appendChild(wrap);
    state.loadedCount += 1;
    var bubble = { node: wrap, body: body, steps: steps, text: text, reasoning: null, reasoningStartedAt: null };
    state.lastAssistantNode = wrap;
    if (nearBottom) scrollToBottom();
    return bubble;
  }

  function appendAgentStep(stepsEl, name) {
    if (!stepsEl) return null;
    var row = document.createElement('div');
    row.className = 'ai-agent-step is-running';
    var nameEl = document.createElement('span');
    nameEl.className = 'ai-agent-step-name';
    nameEl.textContent = '🔧 ' + String(name == null ? '' : name);
    var statusEl = document.createElement('span');
    statusEl.className = 'ai-agent-step-status';
    statusEl.textContent = '…';
    var summaryEl = document.createElement('span');
    summaryEl.className = 'ai-agent-step-summary';
    row.appendChild(nameEl);
    row.appendChild(statusEl);
    row.appendChild(summaryEl);
    stepsEl.appendChild(row);
    if (isNearBottom()) scrollToBottom();
    return { row: row, statusEl: statusEl, summaryEl: summaryEl };
  }

  function finishAgentStep(handle, ok, summary) {
    if (!handle) return;
    handle.row.classList.remove('is-running');
    handle.row.classList.add(ok ? 'is-ok' : 'is-fail');
    handle.statusEl.textContent = ok ? '✓' : '✗';
    var text = String(summary == null ? '' : summary).replace(/\s+/g, ' ').trim();
    if (text.length > 120) text = text.slice(0, 117) + '…';
    handle.summaryEl.textContent = text;
  }

  function agentReadEditorTool() {
    if (!isTextMode()) return { ok: false, content: 'Mode teks tidak aktif; editor teks tidak dapat dibaca.' };
    var getValue = editorApiFn('getValue');
    if (!getValue) return { ok: false, content: 'Editor teks belum siap.' };
    var code;
    try { code = String(getValue() || ''); } catch (e) { return { ok: false, content: 'Gagal membaca editor.' }; }
    var boardConfig = window.currentBoardConfig || null;
    var board = boardConfig ? String(boardConfig.displayName || boardConfig.shortLabel || '') : '';
    var fqbn = boardConfig ? String(boardConfig.fqbn || '') : '';
    var lineCount = code ? code.split('\n').length : 0;
    var compileOut = truncateTail(agentCompileOutputBody(), CONTEXT_LIMITS.compileOutput);
    var content = [
      'Board: ' + (board || 'tidak diketahui'),
      'FQBN: ' + (fqbn || '-'),
      'Mode: text',
      'Baris editor: ' + lineCount,
      '',
      'Kode editor:',
      truncateContext(code, CONTEXT_LIMITS.code),
      '',
      'Output kompilasi terakhir:',
      compileOut || 'Belum ada output kompilasi.'
    ].join('\n');
    return { ok: true, content: content };
  }

  function agentCompileLogTool() {
    var raw = agentCompileOutputBody();
    if (!raw) return { ok: false, content: 'Belum ada output kompilasi.' };
    return { ok: true, content: truncateTail(raw, CONTEXT_LIMITS.compileOutput) };
  }

  function agentCompileTool() {
    if (state.agentCompiled) return Promise.resolve({ ok: false, content: 'Kompilasi hanya sekali per permintaan.' });
    var btn = document.getElementById('btnCompile');
    if (!btn || btn.disabled) return Promise.resolve({ ok: false, content: 'Tombol compile tidak tersedia.' });
    var before = agentCompileOutputRaw();
    state.agentCompiled = true;
    try {
      btn.click();
    } catch (e) {
      return Promise.resolve({ ok: false, content: 'Tombol compile tidak tersedia.' });
    }
    var startedAt = Date.now();
    return new Promise(function (resolve) {
      function poll() {
        var compiling = false;
        try { compiling = btn.classList.contains('compiling'); } catch (e) { compiling = false; }
        var current = agentCompileOutputRaw();
        if (!compiling && current !== before) {
          var tail = truncateTail(current, CONTEXT_LIMITS.compileOutput);
          resolve({ ok: true, content: tail || 'Kompilasi selesai tanpa output.' });
          return;
        }
        if (Date.now() - startedAt >= AGENT_COMPILE_TIMEOUT) {
          resolve({ ok: false, content: 'Kompilasi melebihi batas waktu.' });
          return;
        }
        window.setTimeout(poll, AGENT_POLL_INTERVAL);
      }
      window.setTimeout(poll, AGENT_POLL_INTERVAL);
    });
  }

  function agentProposePatchTool(args, bubble) {
    var patchCode = args && typeof args.code === 'string' ? args.code : '';
    if (!patchCode || !patchCode.trim() || patchCode.length > CONTEXT_LIMITS.code) {
      return { ok: false, content: 'Kode patch tidak valid.' };
    }
    if (!bubble || !bubble.body) return { ok: false, content: 'Area chat tidak tersedia.' };
    if (!isTextMode()) {
      appendNote(bubble.body, 'Beralih ke mode teks untuk menerapkan perubahan kode.');
      return { ok: false, content: 'Beralih ke mode teks untuk menerapkan perubahan kode.' };
    }
    var getValue = editorApiFn('getValue');
    if (!getValue) {
      appendNote(bubble.body, 'Editor kode belum siap untuk menerapkan perubahan.');
      return { ok: false, content: 'Editor kode belum siap untuk menerapkan perubahan.' };
    }
    var current = '';
    try { current = String(getValue() || ''); } catch (e) { current = ''; }

    var diff = diffCodes(current, patchCode);
    var summaryEl = buildDiffSummary(diff);
    summaryEl.classList.remove('hidden');

    appendNote(bubble.body, 'Patch usulan: +' + diff.addedCount + ' baris ditambah, -' + diff.removedCount + ' dihapus (belum diterapkan).');

    var actions = document.createElement('div');
    actions.className = 'ai-diff-actions';
    var applyBtn = makeDiffButton('📝 Terapkan ke Editor', 'ai-diff-apply');
    var cancelBtn = makeDiffButton('↩️ Batalkan', 'ai-diff-revert');
    actions.appendChild(applyBtn);
    actions.appendChild(cancelBtn);
    bubble.body.appendChild(actions);
    bubble.body.appendChild(summaryEl);

    var record = { applied: false, finalised: false };

    function applyPatch() {
      if (record.finalised || record.applied) return false;
      var applyEdit = editorApiFn('applyAiEdit');
      var hasEdit = editorApiFn('hasAiEdit');
      if (!applyEdit) {
        appendNote(bubble.body, 'Editor teks tidak mendukung penerapan otomatis.');
        return false;
      }
      if (hasEdit && hasEdit()) {
        appendNote(bubble.body, 'Selesaikan perubahan sebelumnya dulu.');
        return false;
      }
      var result = applyEdit(patchCode, diff.addedRanges, diff.removedHunks);
      if (!result) {
        appendNote(bubble.body, 'Gagal menerapkan perubahan ke editor.');
        return false;
      }
      record.applied = true;
      summaryEl.classList.add('hidden');
      applyBtn.textContent = '✅ Terima';
      appendNote(bubble.body, 'Patch diterapkan ke editor. Terima atau batalkan perubahan.');
      return true;
    }

    applyBtn.addEventListener('click', function () {
      if (record.finalised) return;
      if (record.applied) {
        var accept = editorApiFn('acceptAiEdit');
        if (!accept || accept() !== true) {
          appendNote(bubble.body, 'Perubahan sudah tidak aktif (kode mungkin telah dimuat ulang).');
          return;
        }
        record.finalised = true;
        summaryEl.classList.add('hidden');
        while (actions.firstChild) actions.removeChild(actions.firstChild);
        appendNote(bubble.body, 'Perubahan diterima.');
        return;
      }
      applyPatch();
    });

    cancelBtn.addEventListener('click', function () {
      if (record.finalised) return;
      if (record.applied) {
        var revert = editorApiFn('revertAiEdit');
        if (!revert || revert() !== true) {
          appendNote(bubble.body, 'Perubahan sudah tidak aktif (kode mungkin telah dimuat ulang).');
          return;
        }
        record.finalised = true;
        summaryEl.classList.add('hidden');
        while (actions.firstChild) actions.removeChild(actions.firstChild);
        appendNote(bubble.body, 'Perubahan dibatalkan.');
        return;
      }
      record.finalised = true;
      summaryEl.classList.add('hidden');
      while (actions.firstChild) actions.removeChild(actions.firstChild);
      appendNote(bubble.body, 'Patch dibatalkan.');
    });

    var autoApplied = false;
    if (state.autoApplyCode) {
      autoApplied = applyPatch();
    }

    if (isNearBottom()) scrollToBottom();

    return {
      ok: true,
      content: autoApplied
        ? 'Patch otomatis diterapkan ke editor (+' + diff.addedCount + ' baris ditambah, -' + diff.removedCount + ' dihapus); menunggu persetujuan pengguna.'
        : 'Patch disiapkan (' + diff.addedCount + ' baris ditambah, ' + diff.removedCount + ' dihapus); menunggu persetujuan pengguna.'
    };
  }

  function agentPatchLinesTool(args, bubble) {
    var getVal = editorApiFn('getValue');
    if (!getVal) {
      return { ok: false, content: 'Editor teks tidak tersedia. Minta pengguna beralih ke Mode Teks.' };
    }
    var edits = Array.isArray(args && args.edits) ? args.edits : [];
    if (!edits.length) {
      return { ok: false, content: 'Daftar edits kosong.' };
    }
    var current = String(getVal() || '');
    var updated = current;
    for (var i = 0; i < edits.length; i += 1) {
      var ed = edits[i];
      if (!ed || typeof ed.search !== 'string' || !ed.search || typeof ed.replace !== 'string') {
        return { ok: false, content: 'Format edit ke-' + (i + 1) + ' tidak valid.' };
      }
      var idx = updated.indexOf(ed.search);
      if (idx === -1) {
        var normUpdated = updated.replace(/\r\n/g, '\n');
        var normSearch = ed.search.replace(/\r\n/g, '\n');
        var normIdx = normUpdated.indexOf(normSearch);
        if (normIdx === -1) {
          return {
            ok: false,
            content: 'Potongan kode target untuk edit ke-' + (i + 1) + ' tidak ditemukan di editor. Panggil read_editor jika perlu memastikan isi kode.'
          };
        }
        updated = normUpdated.slice(0, normIdx) + ed.replace.replace(/\r\n/g, '\n') + normUpdated.slice(normIdx + normSearch.length);
      } else {
        updated = updated.slice(0, idx) + ed.replace + updated.slice(idx + ed.search.length);
      }
    }
    if (updated === current) {
      return { ok: true, content: 'Kode tidak berubah (hasil edit identik dengan editor saat ini).' };
    }
    return agentProposePatchTool({ code: updated }, bubble);
  }

  function runAgentTool(name, args, bubble) {
    var tool = String(name == null ? '' : name);
    var safeArgs = args && typeof args === 'object' ? args : {};
    try {
      if (tool === 'read_editor') return Promise.resolve(agentReadEditorTool());
      if (tool === 'get_compile_log') return Promise.resolve(agentCompileLogTool());
      if (tool === 'compile') return agentCompileTool();
      if (tool === 'patch_lines') return Promise.resolve(agentPatchLinesTool(safeArgs, bubble));
      if (tool === 'propose_patch') return Promise.resolve(agentProposePatchTool(safeArgs, bubble));
    } catch (e) {
      return Promise.resolve({ ok: false, content: 'Alat gagal dijalankan.' });
    }
    return Promise.resolve({ ok: false, content: 'Alat tidak dikenal.' });
  }

  // Parse stream SSE agent secara bertahap. Resolve hanya sekali, saat event
  // result/error tiba; stream yang berakhir lebih awal dianggap terputus.
  function readAgentSSE(response, options) {
    var opts = options || {};
    var reader = response.body.getReader();
    var decoder = new TextDecoder('utf-8');
    var buffer = '';
    return new Promise(function (resolve) {
      var settled = false;

      function settle(value) {
        if (settled) return;
        settled = true;
        resolve(value);
      }

      function interrupted() {
        settle({
          ok: false,
          status: response.status,
          data: { success: false, error: 'Koneksi terputus sebelum jawaban selesai.' }
        });
      }

      function dispatch(eventName, payload) {
        if (eventName === 'meta') {
          if (typeof opts.onMeta === 'function') opts.onMeta(payload);
          return;
        }
        if (eventName === 'reasoning') {
          if (typeof opts.onReasoning === 'function') opts.onReasoning(payload && payload.text);
          return;
        }
        if (eventName === 'delta') {
          if (typeof opts.onDelta === 'function') opts.onDelta(payload && payload.text);
          return;
        }
        if (eventName === 'result') {
          settle({ ok: true, status: response.status, data: payload });
          return;
        }
        if (eventName === 'error') {
          settle({
            ok: false,
            status: response.status,
            data: { success: false, error: (payload && payload.message) || 'Terjadi kesalahan pada agent AI.' }
          });
        }
      }

      function handleBlock(block) {
        var parsed = parseSSEBlock(block);
        if (!parsed) return;
        dispatch(parsed.event, parsed.payload);
      }

      function pump() {
        reader.read().then(function (result) {
          if (result.done) {
            buffer += decoder.decode();
            if (buffer.trim()) handleBlock(buffer);
            interrupted();
            return;
          }
          buffer += decoder.decode(result.value, { stream: true });
          var match;
          while (!settled && (match = buffer.match(/\r?\n\r?\n/)) !== null) {
            var block = buffer.slice(0, match.index);
            buffer = buffer.slice(match.index + match[0].length);
            if (block.trim()) handleBlock(block);
          }
          if (settled) {
            try { reader.cancel().catch(function () {}); } catch (e) {}
            return;
          }
          return pump();
        }).catch(function (error) {
          if (settled) return;
          if (error && error.name === 'AbortError') {
            settle({ aborted: true, ok: false, status: 0, data: null });
            return;
          }
          interrupted();
        });
      }

      pump();
    });
  }

  function agentRequest(payload, options) {
    var opts = options && typeof options === 'object' ? options : {};
    var headers = { 'Content-Type': 'application/json', 'Accept': 'text/event-stream' };
    var token = getToken();
    if (token) headers.Authorization = 'Bearer ' + token;
    return fetch('/api/ai/agent', {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(payload),
      signal: opts.signal || undefined
    }).then(function (response) {
      if (response.status === 401) {
        showAuthModal();
        closePanel();
        return { unauthorized: true, ok: false, status: 401, data: null };
      }
      var contentType = (response.headers.get('content-type') || '').toLowerCase();
      // Respons JSON (validasi/error) tetap memakai perilaku lama; hanya
      // respons SSE yang diparse bertahap.
      if (contentType.indexOf('application/json') !== -1 || !response.body || !response.body.getReader) {
        return response.json().catch(function () { return null; }).then(function (data) {
          return { ok: !!response.ok, status: response.status, data: data };
        });
      }
      return readAgentSSE(response, opts);
    }, function (error) {
      if (error && error.name === 'AbortError') return { aborted: true, ok: false, status: 0, data: null };
      return { networkError: true, ok: false, status: 0, data: null };
    });
  }

  function runAgentTurn(text) {
    if (!els.messages) return;
    var turn = { id: randomTurnId(), aborted: false };
    state.agentTurn = turn;
    state.agentCompiled = false;
    state.replyErrorShown = false;
    state.abortedByUser = false;

    var context = collectEditorContext();
    var userNode = appendMessageSmart('user', text);
    if (context) appendAttachedNote(userNode, context);
    state.loadedCount += 1;
    if (els.input) {
      els.input.value = '';
      autoGrow();
    }

    var bubble = createAgentBubble();
    var transcript = [];
    var answered = false;
    var failed = false;

    removeTyping();
    setBusyUi(true);
    if (els.messages) els.messages.setAttribute('aria-busy', 'true');
    showTyping('Agent sedang bekerja…');

    function finishTurn() {
      removeTyping();
      if (bubble && bubble.reasoning) {
        finalizeReasoning(bubble.reasoning, elapsedSecondsSince(bubble.reasoningStartedAt));
      }
      state.abortController = null;
      state.agentTurn = null;
      state.agentCompiled = false;
      if (els.messages) els.messages.setAttribute('aria-busy', 'false');
      setBusyUi(false);
      setSendState();
      if (els.input && state.inputEnabled && state.panelOpen) {
        try { els.input.focus(); } catch (e) {}
      }
    }

    function failTurn(message) {
      failed = true;
      state.replyErrorShown = true;
      removeTyping();
      agentSetText(bubble, message);
      if (isNearBottom()) scrollToBottom();
    }

    function renderAnswer(data) {
      var reply = data && data.text != null ? String(data.text) : '';
      removeTyping();
      agentSetText(bubble, reply || 'Agent tidak memberikan jawaban.');
      state.loadedCount += 1;
      if (bubble) {
        state.lastAssistantNode = bubble.node;
        if (reply && bubble.node) processAssistantCode(bubble.node, reply);
        if (isNearBottom()) scrollToBottom();
      }
      answered = true;
    }

    function loop(step) {
      if (turn.aborted || step >= AGENT_MAX_STEPS) return Promise.resolve();
      var payload = { message: text, turnId: turn.id, step: step, transcript: transcript.slice() };
      if (state.sessionId) payload.sessionId = state.sessionId;
      if (context) payload.context = context;
      var controller = window.AbortController ? new window.AbortController() : null;
      state.abortController = controller;
      var liveText = '';
      var liveRaf = null;

      function cancelLive() {
        if (liveRaf !== null) {
          window.cancelAnimationFrame(liveRaf);
          liveRaf = null;
        }
      }

      function flushLive() {
        liveRaf = null;
        if (!bubble || turn.aborted) return;
        var nearBottom = isNearBottom();
        agentSetText(bubble, liveText);
        if (nearBottom) scrollToBottom();
      }

      function queueLive() {
        if (liveRaf !== null) return;
        liveRaf = window.requestAnimationFrame(flushLive);
      }

      return agentRequest(payload, {
        signal: controller ? controller.signal : undefined,
        onMeta: function (data) {
          if (data && data.sessionId) state.sessionId = String(data.sessionId);
        },
        onReasoning: function (chunk) {
          var piece = String(chunk == null ? '' : chunk);
          if (!piece || !bubble) return;
          if (!bubble.reasoning) {
            bubble.reasoning = createReasoningPanel(bubble.body, bubble.steps);
            if (!bubble.reasoning) return;
            bubble.reasoningStartedAt = Date.now();
          }
          appendReasoningText(bubble.reasoning, piece);
          if (isNearBottom()) scrollToBottom();
        },
        onDelta: function (chunk) {
          var piece = String(chunk == null ? '' : chunk);
          if (!piece) return;
          liveText += piece;
          queueLive();
        }
      }).then(function (result) {
        if (state.abortController === controller) state.abortController = null;
        cancelLive();
        if (!result) return;
        if (result.unauthorized) {
          failed = true;
          return;
        }
        if (turn.aborted) return;
        if (result.networkError) {
          failTurn('Koneksi ke server gagal. Coba lagi.');
          return;
        }
        var data = result.data || null;
        if (!result.ok || !data || data.success === false) {
          var message = data ? String(data.error || data.message || '') : '';
          if (!message && result.status === 502) {
            message = 'Server AI tidak merespons dengan benar (502). Coba lagi sebentar.';
          }
          if (!message) message = 'Permintaan gagal (' + result.status + ').';
          setStatusIndicator('offline', message);
          failTurn(message);
          return;
        }
        if (data.sessionId) state.sessionId = String(data.sessionId);
        if (data.type === 'tool' && data.call) {
          // Teks mentah langkah tool tidak ditampilkan; langkah berikutnya
          // memulai teks live dari kosong.
          if (liveText && bubble) agentSetText(bubble, '');
          liveText = '';
          var callName = data.call.name == null ? '' : String(data.call.name);
          var stepHandle = appendAgentStep(bubble ? bubble.steps : null, callName);
          return runAgentTool(callName, data.call.args, bubble).then(function (toolResult) {
            var safe = toolResult && typeof toolResult === 'object'
              ? toolResult
              : { ok: false, content: 'Alat gagal dijalankan.' };
            var ok = safe.ok === true;
            var content = String(safe.content == null ? '' : safe.content);
            finishAgentStep(stepHandle, ok, content);
            transcript.push({ role: 'tool', name: callName, content: content, ok: ok });
            return loop(step + 1);
          });
        }
        if (data.type === 'text') {
          renderAnswer(data);
          return;
        }
        failTurn('Respons agent tidak dikenali.');
      });
    }

    loop(0).catch(function (error) {
      if (error && error.unauthorized) return;
      if (turn.aborted) return;
      failTurn('Koneksi ke server gagal. Coba lagi.');
    }).then(function () {
      if (!answered && !failed && !turn.aborted) {
        removeTyping();
        agentSetText(bubble, 'Batas langkah agent tercapai.');
        if (isNearBottom()) scrollToBottom();
      }
      finishTurn();
    });
  }

  function autoGrow() {
    var input = els.input;
    if (!input) return;
    input.style.height = 'auto';
    var maxHeight = 104;
    input.style.height = Math.min(input.scrollHeight, maxHeight) + 'px';
    input.style.overflowY = input.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }

  function setInputEnabled(enabled) {
    state.inputEnabled = !!enabled;
    if (els.input) els.input.disabled = !enabled;
    if (els.hint) els.hint.textContent = hintText();
    setSendState();
  }

  function setStatusIndicator(stateName, detail) {
    var dot = els.statusDot;
    if (!dot) return;
    var label;
    if (stateName === 'online') {
      label = 'Asisten AI aktif dan siap';
    } else if (stateName === 'warning') {
      label = 'Asisten AI belum siap (' + (detail || 'nonaktif atau konfigurasi belum lengkap') + ')';
    } else if (stateName === 'offline') {
      label = 'Asisten AI tidak terjangkau' + (detail ? ': ' + detail : '');
    } else {
      stateName = 'checking';
      label = 'Memeriksa status asisten AI...';
    }
    dot.className = 'ai-chat-status is-' + stateName;
    dot.title = label;
    dot.setAttribute('aria-label', 'Status asisten AI: ' + label);
  }

  function applyStatusFromState() {
    if (state.enabled && state.ready) {
      setStatusIndicator('online');
    } else if (!state.enabled) {
      setStatusIndicator('warning', 'Asisten AI dinonaktifkan admin');
    } else {
      setStatusIndicator('warning', 'Konfigurasi AI belum lengkap');
    }
  }

  function checkStatus() {
    var token = getToken();
    if (!token) {
      showAuthModal();
      return;
    }
    var firstCheck = !state.statusChecked;
    if (firstCheck) setStatusIndicator('checking');
    state.statusChecked = true;
    fetch('/api/ai/status', { headers: { Authorization: 'Bearer ' + token } }).then(function (response) {
      if (response.status === 401) {
        state.statusChecked = false;
        showAuthModal();
        closePanel();
        return null;
      }
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok) {
          throw new Error((data && (data.error || data.message)) || 'Gagal memuat status AI.');
        }
        return data;
      });
    }).then(function (data) {
      if (!data) return;
      var previousEnabled = state.enabled;
      var previousReady = state.ready;
      state.enabled = data.enabled !== false;
      state.ready = data.ready !== false;
      var changed = previousEnabled !== state.enabled || previousReady !== state.ready;
      if (data.limits) {
        if (data.limits.maxChars) {
          limits.maxChars = data.limits.maxChars;
          if (els.input) els.input.setAttribute('maxlength', String(limits.maxChars));
        }
        if (data.limits.contextMessages) limits.contextMessages = data.limits.contextMessages;
        if (data.limits.pageSize) limits.pageSize = data.limits.pageSize;
      }
      // Lingkup dari server: 'coding' mengunci mode agent sehingga semua
      // permintaan lewat protokol alat yang tervalidasi, bukan chat bebas.
      var features = data.features || {};
      var scopeKnown = data.scope === 'coding' || data.scope === 'general';
      state.scope = data.scope === 'general' ? 'general' : 'coding';
      state.agentRequired =
        features.agentRequired === true || (scopeKnown && state.scope === 'coding');
      // Mode agent butuh editor teks (alat read_editor/propose_patch membaca
      // dan menulis DOM editor teks). Di mode blok, chat tetap berjalan
      // dengan prompt berlingkup coding.
      if (state.agentRequired && isTextMode() && !state.agentMode) {
        state.agentMode = true;
      }
      updateAgentButton();
      applyStatusFromState();
      if (!state.enabled) {
        setInputEnabled(false);
        if (firstCheck || changed) showSystem('Asisten AI belum diaktifkan oleh admin.');
      } else if (!state.ready) {
        setInputEnabled(false);
        if (firstCheck || changed) showSystem('Konfigurasi AI belum lengkap.');
      } else {
        setInputEnabled(true);
      }
    }).catch(function () {
      setStatusIndicator('offline');
      if (firstCheck) showSystem('Koneksi ke server gagal. Coba lagi.');
    });
  }

  function startStatusPolling() {
    stopStatusPolling();
    state.statusPollTimer = window.setInterval(checkStatus, 60000);
  }

  function stopStatusPolling() {
    if (state.statusPollTimer !== null) {
      window.clearInterval(state.statusPollTimer);
      state.statusPollTimer = null;
    }
  }

  function apiRequest(path, options) {
    options = options || {};
    var headers = options.headers || {};
    var token = getToken();
    if (token) headers.Authorization = 'Bearer ' + token;
    if (options.body) headers['Content-Type'] = 'application/json';
    return fetch(path, {
      method: options.method || 'GET',
      headers: headers,
      body: options.body ? JSON.stringify(options.body) : undefined
    }).then(function (response) {
      if (response.status === 401) {
        showAuthModal();
        closePanel();
        var unauthorized = new Error('unauthorized');
        unauthorized.unauthorized = true;
        throw unauthorized;
      }
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok) {
          var error = new Error((data && (data.error || data.message)) || 'Permintaan gagal (' + response.status + ').');
          error.status = response.status;
          throw error;
        }
        return data;
      });
    });
  }

  function relativeDate(value) {
    if (!value) return '';
    var date = new Date(value);
    if (isNaN(date.getTime())) return '';
    var diff = Math.max(0, Date.now() - date.getTime()) / 1000;
    if (diff < 60) return 'Baru saja';
    if (diff < 3600) return Math.floor(diff / 60) + ' menit lalu';
    if (diff < 86400) return Math.floor(diff / 3600) + ' jam lalu';
    if (diff < 604800) return Math.floor(diff / 86400) + ' hari lalu';
    try {
      return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
    } catch (e) {
      return date.toISOString().slice(0, 10);
    }
  }

  function setHistoryOpen(open) {
    state.historyOpen = !!open;
    if (open && state.memoryOpen) setMemoryOpen(false);
    if (els.historyDrawer) els.historyDrawer.classList.toggle('hidden', !open);
    if (els.historyBtn) els.historyBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) loadHistoryList();
  }

  function setMemoryOpen(open) {
    state.memoryOpen = !!open;
    if (open && state.historyOpen) setHistoryOpen(false);
    if (els.memoryDrawer) els.memoryDrawer.classList.toggle('hidden', !open);
    if (els.memoryBtn) els.memoryBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) loadMemory();
  }

  function loadMemory() {
    if (!els.memoryList) return;
    els.memoryList.innerHTML = '<div class="ai-chat-history-empty">Memuat memori...</div>';
    apiRequest('/api/ai/memory').then(function (data) {
      renderMemory(data && data.memory);
    }).catch(function (error) {
      if (error && error.unauthorized) return;
      els.memoryList.innerHTML = '<div class="ai-chat-history-empty">Gagal memuat memori.</div>';
    });
  }

  function updateMemoryToggleBtn(enabled) {
    state.memoryEnabled = enabled !== false;
    if (!els.memoryToggleBtn) return;
    els.memoryToggleBtn.textContent = state.memoryEnabled ? 'Aktif' : 'Mati';
    els.memoryToggleBtn.setAttribute('aria-pressed', state.memoryEnabled ? 'true' : 'false');
    els.memoryToggleBtn.classList.toggle('is-off', !state.memoryEnabled);
  }

  function renderMemory(memory) {
    var mem = memory || { enabled: true, facts: [], activities: [] };
    updateMemoryToggleBtn(mem.enabled);
    if (!els.memoryList) return;
    els.memoryList.innerHTML = '';

    var facts = Array.isArray(mem.facts) ? mem.facts : [];
    var activities = Array.isArray(mem.activities) ? mem.activities : [];

    if (!facts.length && !activities.length) {
      els.memoryList.innerHTML =
        '<div class="ai-chat-history-empty">Belum ada memori tersimpan. AI akan otomatis mencatat aktivitas &amp; preferensi Anda setelah percakapan berjalan.</div>';
      return;
    }

    if (facts.length) {
      var factTitle = document.createElement('div');
      factTitle.className = 'ai-chat-memory-section-title';
      factTitle.textContent = 'Profil & Preferensi (' + facts.length + ')';
      els.memoryList.appendChild(factTitle);

      facts.forEach(function (item) {
        els.memoryList.appendChild(buildMemoryRow('facts', item.id, item.text, ''));
      });
    }

    if (activities.length) {
      var actTitle = document.createElement('div');
      actTitle.className = 'ai-chat-memory-section-title';
      actTitle.textContent = 'Aktivitas Terakhir (' + activities.length + ')';
      els.memoryList.appendChild(actTitle);

      activities.forEach(function (item) {
        var meta = formatHistoryDate(item.at) + (item.board ? ' • ' + item.board : '');
        els.memoryList.appendChild(buildMemoryRow('activities', item.id, item.summary, meta));
      });
    }
  }

  function buildMemoryRow(kind, id, text, meta) {
    var row = document.createElement('div');
    row.className = 'ai-chat-history-item ai-chat-memory-item';

    var info = document.createElement('div');
    info.className = 'ai-chat-memory-item-info';

    var title = document.createElement('div');
    title.className = 'ai-chat-memory-item-text';
    title.textContent = text;
    info.appendChild(title);

    if (meta) {
      var sub = document.createElement('div');
      sub.className = 'ai-chat-history-meta';
      sub.textContent = meta;
      info.appendChild(sub);
    }

    var del = document.createElement('button');
    del.type = 'button';
    del.className = 'ai-chat-history-del';
    del.title = 'Hapus item memori';
    del.setAttribute('aria-label', 'Hapus item memori');
    del.textContent = '×';
    del.addEventListener('click', function () {
      deleteMemoryItem(kind, id);
    });

    row.appendChild(info);
    row.appendChild(del);
    return row;
  }

  function toggleMemoryEnabled() {
    var next = !state.memoryEnabled;
    apiRequest('/api/ai/memory/toggle', {
      method: 'POST',
      body: JSON.stringify({ enabled: next })
    }).then(function (data) {
      renderMemory(data && data.memory);
    }).catch(function () {});
  }

  function addMemoryFact() {
    if (!els.memoryFactInput) return;
    var text = String(els.memoryFactInput.value || '').trim();
    if (!text) return;
    apiRequest('/api/ai/memory/facts', {
      method: 'POST',
      body: JSON.stringify({ text: text })
    }).then(function (data) {
      els.memoryFactInput.value = '';
      renderMemory(data && data.memory);
    }).catch(function () {});
  }

  function deleteMemoryItem(kind, id) {
    apiRequest('/api/ai/memory/' + kind + '/' + encodeURIComponent(id), {
      method: 'DELETE'
    }).then(function (data) {
      renderMemory(data && data.memory);
    }).catch(function () {});
  }

  function clearAllMemory() {
    if (!window.confirm('Hapus semua memori AI Anda?')) return;
    apiRequest('/api/ai/memory', { method: 'DELETE' }).then(function (data) {
      renderMemory(data && data.memory);
    }).catch(function () {});
  }

  function loadHistoryList() {
    if (!els.historyList) return;
    els.historyList.innerHTML = '<div class="ai-chat-history-empty">Memuat riwayat...</div>';
    apiRequest('/api/ai/history').then(function (data) {
      renderHistoryList((data && data.sessions) || []);
    }).catch(function (error) {
      if (error && error.unauthorized) return;
      els.historyList.innerHTML = '<div class="ai-chat-history-empty">Gagal memuat riwayat.</div>';
    });
  }

  function renderHistoryList(sessions) {
    if (!els.historyList) return;
    els.historyList.innerHTML = '';
    if (!sessions.length) {
      els.historyList.innerHTML = '<div class="ai-chat-history-empty">Belum ada riwayat.</div>';
      return;
    }
    sessions.slice(0, 30).forEach(function (session) {
      var item = document.createElement('div');
      item.className = 'ai-chat-history-item';
      item.setAttribute('role', 'button');
      item.setAttribute('tabindex', '0');
      item.setAttribute('data-session-id', session.id);

      var meta = document.createElement('div');
      meta.className = 'ai-chat-history-meta';
      var title = document.createElement('div');
      title.className = 'ai-chat-history-title';
      title.textContent = session.title || 'Percakapan';
      var sub = document.createElement('div');
      sub.className = 'ai-chat-history-sub';
      sub.textContent = relativeDate(session.updatedAt || session.createdAt) + ' · ' + (session.messageCount || 0) + ' pesan';
      meta.appendChild(title);
      meta.appendChild(sub);

      var remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'ai-chat-history-del';
      remove.title = 'Hapus percakapan';
      remove.setAttribute('aria-label', 'Hapus percakapan');
      remove.innerHTML = '<svg class="svg-icon" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>';
      remove.addEventListener('click', function (event) {
        event.stopPropagation();
        deleteSession(session.id, item);
      });

      item.appendChild(meta);
      item.appendChild(remove);
      item.addEventListener('click', function () { loadSession(session.id); });
      item.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          loadSession(session.id);
        }
      });
      els.historyList.appendChild(item);
    });
  }

  function loadSession(id) {
    if (!id) return;
    apiRequest('/api/ai/history/' + encodeURIComponent(id) + '?limit=' + limits.pageSize + '&offset=0').then(function (data) {
      var session = data && data.session;
      if (!session) return;
      abortStream();
      state.sessionId = session.id || id;
      state.loadedCount = (session.messages || []).length;
      state.hasMore = !!session.hasMore;
      els.messages.innerHTML = '';
      (session.messages || []).forEach(function (message) {
        appendMessage(message.role === 'user' ? 'user' : 'assistant', message.content || '');
      });
      updateLoadMoreButton();
      setHistoryOpen(false);
      scrollToBottom();
      if (els.input && state.inputEnabled) {
        try { els.input.focus(); } catch (e) {}
      }
    }).catch(function (error) {
      if (error && error.unauthorized) return;
      showSystem('Gagal memuat percakapan. Coba lagi.');
    });
  }

  function updateLoadMoreButton() {
    if (!els.messages) return;
    var existing = els.messages.querySelector('.ai-chat-load-more');
    if (!state.hasMore) {
      if (existing) existing.parentNode.removeChild(existing);
      return;
    }
    if (existing) return;
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'ai-chat-load-more';
    button.textContent = 'Muat pesan lama';
    button.addEventListener('click', loadOlder);
    els.messages.insertBefore(button, els.messages.firstChild);
  }

  function loadOlder() {
    if (!state.sessionId || !state.hasMore || state.loadingOlder) return;
    state.loadingOlder = true;
    var button = els.messages ? els.messages.querySelector('.ai-chat-load-more') : null;
    if (button) {
      button.disabled = true;
      button.textContent = 'Memuat...';
    }
    var previousHeight = els.messages ? els.messages.scrollHeight : 0;
    var previousTop = els.messages ? els.messages.scrollTop : 0;
    apiRequest('/api/ai/history/' + encodeURIComponent(state.sessionId) + '?limit=' + limits.pageSize + '&offset=' + state.loadedCount).then(function (data) {
      var session = data && data.session;
      if (!session) return;
      state.loadedCount += (session.messages || []).length;
      state.hasMore = !!session.hasMore;
      if (button && button.parentNode) button.parentNode.removeChild(button);
      var fragment = document.createDocumentFragment();
      (session.messages || []).forEach(function (message) {
        fragment.appendChild(buildMessageNode(message.role === 'user' ? 'user' : 'assistant', message.content || ''));
      });
      els.messages.insertBefore(fragment, els.messages.firstChild);
      updateLoadMoreButton();
      els.messages.scrollTop = previousTop + (els.messages.scrollHeight - previousHeight);
    }).catch(function (error) {
      if (error && error.unauthorized) return;
      if (button) {
        button.disabled = false;
        button.textContent = 'Muat pesan lama';
      }
      showSystem('Gagal memuat pesan lama. Coba lagi.');
    }).then(function () {
      state.loadingOlder = false;
    });
  }

  function deleteSession(id, item) {
    if (!id) return;
    if (!window.confirm('Hapus percakapan ini? Tindakan ini tidak bisa dibatalkan.')) return;
    apiRequest('/api/ai/history/' + encodeURIComponent(id), { method: 'DELETE' }).then(function () {
      if (item && item.parentNode) item.parentNode.removeChild(item);
      if (state.sessionId === id) {
        state.sessionId = null;
        resetPagination();
        showWelcome();
      }
      if (els.historyList && !els.historyList.querySelector('.ai-chat-history-item')) {
        els.historyList.innerHTML = '<div class="ai-chat-history-empty">Belum ada riwayat.</div>';
      }
    }).catch(function (error) {
      if (error && error.unauthorized) return;
      showError('Gagal menghapus percakapan. Coba lagi.');
    });
  }

  function deleteAllHistory() {
    if (!window.confirm('Hapus SEMUA riwayat percakapan? Tindakan ini tidak bisa dibatalkan.')) return;
    apiRequest('/api/ai/history', { method: 'DELETE' }).then(function () {
      newConversation();
    }).catch(function (error) {
      if (error && error.unauthorized) return;
      showError('Gagal menghapus riwayat. Coba lagi.');
    });
  }

  function newConversation() {
    abortStream();
    state.sessionId = null;
    updateAttachButton();
    resetPagination();
    setHistoryOpen(false);
    showWelcome();
    if (els.input) {
      els.input.value = '';
      autoGrow();
      if (state.inputEnabled) {
        try { els.input.focus(); } catch (e) {}
      }
    }
  }

  function syncBackdrop() {
    if (!els.backdrop) return;
    if (state.panelOpen && isMobileLayout()) els.backdrop.classList.remove('hidden');
    else els.backdrop.classList.add('hidden');
  }

  // Daftarkan panel chat ke panel_manager agar tombol Back Android/browser
  // menutup panel ini (tiap panel terbuka menambah satu entri history).
  function registerWithPanelManager() {
    if (state.panelRegistered) return;
    if (window.ArduiBlokPanelManager && typeof window.ArduiBlokPanelManager.register === 'function' && els.panel) {
      window.ArduiBlokPanelManager.register({
        id: 'aiChatPanel',
        el: els.panel,
        kind: 'sheet',
        trigger: '#aiChatBubble',
        closeSel: '#btnAiChatClose',
        closeFn: function () { closePanel(); },
        getSurface: function (panelEl) { return panelEl; },
        isOpen: function (panelEl) {
          return !!panelEl && !panelEl.classList.contains('hidden') && panelEl.classList.contains('ai-chat-open');
        }
      });
      state.panelRegistered = true;
    }
  }

  function openPanel() {
    if (!els.panel || state.panelOpen) return;
    syncChatAnchor();
    state.panelOpen = true;
    els.panel.classList.remove('hidden');
    els.panel.classList.remove('ai-chat-closing');
    void els.panel.offsetWidth;
    els.panel.classList.add('ai-chat-open');
    // Posisi desktop tersimpan diterapkan setelah panel terlihat agar
    // pengukuran getBoundingClientRect valid.
    applyPanelLayout();
    if (els.bubble) els.bubble.setAttribute('aria-expanded', 'true');
    syncBackdrop();
    checkStatus();
    startStatusPolling();
    window.setTimeout(function () {
      if (state.panelOpen && els.input && !els.input.disabled) {
        try { els.input.focus(); } catch (e) {}
      }
    }, 60);
  }

  function closePanel() {
    if (!els.panel || !state.panelOpen) return;
    state.panelOpen = false;
    els.panel.classList.remove('ai-chat-open');
    els.panel.classList.add('ai-chat-closing');
    if (els.bubble) els.bubble.setAttribute('aria-expanded', 'false');
    if (els.backdrop) els.backdrop.classList.add('hidden');
    setHistoryOpen(false);
    stopStatusPolling();
    abortStream();
    window.setTimeout(function () {
      if (!state.panelOpen && els.panel) {
        els.panel.classList.add('hidden');
        els.panel.classList.remove('ai-chat-closing');
      }
    }, 180);
    if (els.bubble && !els.bubble.classList.contains('hidden')) {
      try { els.bubble.focus(); } catch (e) {}
    }
  }

  function onKeyDown(event) {
    if (event.key !== 'Escape' && event.key !== 'Esc' && event.keyCode !== 27) return;
    if (event.repeat || !state.panelOpen) return;
    if (document.querySelector('.modal-overlay:not(.hidden)')) return;
    event.preventDefault();
    event.stopPropagation();
    if (state.historyOpen) {
      setHistoryOpen(false);
      if (els.historyBtn) {
        try { els.historyBtn.focus(); } catch (e) {}
      }
      return;
    }
    closePanel();
  }

  function shouldSuppressBubble() {
    if (document.fullscreenElement) return true;
    var canvasWrap = document.getElementById('simCanvasWrap');
    if (canvasWrap && canvasWrap.classList.contains('sim-pseudo-fs')) return true;
    var overlays = document.querySelectorAll('.modal-overlay:not(.hidden)');
    for (var i = 0; i < overlays.length; i++) {
      if (overlays[i].getClientRects && overlays[i].getClientRects().length) return true;
    }
    return false;
  }

  function updateSuppression() {
    if (!els.bubble) return;
    var suppressed = shouldSuppressBubble() ||
      !!document.querySelector('.workspace-floating-toolbar.mobile-menu-open');
    els.bubble.classList.toggle('ai-chat-suppressed', suppressed);
  }

  function scheduleSuppressionCheck() {
    if (state.suppressTimer !== null) return;
    state.suppressTimer = window.setTimeout(function () {
      state.suppressTimer = null;
      updateSuppression();
    }, 200);
  }

  function setupObserver() {
    if (window.MutationObserver && document.body) {
      var observer = new MutationObserver(scheduleSuppressionCheck);
      observer.observe(document.body, {
        attributes: true,
        attributeFilter: ['class', 'hidden'],
        subtree: true
      });
    }
    if (window.MutationObserver && els.toolbar) {
      var toolbarObserver = new MutationObserver(scheduleChatAnchor);
      toolbarObserver.observe(els.toolbar, { attributes: true, attributeFilter: ['class'] });
    }
    document.addEventListener('fullscreenchange', updateSuppression);
    document.addEventListener('webkitfullscreenchange', updateSuppression);
  }

  function updateAuthVisibility() {
    var loggedIn = hasAuthToken();
    if (!loggedIn) state.statusChecked = false;
    if (els.bubble) els.bubble.classList.toggle('hidden', !loggedIn);
    if (!loggedIn && state.panelOpen) closePanel();
    return loggedIn;
  }

  function syncChatAnchor() {
    if (!els.bubble) return;
    var anchorTop = 64;
    var anchorRight = 18;
    var rect = els.toolbar && els.toolbar.getBoundingClientRect ? els.toolbar.getBoundingClientRect() : null;
    if (rect && rect.width > 0) {
      anchorTop = rect.bottom + 10;
      anchorRight = Math.max(10, window.innerWidth - rect.right);
    }
    var bubbleHeight = els.bubble.offsetHeight || 54;
    var maxTop = window.innerHeight - bubbleHeight - 10;
    anchorTop = Math.min(Math.max(8, anchorTop), Math.max(8, maxTop));
    var root = document.documentElement;
    root.style.setProperty('--ai-chat-anchor-top', anchorTop + 'px');
    root.style.setProperty('--ai-chat-anchor-right', anchorRight + 'px');
    if (els.panel) {
      var bubbleRect = els.bubble.getBoundingClientRect();
      var bubbleBottom = bubbleRect.height ? bubbleRect.bottom : anchorTop + bubbleHeight;
      root.style.setProperty('--ai-chat-panel-top', (bubbleBottom + 10) + 'px');
    }
  }

  function scheduleChatAnchor() {
    if (state.anchorRaf !== null) return;
    state.anchorRaf = window.requestAnimationFrame(function () {
      state.anchorRaf = null;
      syncChatAnchor();
    });
  }

  // ── Posisi panel (desktop saja) ────────────────────────────────────────
  // Panel dapat digeser lewat header. Posisi disimpan di localStorage dan
  // hanya dipakai pada layout desktop (>= 641px). Di mobile panel tetap
  // full-screen (CSS inset: 0), jadi inline posisi selalu dibersihkan.
  var PANEL_POS_KEY = 'arduiblok_ai_chat_panel_pos';
  var PANEL_MARGIN = 8;
  var PANEL_MIN_HEIGHT = 240;
  var DRAG_IGNORE_SELECTOR = 'button, a, input, textarea, select, [role="button"]';

  function readPanelPos() {
    try {
      var raw = window.localStorage.getItem(PANEL_POS_KEY);
      if (!raw) return null;
      var pos = JSON.parse(raw);
      if (!pos || typeof pos.left !== 'number' || typeof pos.top !== 'number') return null;
      if (!isFinite(pos.left) || !isFinite(pos.top)) return null;
      return { left: pos.left, top: pos.top };
    } catch (e) {
      return null;
    }
  }

  function savePanelPos(left, top) {
    try {
      window.localStorage.setItem(
        PANEL_POS_KEY,
        JSON.stringify({ left: Math.round(left), top: Math.round(top) })
      );
    } catch (e) {
      // localStorage diblokir/penuh: posisi hanya berlaku untuk sesi ini.
    }
  }

  function clampPanelPos(left, top) {
    var rect = els.panel.getBoundingClientRect();
    var width = rect.width || 380;
    var height = Math.max(rect.height || 0, PANEL_MIN_HEIGHT);
    var maxLeft = Math.max(PANEL_MARGIN, window.innerWidth - width - PANEL_MARGIN);
    var maxTop = Math.max(PANEL_MARGIN, window.innerHeight - height - PANEL_MARGIN);
    return {
      left: Math.min(Math.max(PANEL_MARGIN, left), maxLeft),
      top: Math.min(Math.max(PANEL_MARGIN, top), maxTop)
    };
  }

  // Hapus semua inline posisi/tinggi agar panel kembali mengikuti CSS
  // (anchor desktop atau full-screen mobile).
  function clearPanelInlinePos() {
    if (!els.panel) return;
    els.panel.classList.remove('is-positioned', 'is-dragging');
    els.panel.style.left = '';
    els.panel.style.top = '';
    els.panel.style.right = '';
    els.panel.style.bottom = '';
    els.panel.style.height = '';
    state.panelDrag = null;
  }

  // Tempatkan panel pada koordinat tertentu dengan tinggi yang tetap muat.
  function placePanel(left, top, persist) {
    if (!els.panel) return;
    var pos = clampPanelPos(left, top);
    var available = window.innerHeight - pos.top - PANEL_MARGIN * 2;
    els.panel.classList.add('is-positioned');
    els.panel.style.right = 'auto';
    els.panel.style.bottom = 'auto';
    els.panel.style.left = pos.left + 'px';
    els.panel.style.top = pos.top + 'px';
    els.panel.style.height =
      Math.max(PANEL_MIN_HEIGHT, Math.min(560, available)) + 'px';
    if (persist) savePanelPos(pos.left, pos.top);
  }

  // Terapkan posisi tersimpan saat panel dibuka atau viewport berubah.
  function applyPanelLayout() {
    if (!els.panel) return;
    if (isMobileLayout()) {
      // Mobile full-screen: buang posisi desktop, biarkan CSS/tinggi viewport.
      if (els.header) els.header.removeAttribute('title');
      els.panel.classList.remove('is-positioned', 'is-dragging');
      els.panel.style.left = '';
      els.panel.style.top = '';
      els.panel.style.right = '';
      els.panel.style.bottom = '';
      state.panelDrag = null;
      return;
    }
    if (els.header) els.header.title = 'Geser panel; klik dua kali untuk mengembalikan posisi';
    if (!state.panelOpen) return;
    var saved = readPanelPos();
    if (saved) placePanel(saved.left, saved.top, false);
    else clearPanelInlinePos();
  }

  function startPanelDrag(event) {
    if (!state.panelOpen || !els.panel || isMobileLayout() || state.panelDrag) return;
    if (event.isPrimary === false) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    var target = event.target;
    if (target && target.closest && target.closest(DRAG_IGNORE_SELECTOR)) return;
    var rect = els.panel.getBoundingClientRect();
    state.panelDrag = {
      id: event.pointerId,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      moved: false
    };
    els.panel.classList.add('is-positioned', 'is-dragging');
    els.panel.style.right = 'auto';
    els.panel.style.bottom = 'auto';
    els.panel.style.left = rect.left + 'px';
    els.panel.style.top = rect.top + 'px';
    els.panel.style.height = rect.height + 'px';
    if (els.header && els.header.setPointerCapture) {
      try {
        els.header.setPointerCapture(event.pointerId);
      } catch (e) {
        // pointer capture tidak wajib; listener tetap menerima event di header.
      }
    }
    event.preventDefault();
  }

  function movePanelDrag(event) {
    var drag = state.panelDrag;
    if (!drag || !els.panel || drag.id !== event.pointerId) return;
    drag.moved = true;
    var pos = clampPanelPos(
      event.clientX - drag.offsetX,
      event.clientY - drag.offsetY
    );
    els.panel.style.left = pos.left + 'px';
    els.panel.style.top = pos.top + 'px';
  }

  function endPanelDrag(event) {
    var drag = state.panelDrag;
    if (!drag) return;
    if (event && event.pointerId !== undefined && drag.id !== event.pointerId) return;
    state.panelDrag = null;
    if (els.panel) els.panel.classList.remove('is-dragging');
    if (els.header && els.header.releasePointerCapture) {
      try {
        els.header.releasePointerCapture(drag.id);
      } catch (e) {
        // capture sudah dilepas otomatis.
      }
    }
    if (drag.moved && els.panel) {
      var rect = els.panel.getBoundingClientRect();
      savePanelPos(rect.left, rect.top);
    }
  }

  function resetPanelPosition(event) {
    if (event) {
      var target = event.target;
      if (target && target.closest && target.closest(DRAG_IGNORE_SELECTOR)) return;
      event.preventDefault();
    }
    if (!els.panel) return;
    clearPanelInlinePos();
    try {
      window.localStorage.removeItem(PANEL_POS_KEY);
    } catch (e) {
      // abaikan
    }
    syncChatAnchor();
  }

  function setupViewport() {
    var viewport = window.visualViewport;
    function apply() {
      var height = viewport ? viewport.height : window.innerHeight;
      document.documentElement.style.setProperty('--ai-chat-vvh', height + 'px');
      if (!els.panel) return;
      var mobile = isMobileLayout();
      // Panel desktop yang sudah digeser memakai tinggi inline sendiri
      // (dihitung placePanel); jangan dihapus oleh resize visual viewport.
      var positionedDesktop = !mobile && els.panel.classList.contains('is-positioned');
      if (state.panelOpen && mobile) els.panel.style.height = height + 'px';
      else if (!positionedDesktop) els.panel.style.height = '';
    }
    if (viewport) {
      viewport.addEventListener('resize', apply);
      viewport.addEventListener('scroll', apply);
      viewport.addEventListener('resize', scheduleChatAnchor);
    }
    window.addEventListener('resize', function () {
      syncBackdrop();
      apply();
      applyPanelLayout();
      scheduleChatAnchor();
    });
    window.addEventListener('orientationchange', function () {
      apply();
      applyPanelLayout();
      scheduleChatAnchor();
    });
    apply();
  }

  function refreshState() {
    updateAuthVisibility();
    updateSuppression();
  }

  function cacheEls() {
    els.bubble = document.getElementById('aiChatBubble');
    els.bubbleDot = document.getElementById('aiChatBubbleDot');
    els.panel = document.getElementById('aiChatPanel');
    els.header = els.panel ? els.panel.querySelector('.ai-chat-header') : null;
    els.toolbar = document.getElementById('workspaceFloatingToolbar');
    els.title = document.getElementById('aiChatTitle');
    els.statusDot = document.getElementById('aiChatStatusDot');
    els.newBtn = document.getElementById('btnAiChatNew');
    els.memoryBtn = document.getElementById('btnAiChatMemory');
    els.historyBtn = document.getElementById('btnAiChatHistory');
    els.closeBtn = document.getElementById('btnAiChatClose');
    els.historyDrawer = document.getElementById('aiChatHistoryDrawer');
    els.historyList = document.getElementById('aiChatHistoryList');
    els.historyCloseBtn = document.getElementById('btnAiChatHistoryClose');
    els.deleteAllBtn = document.getElementById('btnAiChatDeleteAll');
    els.memoryDrawer = document.getElementById('aiChatMemoryDrawer');
    els.memoryList = document.getElementById('aiChatMemoryList');
    els.memoryCloseBtn = document.getElementById('btnAiChatMemoryClose');
    els.memoryToggleBtn = document.getElementById('btnAiChatMemoryToggle');
    els.memoryFactInput = document.getElementById('aiChatMemoryFactInput');
    els.memoryAddBtn = document.getElementById('btnAiChatMemoryAdd');
    els.memoryClearBtn = document.getElementById('btnAiChatMemoryClear');
    els.messages = document.getElementById('aiChatMessages');
    els.form = document.getElementById('aiChatForm');
    els.input = document.getElementById('aiChatInput');
    els.sendBtn = document.getElementById('aiChatSendBtn');
    els.hint = document.getElementById('aiChatHint');
    els.autoApplyBtn = document.getElementById('btnAiChatAutoApply');
    els.autoApplyLabel = document.getElementById('aiChatAutoApplyLabel');
    els.attachCodeBtn = document.getElementById('btnAiChatAttachCode');
    els.attachLabel = document.getElementById('aiChatAttachLabel');
    els.attachHint = document.getElementById('aiChatAttachHint');
    els.agentBtn = document.getElementById('btnAiChatAgent');
    els.optionsWrap = document.getElementById('aiChatOptionsWrap');
    els.optionsTrigger = document.getElementById('btnAiChatOptions');
    els.optionsMenu = document.getElementById('aiChatOptionsMenu');
    els.optionsCount = document.getElementById('aiChatOptionsCount');
    els.agentLabel = document.getElementById('aiChatAgentLabel');
    els.backdrop = document.getElementById('aiChatBackdrop');
  }

  function bindEvents() {
    els.bubble.addEventListener('click', function () {
      if (state.panelOpen) closePanel();
      else openPanel();
    });
    if (els.closeBtn) els.closeBtn.addEventListener('click', closePanel);
    if (els.backdrop) els.backdrop.addEventListener('click', function () {
      if (state.panelOpen) closePanel();
    });
    if (els.newBtn) els.newBtn.addEventListener('click', newConversation);
    if (els.historyBtn) els.historyBtn.addEventListener('click', function () {
      setHistoryOpen(!state.historyOpen);
    });
    if (els.historyCloseBtn) els.historyCloseBtn.addEventListener('click', function () {
      setHistoryOpen(false);
    });
    if (els.deleteAllBtn) els.deleteAllBtn.addEventListener('click', deleteAllHistory);
    if (els.memoryBtn) els.memoryBtn.addEventListener('click', function () {
      setMemoryOpen(!state.memoryOpen);
    });
    if (els.memoryCloseBtn) els.memoryCloseBtn.addEventListener('click', function () {
      setMemoryOpen(false);
    });
    if (els.memoryToggleBtn) els.memoryToggleBtn.addEventListener('click', toggleMemoryEnabled);
    if (els.memoryAddBtn) els.memoryAddBtn.addEventListener('click', addMemoryFact);
    if (els.memoryFactInput) els.memoryFactInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        addMemoryFact();
      }
    });
    if (els.memoryClearBtn) els.memoryClearBtn.addEventListener('click', clearAllMemory);
    if (els.optionsTrigger && els.optionsMenu) {
      els.optionsTrigger.addEventListener('click', function (e) {
        e.stopPropagation();
        setOptionsOpen(els.optionsMenu.classList.contains('hidden'));
      });
      document.addEventListener('click', function (e) {
        if (els.optionsWrap && !els.optionsWrap.contains(e.target)) {
          setOptionsOpen(false);
        }
      });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') setOptionsOpen(false);
      });
    }
    if (els.autoApplyBtn) els.autoApplyBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      state.autoApplyCode = !state.autoApplyCode;
      updateAutoApplyButton();
    });
    if (els.attachCodeBtn) els.attachCodeBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      state.includeEditorCode = !state.includeEditorCode;
      updateAttachButton();
    });
    if (els.agentBtn) els.agentBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (state.agentRequired && state.agentMode) {
        showSystem('Lingkup coding aktif: mode Agent selalu menyala dan hanya melayani topik Arduino/pemrograman.');
        return;
      }
      if (state.agentRequired && !isTextMode()) {
        showSystem('Lingkup coding aktif: beralih ke mode teks untuk memakai mode Agent.');
        return;
      }
      if (!state.agentMode && !isTextMode()) {
        showSystem('Mode agent memerlukan mode teks.');
        return;
      }
      state.agentMode = !state.agentMode;
      updateAgentButton();
    });
    // Geser panel asisten (desktop saja): header menjadi pegangan.
    // Klik dua kali pada header mengembalikan panel ke posisi anchor.
    if (els.header) {
      els.header.addEventListener('pointerdown', startPanelDrag);
      els.header.addEventListener('pointermove', movePanelDrag);
      els.header.addEventListener('pointerup', endPanelDrag);
      els.header.addEventListener('pointercancel', endPanelDrag);
      els.header.addEventListener('lostpointercapture', endPanelDrag);
      els.header.addEventListener('dblclick', resetPanelPosition);
    }
    if (els.form) els.form.addEventListener('submit', function (event) {
      event.preventDefault();
      sendMessage();
    });
    if (els.input) {
      els.input.addEventListener('input', autoGrow);
      els.input.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
          event.preventDefault();
          sendMessage();
        }
      });
    }
    if (els.messages) {
      els.messages.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('.ai-code-copy-btn') : null;
        if (!btn) return;
        var block = btn.closest('.ai-code-block');
        var codeEl = block ? block.querySelector('pre code') : null;
        if (!codeEl) return;
        copyText(codeEl.textContent || '').then(function (ok) {
          btn.textContent = ok ? '✓ Tersalin' : 'Gagal menyalin';
          window.setTimeout(function () { btn.textContent = '📋 Salin'; }, 1500);
        });
      });
    }
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('focus', refreshState);
    window.addEventListener('storage', refreshState);
    window.setInterval(refreshState, 10000);
  }

  function init() {
    if (state.initialised) return;
    cacheEls();
    if (!els.bubble || !els.panel || !els.messages) return;
    state.initialised = true;
    bindEvents();
    registerWithPanelManager();
    updateAttachButton();
    updateAutoApplyButton();
    updateAgentButton();
    setupObserver();
    setupViewport();
    syncChatAnchor();
    applyPanelLayout();
    updateAuthVisibility();
    updateSuppression();
    showWelcome();
  }

  window.ArduiBlokAIChat = { init: init };

  if (document.getElementById('aiChatBubble')) {
    init();
  } else if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window, document);
