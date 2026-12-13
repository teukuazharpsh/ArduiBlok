/**
 * ArduiBlok — Panel Manager (public/panel_manager.js)
 *
 * Satu pengelola terpusat untuk semua panel/modal/drawer:
 *  - Esc (desktop) menutup panel paling atas.
 *  - Tombol Back (Android / browser) menutup panel paling atas karena setiap
 *    panel yang terbuka menambah satu entri history (pushState).
 *  - Animasi tutup: drawer "tersedot" ke tombol pemicunya (FLIP), modal
 *    mengecil + memudar. Menghormati prefers-reduced-motion.
 *
 * Panel yang sudah ada tidak perlu diubah cara buka/tutupnya: manager
 * memantau perubahan class pada elemen panel dan memicu tombol close yang
 * sudah ada, sehingga efek samping (pause simulasi, clear interval, dll.)
 * tetap berjalan.
 */
(function (window, document) {
  'use strict';

  if (window.__arduiblokPanelManagerLoaded) return;
  window.__arduiblokPanelManagerLoaded = true;

  var registry = Object.create(null);
  var stack = [];
  var closing = Object.create(null);
  var reconciling = false;
  var historyOk = true;
  var suppressUntil = 0;
  var reduceMotion = false;
  var mobileMq = null;

  try {
    reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    mobileMq = window.matchMedia ? window.matchMedia('(max-width: 1024px)') : null;
  } catch (e) { }

  function byId(id) {
    return document.getElementById(id);
  }

  function isMobileViewport() {
    return !mobileMq || mobileMq.matches;
  }

  function simulatorVisible() {
    var modal = byId('simulatorModal');
    return !!(modal && !modal.classList.contains('hidden'));
  }

  function defaultIsOpen(panelEl) {
    return !panelEl.classList.contains('hidden');
  }

  function defaultSurface(panelEl) {
    var surface = panelEl.querySelector(
      '.modal-container, .sim-modal-content, .rd-modal-content, ' +
      '.sim-help-modal-content, .serial-modal-container, ' +
      '.device-modal-container, .admin-modal-container'
    );
    return surface || panelEl.firstElementChild || panelEl;
  }

  function isOpenNow(entry) {
    try {
      return !!entry.isOpen(entry.el);
    } catch (e) {
      return false;
    }
  }

  function isFullscreenActive() {
    if (document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement) {
      return true;
    }
    var wrap = byId('simCanvasWrap');
    return !!(wrap && wrap.classList && wrap.classList.contains('sim-pseudo-fs'));
  }

  function alertVisible() {
    var alertEl = byId('arduiblokAlertModal');
    return !!(alertEl && !alertEl.classList.contains('hidden'));
  }

  // ── Pemberitahuan animasi (dipakai simulator untuk menghentikan render) ──

  var animDepth = 0;
  var pendingPops = 0;

  function notifyAnim(active) {
    if (active) {
      animDepth++;
    } else if (animDepth > 0) {
      animDepth--;
    }

    var root = document.documentElement;
    if (root) {
      if (animDepth > 0) root.classList.add('pm-animating');
      else root.classList.remove('pm-animating');
    }

    try {
      var evt;
      if (typeof window.CustomEvent === 'function') {
        evt = new window.CustomEvent('arduiblok:panel-animating', { detail: { active: !!active } });
      } else {
        evt = document.createEvent('CustomEvent');
        evt.initCustomEvent('arduiblok:panel-animating', false, false, { active: !!active });
      }
      window.dispatchEvent(evt);
    } catch (e) { }
  }

  // ── Registrasi & pemantauan panel ────────────────────────────────────────

  function register(cfg) {
    if (!cfg || !cfg.id) return null;
    var panelEl = typeof cfg.el === 'string' ? byId(cfg.el) : cfg.el;
    if (!panelEl) return null;
    if (registry[cfg.id]) return registry[cfg.id];

    var entry = {
      id: cfg.id,
      el: panelEl,
      kind: cfg.kind || 'modal',
      isOpen: cfg.isOpen || defaultIsOpen,
      closeSel: cfg.closeSel || '.modal-close-btn',
      closeFn: cfg.closeFn || null,
      trigger: cfg.trigger || null,
      getSurface: cfg.getSurface || defaultSurface
    };

    registry[entry.id] = entry;

    if (window.MutationObserver) {
      try {
        var observer = new MutationObserver(function () { reconcile(); });
        observer.observe(panelEl, {
          attributes: true,
          attributeFilter: ['class', 'style', 'hidden', 'aria-hidden']
        });
        entry.observer = observer;
      } catch (e) { }
    }

    return entry;
  }

  // ── Sinkronisasi stack dengan kondisi panel di DOM ───────────────────────

  function pushEntry(id) {
    stack.push(id);
    if (!historyOk || !window.history || typeof window.history.pushState !== 'function') return;
    try {
      window.history.pushState({ pm: id, pmDepth: stack.length }, '', window.location.href);
    } catch (e) {
      historyOk = false;
    }
  }

  function popHistory(count) {
    if (!historyOk || !window.history || typeof window.history.go !== 'function') return;
    if (!count || count < 1) return;
    if (!window.history.state || !window.history.state.pm) return;
    suppressUntil = Date.now() + 1200;
    try {
      window.history.go(-Math.min(count, 20));
    } catch (e) { }
  }

  function queuePendingPop(count) {
    if (count > 0) pendingPops += count;
  }

  function flushPendingPop() {
    if (pendingPops <= 0) return;
    var count = pendingPops;
    pendingPops = 0;
    popHistory(count);
  }

  function reconcile() {
    if (reconciling) return;
    reconciling = true;

    try {
      // 1. Buang panel teratas yang sudah tertutup (mis. ditutup lewat kode
      //    atau tombol X), lalu selaraskan entri history-nya.
      var removedTop = 0;
      var i = stack.length - 1;
      while (i >= 0) {
        var topEntry = registry[stack[i]];
        if (topEntry && isOpenNow(topEntry)) break;
        stack.splice(i, 1);
        removedTop++;
        i--;
      }
      if (removedTop > 0) popHistory(removedTop);

      // 2. Catat panel yang baru terbuka. Panel yang sedang dianimasikan
      //    tutup tidak boleh dicatat ulang.
      for (var id in registry) {
        if (!Object.prototype.hasOwnProperty.call(registry, id)) continue;
        var entry = registry[id];
        if (closing[id]) continue;
        if (isOpenNow(entry) && stack.indexOf(id) === -1) {
          pushEntry(id);
        }
      }
    } finally {
      reconciling = false;
    }
  }

  // ── Penentuan panel teratas ──────────────────────────────────────────────

  function topOpenId() {
    var best = null;
    var bestZ = -1;
    for (var id in registry) {
      if (!Object.prototype.hasOwnProperty.call(registry, id)) continue;
      var entry = registry[id];
      if (!isOpenNow(entry)) continue;
      var z = 0;
      try {
        z = parseInt(window.getComputedStyle(entry.el).zIndex, 10);
        if (isNaN(z)) z = 0;
      } catch (e) { }
      if (z >= bestZ) {
        bestZ = z;
        best = id;
      }
    }
    return best;
  }

  function hasOpen() {
    if (topOpenId()) return true;
    for (var i = stack.length - 1; i >= 0; i--) {
      var entry = registry[stack[i]];
      if (entry && isOpenNow(entry)) return true;
    }
    return false;
  }

  // ── Animasi tutup ────────────────────────────────────────────────────────

  function animateOut(entry, done) {
    var surface = entry.getSurface(entry.el);
    if (!surface || typeof surface.getBoundingClientRect !== 'function') {
      done();
      return;
    }

    var first = surface.getBoundingClientRect();
    if (!first.width || !first.height) {
      done();
      return;
    }

    var target = null;
    if (entry.trigger) {
      var triggerEl = document.querySelector(entry.trigger);
      if (triggerEl && typeof triggerEl.getBoundingClientRect === 'function') {
        var tr = triggerEl.getBoundingClientRect();
        if (tr.width > 0 && tr.height > 0) target = tr;
      }
    }

    var transform;
    if (entry.kind === 'drawer') {
      if (target) {
        var sx = Math.max(0.04, Math.min(1, target.width / first.width));
        var sy = Math.max(0.04, Math.min(1, target.height / first.height));
        var dx = (target.left + target.width / 2) - (first.left + first.width / 2);
        var dy = (target.top + target.height / 2) - (first.top + first.height / 2);
        transform = 'translate3d(' + dx + 'px,' + dy + 'px,0) scale(' + sx + ',' + sy + ')';
      } else {
        transform = 'scale3d(0.06,0.06,1)';
      }
    } else {
      transform = 'scale3d(0.94,0.94,1)';
    }

    var duration = 220;
    var easing = 'cubic-bezier(0.22, 1, 0.36, 1)';

    var marked = false;
    function markClosing() {
      if (marked) return;
      marked = true;
      entry.el.classList.add('pm-closing');
      if (entry.el !== surface) entry.el.classList.add('pm-closing');
      surface.classList.add('pm-animating-surface');
      notifyAnim(true);
    }

    function clearClosing() {
      entry.el.classList.remove('pm-closing');
      if (entry.el !== surface) entry.el.classList.remove('pm-closing');
      surface.classList.remove('pm-animating-surface');
      notifyAnim(false);
    }

    // Siapkan layer compositor & matikan efek berat SEBELUM animasi dibuat.
    // Chromium memilih jalur compositor saat animasi dimulai; jika blur/shadow
    // masih aktif pada saat itu, animasi bisa jatuh ke main thread (tersendat).
    markClosing();

    // Jalur utama: Web Animations API. Transform + opacity dianimasikan di
    // compositor, tanpa memicu layout/paint di main thread setiap frame.
    if (typeof surface.animate === 'function') {
      var anim = null;
      try {
        anim = surface.animate(
          [
            { transform: 'translate3d(0,0,0) scale(1)', opacity: 1 },
            { transform: transform, opacity: 0 }
          ],
          { duration: duration, easing: easing, fill: 'forwards' }
        );
      } catch (e) {
        anim = null;
      }

      if (anim) {
        var animDone = false;
        var finish = function () {
          if (animDone) return;
          animDone = true;
          try {
            anim.onfinish = null;
            anim.oncancel = null;
            anim.cancel();
          } catch (e) { }
          try {
            done();
          } finally {
            clearClosing();
          }
        };
        anim.onfinish = finish;
        anim.oncancel = finish;
        // Jaring pengaman bila event animasi tidak pernah datang.
        window.setTimeout(finish, duration + 150);
        return;
      }
    }

    // Fallback: transisi CSS (browser lama tanpa WAAPI).
    var prev = {
      transition: surface.style.transition,
      transform: surface.style.transform,
      transformOrigin: surface.style.transformOrigin,
      opacity: surface.style.opacity,
      willChange: surface.style.willChange
    };
    var finished = false;

    function restore() {
      if (finished) return;
      finished = true;
      surface.style.transition = prev.transition;
      surface.style.transform = prev.transform;
      surface.style.transformOrigin = prev.transformOrigin;
      surface.style.opacity = prev.opacity;
      surface.style.willChange = prev.willChange;
      try {
        done();
      } finally {
        clearClosing();
      }
    }

    window.setTimeout(restore, duration + 150);

    try {
      surface.style.transformOrigin = 'center center';
      surface.style.willChange = 'transform, opacity';
      surface.style.transition = 'transform ' + duration + 'ms ' + easing + ', opacity ' + duration + 'ms ease';
      void surface.offsetWidth;
      surface.style.transform = transform;
      surface.style.opacity = '0';

      surface.addEventListener('transitionend', function onEnd(ev) {
        if (ev.target !== surface) return;
        if (ev.propertyName && ev.propertyName !== 'transform') return;
        surface.removeEventListener('transitionend', onEnd);
        restore();
      });
    } catch (e) {
      restore();
    }
  }

  // ── Eksekusi tutup ───────────────────────────────────────────────────────

  function runClose(entry) {
    try {
      if (entry.closeFn) {
        entry.closeFn(entry.el);
      } else {
        var btn = entry.el.querySelector(entry.closeSel);
        if (btn && typeof btn.click === 'function') {
          btn.click();
        } else {
          entry.el.classList.add('hidden');
        }
      }
    } catch (e) {
      try { entry.el.classList.add('hidden'); } catch (e2) { }
    }
  }

  function focusTrigger(entry) {
    if (!entry.trigger) return;
    var triggerEl = document.querySelector(entry.trigger);
    if (!triggerEl || typeof triggerEl.focus !== 'function') return;
    try {
      triggerEl.focus({ preventScroll: true });
    } catch (e) {
      try { triggerEl.focus(); } catch (e2) { }
    }
  }

  function closeEntry(entry, afterClose) {
    if (closing[entry.id]) return;
    closing[entry.id] = true;

    function finish() {
      delete closing[entry.id];
      focusTrigger(entry);
      if (typeof afterClose === 'function') {
        try { afterClose(); } catch (e) { }
      }
    }

    if (reduceMotion) {
      runClose(entry);
      finish();
      return;
    }

    if (entry.kind === 'sheet') {
      // Bottom sheet memakai transisi CSS sendiri (slide down). Hentikan
      // render loop simulator selama transisi agar tidak berebut frame.
      notifyAnim(true);
      entry.el.classList.add('pm-closing');
      runClose(entry);
      window.setTimeout(function () {
        entry.el.classList.remove('pm-closing');
        try {
          finish();
        } finally {
          notifyAnim(false);
        }
      }, 240);
      return;
    }

    animateOut(entry, function () {
      runClose(entry);
      finish();
    });
  }

  function closeTop(opts) {
    opts = opts || {};

    var id = null;
    var stalePops = 0;

    // Prioritas: panel teratas yang tercatat di stack.
    while (stack.length) {
      var candidate = stack[stack.length - 1];
      var candidateEntry = registry[candidate];
      if (candidateEntry && isOpenNow(candidateEntry)) {
        id = candidate;
        break;
      }
      stack.pop();
      stalePops++;
    }

    // Fallback: panel terbuka yang tidak sempat tercatat (mis. terbuka
    // sebelum manager siap).
    if (!id) id = topOpenId();
    if (!id) return false;

    var idx = stack.indexOf(id);
    var wasInStack = idx !== -1;
    if (wasInStack) stack.splice(idx, 1);

    var entry = registry[id];
    if (!entry) return false;
    // Panel ini sudah dalam proses ditutup; jangan antre pop history kedua.
    if (closing[id]) return false;

    var owedPops = 0;
    if (!opts.fromPop && wasInStack && window.history && window.history.state && window.history.state.pm) {
      owedPops = 1 + stalePops;
      queuePendingPop(owedPops);
    }

    // Animasi dimulai lebih dulu; history baru diselaraskan setelah panel
    // benar-benar tertutup agar traversal history tidak memotong animasi.
    closeEntry(entry, owedPops > 0 ? flushPendingPop : null);
    return true;
  }

  // ── Esc ──────────────────────────────────────────────────────────────────

  function onKeyDown(e) {
    if (e.key !== 'Escape' && e.key !== 'Esc' && e.keyCode !== 27) return;
    if (e.repeat) return;
    if (e.defaultPrevented) return;
    if (alertVisible()) return;
    if (isFullscreenActive()) return;
    if (!hasOpen()) return;

    e.preventDefault();
    closeTop();
  }

  document.addEventListener('keydown', onKeyDown, false);

  function topOpenIdStack() {
    for (var i = stack.length - 1; i >= 0; i--) {
      var entry = registry[stack[i]];
      if (entry && isOpenNow(entry)) return stack[i];
    }
    return null;
  }

  function restoreTopHistory() {
    var id = topOpenIdStack();
    if (!id) return;
    if (!historyOk || !window.history || typeof window.history.pushState !== 'function') return;
    if (window.history.state && window.history.state.pm === id) return;
    try {
      window.history.pushState({ pm: id, pmDepth: stack.length }, '', window.location.href);
    } catch (e) { }
  }

  // ── Tombol Back (Android / browser) ──────────────────────────────────────

  window.addEventListener('popstate', function () {
    if (Date.now() < suppressUntil) {
      suppressUntil = 0;
      return;
    }

    // Panel sedang dianimasikan tutup: Back ini mengonsumsi entri history
    // milik panel tersebut. Jangan ikut menutup panel di bawahnya.
    if (pendingPops > 0) {
      pendingPops--;
      return;
    }

    // 1. Dialog alert yang sedang tampil ditutup lebih dulu.
    if (alertVisible()) {
      var okBtn = byId('btnCloseAbAlertOk') || byId('btnCloseAbAlertX');
      if (okBtn && typeof okBtn.click === 'function') okBtn.click();
      restoreTopHistory();
      return;
    }

    // 2. Fullscreen CSS (pseudo-fullscreen) keluar lebih dulu, panel tetap.
    var wrap = byId('simCanvasWrap');
    if (wrap && wrap.classList && wrap.classList.contains('sim-pseudo-fs')) {
      var fsBtn = byId('btnSimFullscreen');
      if (fsBtn && typeof fsBtn.click === 'function') fsBtn.click();
      restoreTopHistory();
      return;
    }

    // 3. Bila entri teratas ternyata sudah tertutup (mis. ditutup lewat
    //    kode sebelum observer sempat jalan), entri history yang baru saja
    //    dikonsumsi ini milik panel tersebut. Jangan ikut menutup panel
    //    berikutnya.
    if (stack.length) {
      var stackTop = registry[stack[stack.length - 1]];
      if (stackTop && !isOpenNow(stackTop)) {
        stack.pop();
        return;
      }
    }

    // 4. Tutup panel paling atas.
    closeTop({ fromPop: true });
  });

  // ── Daftar panel ─────────────────────────────────────────────────────────

  var PANEL_DEFS = [
    { id: 'boardModal', el: 'boardModal', closeSel: '#btnCloseBoardModal', trigger: '#btnOpenBoardModal', kind: 'modal' },
    { id: 'examplesModal', el: 'examplesModal', closeSel: '#btnCloseExamplesModal', kind: 'modal' },
    { id: 'cloudProjectsModal', el: 'cloudProjectsModal', closeSel: '#btnCloseCloudProjects', kind: 'modal' },
    { id: 'adminServerModal', el: 'modalAdminServer', closeSel: '#btnCloseAdminModal', trigger: '#btnOpenAdminPanel', kind: 'modal' },
    { id: 'modeSwitchConfirmModal', el: 'modeSwitchConfirmModal', closeSel: '#btnCloseSwitchModal', kind: 'modal' },
    { id: 'unsupportedBlockSwitchModal', el: 'unsupportedBlockSwitchModal', closeSel: '#btnCloseUnsupportedModal', kind: 'modal' },
    { id: 'libraryModal', el: 'libraryModal', closeSel: '#btnCloseLibraryModal', kind: 'modal' },
    { id: 'deviceConnectionModal', el: 'deviceConnectionModal', closeSel: '#btnCloseDeviceModal', trigger: '#btnOpenPortModal', kind: 'modal' },
    { id: 'serialMonitorModal', el: 'serialMonitorModal', closeSel: '#btnCloseSerialModal', trigger: '#btnOpenSerialMonitor', kind: 'modal' },
    { id: 'serialPlotterModal', el: 'serialPlotterModal', closeSel: '#btnCloseSerialPlotterModal', trigger: '#btnOpenSerialPlotter', kind: 'modal' },
    { id: 'androidOtgModal', el: 'androidOtgModal', closeSel: '#btnCloseAndroidOtgModal', kind: 'modal' },
    { id: 'userProfileModal', el: 'userProfileModal', closeSel: '#btnCloseProfileModal', kind: 'modal' },
    { id: 'attendanceScanModal', el: 'attendanceScanModal', closeSel: '#btnCloseAttendanceScan', kind: 'modal' },
    { id: 'adminAttendanceQrModal', el: 'adminAttendanceQrModal', closeSel: '#btnCloseAdminAttQr', trigger: '#btnOpenAdminAttendanceQr', kind: 'modal' },
    { id: 'simulatorModal', el: 'simulatorModal', closeSel: '#btnCloseSimulatorModal', trigger: '#btnOpenSimulator', kind: 'modal' },
    { id: 'simHelpModal', el: 'simHelpModal', closeSel: '#btnCloseSimHelpModal', trigger: '#btnSimHelp', kind: 'modal' },
    { id: 'robotDesignerModal', el: 'robotDesignerModal', closeSel: '#btnCloseRobotDesignerModal', trigger: '#btnSimOpenRobotDesigner', kind: 'modal' },

    {
      id: 'simConfigDrawer',
      el: 'simCfgPanel',
      kind: 'drawer',
      trigger: '#btnSimToggleConfig',
      closeSel: '#btnSimCloseConfig',
      getSurface: function (panelEl) { return panelEl; },
      isOpen: function (panelEl) {
        if (!isMobileViewport() || !simulatorVisible()) return false;
        return panelEl.classList.contains('sim-cfg-open') &&
          !panelEl.classList.contains('sim-cfg-collapsed');
      }
    },
    {
      id: 'simToolsSheet',
      el: 'simToolbarSheet',
      kind: 'sheet',
      trigger: '#btnSimMobileTools',
      closeSel: '[data-sim-sheet-close="tools"]',
      isOpen: function (panelEl) {
        return simulatorVisible() && panelEl.classList.contains('sim-sheet-open');
      }
    },
    {
      id: 'simLayoutSheet',
      el: 'simPoseSheet',
      kind: 'sheet',
      trigger: '#btnSimMobileLayout',
      closeSel: '[data-sim-sheet-close="layout"]',
      isOpen: function (panelEl) {
        return simulatorVisible() && panelEl.classList.contains('sim-sheet-open');
      }
    }
  ];

  function boot() {
    for (var i = 0; i < PANEL_DEFS.length; i++) {
      register(PANEL_DEFS[i]);
    }
    reconcile();
    window.setTimeout(reconcile, 300);
    window.setTimeout(reconcile, 1200);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  // ── API publik ───────────────────────────────────────────────────────────

  window.ArduiBlokPanelManager = {
    register: register,
    reconcile: reconcile,
    closeTop: closeTop,
    hasOpen: hasOpen,
    isFullscreenActive: isFullscreenActive
  };
})(window, document);
