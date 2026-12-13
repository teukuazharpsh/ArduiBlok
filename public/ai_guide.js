/**
 * ArduiBlok — One-time AI assistant guide card (public/ai_guide.js)
 * Menampilkan kartu pengenalan Asisten AI sekali saja per akun setelah login,
 * lalu menandainya lewat POST /api/ai/guide-seen.
 */
(function (window) {
  'use strict';

  var CHECK_INTERVAL_MS = 3000;
  var STATUS_REFRESH_MS = 60000;
  var SHOW_DELAY_MS = 1500;
  var DONE_KEY_PREFIX = 'arduiblok_ai_guide_done_v1_';

  var intervalId = null;
  var showTimer = null;
  var cardEl = null;
  var sessionDone = false;
  var lastStatus = null;
  var lastFetchAt = 0;
  var lastToken = null;
  var fetchInFlight = false;

  function authApi() {
    return window.ArduiBlokAuth || null;
  }

  function getToken() {
    var auth = authApi();
    var token = auth && typeof auth.getToken === 'function' ? auth.getToken() : null;
    if (token) return token;
    // Selagi /api/auth/me berjalan, pakai token tersimpan agar status AI bisa dimuat.
    try {
      return window.localStorage.getItem('arduiblok_token') || null;
    } catch (e) {
      return null;
    }
  }

  function hasAuthToken() {
    var auth = authApi();
    if (auth && typeof auth.isLoggedIn === 'function' && auth.isLoggedIn()) return true;
    // Token di localStorage sudah cukup untuk mengevaluasi panduan segera,
    // selagi /api/auth/me masih memvalidasi sesi di latar belakang;
    // server tetap menegakkan autentikasi pada setiap permintaan.
    try {
      return !!window.localStorage.getItem('arduiblok_token');
    } catch (e) {
      return false;
    }
  }

  function currentUserId() {
    var auth = authApi();
    var user = auth && typeof auth.getUser === 'function' ? auth.getUser() : null;
    if (!user || user.id === undefined || user.id === null) return null;
    return String(user.id);
  }

  function isDoneOnDevice() {
    var userId = currentUserId();
    if (!userId) return false;
    try {
      return window.localStorage.getItem(DONE_KEY_PREFIX + userId) === '1';
    } catch (e) {
      return false;
    }
  }

  function markDoneOnDevice() {
    var userId = currentUserId();
    if (!userId) return;
    try {
      window.localStorage.setItem(DONE_KEY_PREFIX + userId, '1');
    } catch (e) { }
  }

  function isVisible(el) {
    if (!el) return false;
    var style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    return true;
  }

  function isBlockingOverlayOpen() {
    var tourOverlay = document.getElementById('arduiblokTourOverlay');
    if (tourOverlay && tourOverlay.style.display !== 'none' && isVisible(tourOverlay)) return true;

    var alertModal = document.getElementById('arduiblokAlertModal');
    if (alertModal && !alertModal.classList.contains('hidden') && isVisible(alertModal)) return true;

    // Jangan tampilkan di atas panel chat AI yang sedang terbuka.
    var chatPanel = document.getElementById('aiChatPanel');
    if (chatPanel && !chatPanel.classList.contains('hidden') && isVisible(chatPanel)) return true;

    var modals = document.querySelectorAll('.modal-overlay:not(.hidden)');
    for (var i = 0; i < modals.length; i++) {
      if (isVisible(modals[i])) return true;
    }
    return false;
  }

  function guideIsDue(status) {
    return !!(status && status.success && status.enabled && status.ready && status.guideSeen === false);
  }

  function stopChecking() {
    if (intervalId) {
      clearInterval(intervalId);
      intervalId = null;
    }
    if (showTimer) {
      clearTimeout(showTimer);
      showTimer = null;
    }
  }

  function dismiss(openChat) {
    if (sessionDone) return;
    sessionDone = true;
    stopChecking();
    document.removeEventListener('keydown', onKeydown);

    if (cardEl && cardEl.parentNode) cardEl.parentNode.removeChild(cardEl);
    cardEl = null;

    var token = getToken();
    if (token) {
      try {
        window.fetch('/api/ai/guide-seen', {
          method: 'POST',
          headers: {
            'Authorization': 'Bearer ' + token,
            'Content-Type': 'application/json'
          },
          body: '{}'
        }).catch(function () { });
      } catch (e) { }
    }

    markDoneOnDevice();

    if (openChat) {
      var bubble = document.getElementById('aiChatBubble');
      if (bubble) bubble.click();
    }
  }

  function onKeydown(event) {
    if (event.key === 'Escape' || event.key === 'Esc') {
      dismiss(false);
    }
  }

  function buildCard() {
    var card = document.createElement('div');
    card.className = 'ai-guide-card';
    card.id = 'aiGuideCard';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'false');
    card.setAttribute('aria-labelledby', 'aiGuideTitle');

    var header = document.createElement('div');
    header.className = 'ai-guide-header';

    var badge = document.createElement('span');
    badge.className = 'ai-guide-badge';
    badge.textContent = 'BARU';

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ai-guide-close';
    closeBtn.id = 'btnAiGuideClose';
    closeBtn.setAttribute('aria-label', 'Tutup panduan');
    closeBtn.textContent = '\u00d7';
    closeBtn.addEventListener('click', function () { dismiss(false); });

    header.appendChild(badge);
    header.appendChild(closeBtn);

    var title = document.createElement('h3');
    title.id = 'aiGuideTitle';
    title.textContent = '🤖 Asisten AI ArduiBlok sudah hadir';

    var desc = document.createElement('p');
    desc.textContent = 'Klik bubble robot di kanan atas untuk bertanya seputar Arduino, kode, error compile, library, atau rangkaian.';

    var list = document.createElement('ul');
    list.className = 'ai-guide-list';
    [
      '💬 Tanya bebas soal Arduino & elektronika',
      '🕘 Riwayat tersimpan di akunmu, bisa dibuka lagi',
      '📱 Tersedia di web dan aplikasi Android'
    ].forEach(function (text) {
      var li = document.createElement('li');
      li.textContent = text;
      list.appendChild(li);
    });

    var footer = document.createElement('div');
    footer.className = 'ai-guide-footer';

    var laterBtn = document.createElement('button');
    laterBtn.type = 'button';
    laterBtn.id = 'btnAiGuideLater';
    laterBtn.className = 'btn btn-secondary';
    laterBtn.textContent = 'Nanti saja';
    laterBtn.addEventListener('click', function () { dismiss(false); });

    var tryBtn = document.createElement('button');
    tryBtn.type = 'button';
    tryBtn.id = 'btnAiGuideTry';
    tryBtn.className = 'btn btn-compile';
    tryBtn.textContent = 'Coba sekarang';
    tryBtn.addEventListener('click', function () { dismiss(true); });

    footer.appendChild(laterBtn);
    footer.appendChild(tryBtn);

    card.appendChild(header);
    card.appendChild(title);
    card.appendChild(desc);
    card.appendChild(list);
    card.appendChild(footer);

    document.body.appendChild(card);
    cardEl = card;
  }

  function showCard() {
    if (sessionDone || cardEl) return;
    if (!hasAuthToken() || isBlockingOverlayOpen()) return;
    if (!lastStatus || !guideIsDue(lastStatus)) return;

    buildCard();
    document.addEventListener('keydown', onKeydown);
    stopChecking();
  }

  function evaluate() {
    if (sessionDone || showTimer || cardEl) return;
    if (!hasAuthToken() || isDoneOnDevice()) return;
    if (!lastStatus || !guideIsDue(lastStatus)) return;
    if (isBlockingOverlayOpen()) return;

    showTimer = setTimeout(function () {
      showTimer = null;
      showCard();
    }, SHOW_DELAY_MS);
  }

  function refreshStatus(token) {
    if (token !== lastToken) {
      lastToken = token;
      lastStatus = null;
      lastFetchAt = 0;
    }

    var now = Date.now();
    if (lastStatus && now - lastFetchAt < STATUS_REFRESH_MS) return;
    if (fetchInFlight || (lastFetchAt && now - lastFetchAt < STATUS_REFRESH_MS)) return;

    fetchInFlight = true;
    lastFetchAt = now;
    window.fetch('/api/ai/status', { headers: { Authorization: 'Bearer ' + token } })
      .then(function (response) {
        return response.ok ? response.json() : null;
      })
      .then(function (data) {
        fetchInFlight = false;
        if (!data) return;
        lastStatus = data;
        if (data.guideSeen === true) {
          stopChecking();
          return;
        }
        evaluate();
      })
      .catch(function () {
        fetchInFlight = false;
      });
  }

  function tick() {
    if (sessionDone) return;
    if (!hasAuthToken()) return;
    if (isDoneOnDevice()) {
      stopChecking();
      return;
    }

    refreshStatus(getToken());

    if (lastStatus) {
      if (lastStatus.guideSeen === true) {
        stopChecking();
        return;
      }
      if (guideIsDue(lastStatus)) evaluate();
    }
  }

  function start() {
    if (intervalId) return;
    tick();
    intervalId = setInterval(tick, CHECK_INTERVAL_MS);
  }

  if (document.body) {
    start();
  } else if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})(window);
