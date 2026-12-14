/**
 * ArduiBlok — Log AI (halaman penuh, standalone)
 *
 * Membaca metadata pemakaian AI dari seluruh pengguna via
 * GET /api/admin/ai/usage?limit=N (Bearer token, superadmin).
 *
 * Catatan keamanan: semua nilai dinamis ditulis dengan textContent,
 * tidak pernah innerHTML. Tidak ada pustaka eksternal.
 */

(function () {
  'use strict';

  var TOKEN_KEY = 'arduiblok_token';
  var API_URL = '/api/admin/ai/usage';
  var REFRESH_MS = 5000;

  var LEVEL_CLASS = {
    info: 'lvl-info',
    warning: 'lvl-warning',
    error: 'lvl-error'
  };

  var els = {};
  var lastEntries = [];
  var lastStats = null;
  var lastSourcesKey = '';
  var inFlight = false;
  var timerId = null;
  var hasLoaded = false;

  /* ── Utilities ─────────────────────────────────────────── */

  function byId(id) {
    return document.getElementById(id);
  }

  function getToken() {
    try {
      return window.localStorage.getItem(TOKEN_KEY) || '';
    } catch (err) {
      return '';
    }
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function formatTime(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) {
      var raw = String(iso);
      return raw.length >= 19 ? raw.slice(11, 19) : raw;
    }
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }

  function toNumber(value, fallback) {
    var n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }

  function setText(el, value) {
    if (el) el.textContent = String(value);
  }

  function setConn(ok) {
    if (!els.logConn) return;
    els.logConn.classList.toggle('is-on', ok === true);
    els.logConn.classList.toggle('is-off', ok === false);
    els.logConn.title = ok === true ? 'Terhubung' : (ok === false ? 'Gagal terhubung' : 'Status koneksi');
  }

  /* ── Auth gate ─────────────────────────────────────────── */

  function showGate(mode) {
    stopAuto();
    if (els.logMain) els.logMain.hidden = true;
    if (els.logAuthGate) els.logAuthGate.hidden = false;
    if (els.logGateMsg) {
      els.logGateMsg.textContent = mode === 'denied'
        ? 'Akses ditolak: halaman ini hanya untuk admin.'
        : 'Anda belum masuk. Silakan login sebagai admin di ArduiBlok untuk melihat log ini.';
    }
    setConn(false);
  }

  /* ── Stats ─────────────────────────────────────────────── */

  function computeStats(entries) {
    var users = {};
    var userCount = 0;
    var errors = 0;
    var warnings = 0;
    var chats = 0;

    for (var i = 0; i < entries.length; i += 1) {
      var e = entries[i] || {};
      if (e.level === 'error') errors += 1;
      else if (e.level === 'warning') warnings += 1;
      if (e.source === 'chat') chats += 1;
      if (e.user && !Object.prototype.hasOwnProperty.call(users, e.user)) {
        users[e.user] = true;
        userCount += 1;
      }
    }

    return { total: entries.length, errors: errors, warnings: warnings, users: userCount, chats: chats };
  }

  function renderStats(entries, stats) {
    var fallback = computeStats(entries);
    var s = stats && typeof stats === 'object' ? stats : {};

    setText(els.statTotal, toNumber(s.total, fallback.total));
    setText(els.statErrors, toNumber(s.errors, fallback.errors));
    setText(els.statWarnings, toNumber(s.warnings, fallback.warnings));
    setText(els.statUsers, toNumber(s.users, fallback.users));
    setText(els.statChats, toNumber(s.chats, fallback.chats));
  }

  /* ── Source filter ─────────────────────────────────────── */

  function syncSources(entries) {
    if (!els.logSource) return;

    var seen = {};
    var list = [];
    for (var i = 0; i < entries.length; i += 1) {
      var src = entries[i] && entries[i].source ? String(entries[i].source) : '';
      if (src && !Object.prototype.hasOwnProperty.call(seen, src)) {
        seen[src] = true;
        list.push(src);
      }
    }
    list.sort();

    var key = list.join('|');
    if (key === lastSourcesKey) return;
    lastSourcesKey = key;

    var previous = els.logSource.value;

    while (els.logSource.options.length > 1) {
      els.logSource.remove(1);
    }

    for (var j = 0; j < list.length; j += 1) {
      var opt = document.createElement('option');
      opt.value = list[j];
      opt.textContent = list[j];
      els.logSource.appendChild(opt);
    }

    els.logSource.value = list.indexOf(previous) !== -1 ? previous : 'all';
  }

  /* ── Rendering ─────────────────────────────────────────── */

  function buildRow(entry) {
    var e = entry || {};
    var tr = document.createElement('tr');
    if (e.t) tr.title = String(e.t);

    var tdTime = document.createElement('td');
    tdTime.className = 'cell-time';
    tdTime.textContent = formatTime(e.t);
    tr.appendChild(tdTime);

    var tdLevel = document.createElement('td');
    var level = String(e.level || 'info').toLowerCase();
    var badge = document.createElement('span');
    badge.className = 'badge ' + (LEVEL_CLASS[level] || LEVEL_CLASS.info);
    badge.textContent = level;
    tdLevel.appendChild(badge);
    tr.appendChild(tdLevel);

    var tdSource = document.createElement('td');
    tdSource.className = 'cell-source';
    tdSource.textContent = e.source ? String(e.source) : '—';
    tr.appendChild(tdSource);

    var tdUser = document.createElement('td');
    tdUser.className = 'cell-user';
    tdUser.textContent = e.user ? String(e.user) : '—';
    tr.appendChild(tdUser);

    var tdMsg = document.createElement('td');
    tdMsg.className = 'cell-msg';
    tdMsg.textContent = e.message ? String(e.message) : '';

    var metaBits = [];
    if (e.code) metaBits.push(String(e.code));
    if (e.status) metaBits.push('status ' + String(e.status));
    if (metaBits.length) {
      var meta = document.createElement('span');
      meta.className = 'msg-meta';
      meta.textContent = ' · ' + metaBits.join(' · ');
      tdMsg.appendChild(meta);
    }
    tr.appendChild(tdMsg);

    return tr;
  }

  function renderEmptyRow() {
    var tr = document.createElement('tr');
    tr.className = 'empty-row';
    var td = document.createElement('td');
    td.colSpan = 5;
    td.textContent = 'Belum ada log.';
    tr.appendChild(td);
    return tr;
  }

  function renderRows(rows) {
    if (!els.logBody) return;

    while (els.logBody.firstChild) {
      els.logBody.removeChild(els.logBody.firstChild);
    }

    if (!rows.length) {
      els.logBody.appendChild(renderEmptyRow());
      return;
    }

    var frag = document.createDocumentFragment();
    for (var i = 0; i < rows.length; i += 1) {
      frag.appendChild(buildRow(rows[i]));
    }
    els.logBody.appendChild(frag);
  }

  function updateStatusText(shown) {
    if (!els.logStatus) return;

    var s = lastStats || {};
    var total = toNumber(s.total, lastEntries.length);
    var errors = toNumber(s.errors, computeStats(lastEntries).errors);
    var users = toNumber(s.users, computeStats(lastEntries).users);

    var text = shown + ' entri';
    if (shown !== total) text += ' (dari ' + total + ')';
    text += ' · ' + errors + ' error · ' + users + ' pengguna';

    els.logStatus.textContent = text;
  }

  function applyFilters() {
    var level = els.logLevel ? els.logLevel.value : 'all';
    var source = els.logSource ? els.logSource.value : 'all';
    var query = els.logSearch ? els.logSearch.value.trim().toLowerCase() : '';

    var rows = [];
    for (var i = 0; i < lastEntries.length; i += 1) {
      var e = lastEntries[i] || {};

      if (level !== 'all' && String(e.level || '') !== level) continue;
      if (source !== 'all' && String(e.source || '') !== source) continue;

      if (query) {
        var hay = [e.user || '', e.message || '', e.code || '', e.source || '']
          .join(' ')
          .toLowerCase();
        if (hay.indexOf(query) === -1) continue;
      }

      rows.push(e);
    }

    renderRows(rows);
    updateStatusText(rows.length);
  }

  function render(entries, stats) {
    lastEntries = Array.isArray(entries) ? entries : [];
    lastStats = stats && typeof stats === 'object' ? stats : computeStats(lastEntries);

    renderStats(lastEntries, lastStats);
    syncSources(lastEntries);
    applyFilters();
  }

  /* ── Data fetch ────────────────────────────────────────── */

  function fetchUsage() {
    if (inFlight) return;

    var token = getToken();
    if (!token) {
      showGate('login');
      return;
    }

    inFlight = true;
    if (els.btnRefresh) els.btnRefresh.disabled = true;
    if (!hasLoaded && els.logStatus) els.logStatus.textContent = 'Memuat…';

    var limit = els.logLimit && els.logLimit.value ? els.logLimit.value : '100';

    fetch(API_URL + '?limit=' + encodeURIComponent(limit), {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + token },
      cache: 'no-store'
    })
      .then(function (res) {
        if (res.status === 401 || res.status === 403) {
          showGate('denied');
          return null;
        }
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        if (!data) return;
        if (data.success !== true) throw new Error(data.error || 'Respons tidak valid');

        hasLoaded = true;
        render(data.entries, data.stats);
        setConn(true);
      })
      .catch(function (err) {
        setConn(false);
        if (!els.logStatus) return;

        var message = err && err.message ? err.message : 'kesalahan jaringan';
        var suffix = lastEntries.length ? ' · menampilkan data terakhir' : '';
        els.logStatus.textContent = 'Gagal memuat log: ' + message + suffix;
      })
      .then(function () {
        inFlight = false;
        if (els.btnRefresh) els.btnRefresh.disabled = false;
      });
  }

  /* ── Auto refresh ──────────────────────────────────────── */

  function stopAuto() {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  function startAuto() {
    stopAuto();
    if (!els.chkAuto || !els.chkAuto.checked) return;
    timerId = setInterval(function () {
      if (!els.chkAuto || !els.chkAuto.checked) {
        stopAuto();
        return;
      }
      if (document.visibilityState !== 'visible') return;
      if (inFlight) return;
      fetchUsage();
    }, REFRESH_MS);
  }

  /* ── Clear view (lokal saja) ───────────────────────────── */

  function clearView() {
    lastEntries = [];
    lastStats = { total: 0, errors: 0, warnings: 0, users: 0, chats: 0 };
    hasLoaded = true;

    renderStats([], lastStats);
    renderRows([]);
    setText(els.logStatus, 'Tampilan dibersihkan.');
  }

  /* ── Events & init ─────────────────────────────────────── */

  function bindEvents() {
    if (els.btnRefresh) {
      els.btnRefresh.addEventListener('click', function () {
        fetchUsage();
      });
    }

    if (els.btnClearView) {
      els.btnClearView.addEventListener('click', function () {
        clearView();
      });
    }

    if (els.logLimit) {
      els.logLimit.addEventListener('change', function () {
        fetchUsage();
      });
    }

    if (els.logLevel) {
      els.logLevel.addEventListener('change', applyFilters);
    }

    if (els.logSource) {
      els.logSource.addEventListener('change', applyFilters);
    }

    if (els.logSearch) {
      els.logSearch.addEventListener('input', applyFilters);
    }

    if (els.chkAuto) {
      els.chkAuto.addEventListener('change', function () {
        if (els.chkAuto.checked) {
          startAuto();
          fetchUsage();
        } else {
          stopAuto();
        }
      });
    }

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible') return;
      if (!els.chkAuto || !els.chkAuto.checked) return;
      if (inFlight) return;
      fetchUsage();
      startAuto();
    });
  }

  function init() {
    els.logMain = byId('logMain');
    els.logAuthGate = byId('logAuthGate');
    els.logGateMsg = byId('logGateMsg');
    els.logLevel = byId('logLevel');
    els.logSource = byId('logSource');
    els.logSearch = byId('logSearch');
    els.logLimit = byId('logLimit');
    els.btnClearView = byId('btnClearView');
    els.btnRefresh = byId('btnRefresh');
    els.chkAuto = byId('chkAuto');
    els.logStatus = byId('logStatus');
    els.logConn = byId('logConn');
    els.statTotal = byId('statTotal');
    els.statErrors = byId('statErrors');
    els.statWarnings = byId('statWarnings');
    els.statUsers = byId('statUsers');
    els.statChats = byId('statChats');
    els.logTable = byId('logTable');
    els.logBody = byId('logBody');

    if (!getToken()) {
      showGate('login');
      return;
    }

    bindEvents();
    fetchUsage();
    startAuto();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
