/**
 * ArduiBlok — Comprehensive Interactive Group Tour Guide (public/tour.js)
 * Membimbing pengguna baru secara bertahap per grup tujuan:
 * Header -> Mode Blok & Toolbox -> Panel Bawah -> Menu Cepat -> Mode Teks -> Simulator.
 */
(function(window) {
  'use strict';

  var TOUR_STORAGE_KEY = 'arduiblok_tour_done_v1';

  function ensureBlockMode(showToolbox, showBottomPanel) {
    var simModal = document.getElementById('simulatorModal');
    if (simModal && !simModal.classList.contains('hidden')) {
      var btnCloseSim = document.getElementById('btnCloseSimulatorModal');
      if (btnCloseSim) btnCloseSim.click();
      else simModal.classList.add('hidden');
    }
    if (typeof window.setAppMode === 'function') {
      window.setAppMode('block');
    }
    if (typeof window.setToolboxVisibility === 'function') {
      window.setToolboxVisibility(!!showToolbox);
    }
    if (showBottomPanel) {
      document.body.classList.remove('bottom-panel-hidden');
    } else {
      document.body.classList.add('bottom-panel-hidden');
    }
  }

  function ensureTextMode() {
    var simModal = document.getElementById('simulatorModal');
    if (simModal && !simModal.classList.contains('hidden')) {
      var btnCloseSim = document.getElementById('btnCloseSimulatorModal');
      if (btnCloseSim) btnCloseSim.click();
      else simModal.classList.add('hidden');
    }
    if (typeof window.setAppMode === 'function') {
      window.setAppMode('text', { convertFromBlocks: false });
    }
  }

  function ensureSimulatorOpen(scrollTargetSelector) {
    var simModal = document.getElementById('simulatorModal');
    if (simModal && simModal.classList.contains('hidden')) {
      var btnOpenSim = document.getElementById('btnOpenSimulator');
      if (btnOpenSim) btnOpenSim.click();
      else simModal.classList.remove('hidden');
    }
    if (scrollTargetSelector) {
      setTimeout(function() {
        var el = document.querySelector(scrollTargetSelector);
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }, 120);
    }
  }

  var TOUR_STEPS = [
    {
      title: '1. Hardware & Koneksi Board',
      desc: 'Pilih tipe board (Uno, Nano, ESP8266, ESP32), sambungkan board lewat kabel USB/OTG, serta pantau data melalui Serial Monitor & Serial Plotter.',
      selectors: ['#btnOpenBoardModal', '#btnOpenPortModal', '#btnOpenSerialMonitor', '#btnOpenSerialPlotter'],
      onEnter: function() { ensureBlockMode(false, false); }
    },
    {
      title: '2. Manajemen Proyek & Akun',
      desc: 'Buka atau simpan file (.tazp / .ino), kelola Proyek Cloud, ubah tema Terang/Gelap, atur Profil Saya, atau pindah Server (khusus APK Android).',
      selectors: ['#btnOpenFile', '#btnSaveFile', '#btnCloudProjects', '#btnThemeToggle', '#btnUserMenu'],
      onEnter: function() { ensureBlockMode(false, false); }
    },
    {
      title: '3. Nama File, Compile & File Baru',
      desc: 'Beri nama proyek Anda di sini, klik Compile untuk memeriksa kode & membuat firmware, atau tekan Baru untuk memulai proyek awal.',
      selectors: ['.project-name-wrapper', '.mobile-header-row4-actions', '#btnCompile'],
      onEnter: function() { ensureBlockMode(false, false); }
    },
    {
      title: '4. Mode Blok: Toolbox & Kanvas',
      desc: 'Cari dan pilih kategori blok di Toolbox (Setup & Loop, Motors, Sensor, dll), lalu tarik ke kanvas untuk menyusun logika program.',
      selectors: ['#btnToggleToolbox', '.blocklyToolboxDiv', '#blocklyDiv'],
      onEnter: function() { ensureBlockMode(true, false); }
    },
    {
      title: '5. Panel Bawah: Kode & Upload',
      desc: 'Di sini Anda dapat melihat kode C++ hasil konversi blok, memeriksa Status & Output Compile, serta mengunggah program ke Board.',
      selectors: ['.bottom-panel', '.panel-tabs'],
      onEnter: function() { ensureBlockMode(false, true); }
    },
    {
      title: '6. Menu Cepat (⚡ Menu)',
      desc: 'Ketuk ⚡ Menu untuk membuka Library Manager, Contoh Proyek, Rapikan Kode, pindah ke Mode Teks C++, Simulator Robot, atau Absen Kamera QR.',
      selectors: ['#btnFloatingMenuToggle', '#floatingMenuWrapper'],
      onEnter: function() { ensureBlockMode(false, false); }
    },
    {
      title: '7. Mode Teks C++ (IDE)',
      desc: 'Anda juga bisa menulis atau mengedit kode C++ langsung di editor ini (cubit 2 jari di HP untuk zoom in/out teks kode).',
      selectors: ['#textEditorContainer', '#btnFloatingSwitchToBlock'],
      onEnter: function() { ensureTextMode(); }
    },
    {
      title: '8. Simulator: Kontrol & Pengaturan',
      desc: 'Uji program Line Follower / Pick & Place secara virtual! Atur Mode Robot, Kecepatan, Lintasan, Unggah Track kustom, atau Desain Robot.',
      selectors: ['.sim-modal-header', '.sim-toolbar'],
      onEnter: function() { ensureSimulatorOpen('.sim-modal-header'); }
    },
    {
      title: '9. Simulator: Track, Penanda & Telemetri',
      desc: 'Tandai posisi Start, Finish, Checkpoint, Box, dan Drop Zone di kanvas (cubit 2 jari di HP untuk zoom track), lalu pantau sensor S0–S4 & PWM di bawahnya.',
      selectors: ['.sim-pose-bar', '#simCanvasWrap'],
      onEnter: function() { ensureSimulatorOpen('#simCanvasWrap'); }
    }
  ];

  var currentStep = 0;
  var isActive = false;
  var initialAppMode = 'block';
  var initialBottomHidden = true;
  var overlayEl = null;
  var spotlightEl = null;
  var cardEl = null;

  function isElVisible(el) {
    if (!el) return false;
    var style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    var rect = el.getBoundingClientRect();
    return rect.width > 2 && rect.height > 2;
  }

  function getGroupBoundingRect(selectors) {
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    var found = false;

    selectors.forEach(function(sel) {
      var nodes = document.querySelectorAll(sel);
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i];
        if (!isElVisible(el)) continue;
        var r = el.getBoundingClientRect();
        minX = Math.min(minX, r.left);
        minY = Math.min(minY, r.top);
        maxX = Math.max(maxX, r.right);
        maxY = Math.max(maxY, r.bottom);
        found = true;
      }
    });

    if (!found) return null;
    var pad = 6;
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var left = Math.max(4, minX - pad);
    var top = Math.max(4, minY - pad);
    var right = Math.min(vw - 4, maxX + pad);
    var bottom = Math.min(vh - 4, maxY + pad);
    return {
      left: left,
      top: top,
      width: Math.max(24, right - left),
      height: Math.max(24, bottom - top),
      right: right,
      bottom: bottom
    };
  }

  function ensureTourDom() {
    if (overlayEl) return;

    overlayEl = document.createElement('div');
    overlayEl.id = 'arduiblokTourOverlay';
    overlayEl.style.cssText = 'position:fixed;inset:0;z-index:250000;pointer-events:auto;';

    spotlightEl = document.createElement('div');
    spotlightEl.id = 'arduiblokTourSpotlight';
    spotlightEl.style.cssText =
      'position:fixed;border-radius:12px;border:2px solid #2dd4bf;' +
      'box-shadow:0 0 0 9999px rgba(15,23,42,0.72), 0 0 24px rgba(13,148,136,0.55);' +
      'transition:all 0.25s ease;pointer-events:none;';

    cardEl = document.createElement('div');
    cardEl.id = 'arduiblokTourCard';
    cardEl.style.cssText =
      'position:fixed;width:min(370px, 92vw);border-radius:16px;padding:16px 18px;' +
      'background:var(--bg-secondary, #ffffff);color:var(--text-primary, #0f172a);' +
      'border:1px solid var(--border-color, #cbd5e1);box-shadow:0 20px 50px rgba(0,0,0,0.42);' +
      'transition:top 0.25s ease, left 0.25s ease;box-sizing:border-box;';

    overlayEl.appendChild(spotlightEl);
    overlayEl.appendChild(cardEl);
    document.body.appendChild(overlayEl);

    window.addEventListener('resize', function() {
      if (isActive) updateOverlayPosition();
    });
  }

  function positionCard(rect) {
    if (!cardEl) return;
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var cardRect = cardEl.getBoundingClientRect();
    var cardW = cardRect.width || Math.min(370, vw * 0.92);
    var cardH = cardRect.height || 200;

    var left = Math.max(12, Math.min(vw - cardW - 12, (vw - cardW) / 2));
    var top;

    if (!rect) {
      top = Math.max(16, (vh - cardH) / 2);
    } else if (vh - rect.bottom >= cardH + 18) {
      top = rect.bottom + 12;
    } else if (rect.top >= cardH + 18) {
      top = rect.top - cardH - 12;
    } else {
      top = Math.max(14, vh - cardH - 18);
    }

    cardEl.style.left = Math.round(left) + 'px';
    cardEl.style.top = Math.round(top) + 'px';
  }

  function updateOverlayPosition() {
    if (!isActive || !overlayEl) return;
    var step = TOUR_STEPS[currentStep];
    var rect = getGroupBoundingRect(step.selectors);

    if (rect) {
      spotlightEl.style.display = 'block';
      spotlightEl.style.left = rect.left + 'px';
      spotlightEl.style.top = rect.top + 'px';
      spotlightEl.style.width = rect.width + 'px';
      spotlightEl.style.height = rect.height + 'px';
    } else {
      spotlightEl.style.display = 'none';
    }
    positionCard(rect);
  }

  function renderStep() {
    if (!isActive) return;
    ensureTourDom();

    var step = TOUR_STEPS[currentStep];
    if (typeof step.onEnter === 'function') {
      try { step.onEnter(); } catch (e) {}
    }

    var dotsHtml = TOUR_STEPS.map(function(_, idx) {
      var active = idx === currentStep;
      return '<span style="display:inline-block;width:' + (active ? '14px' : '6px') + ';height:6px;border-radius:99px;background:' +
        (active ? '#0d9488' : 'var(--border-color, #cbd5e1)') + ';transition:all 0.2s;"></span>';
    }).join('');

    var isFirst = currentStep === 0;
    var isLast = currentStep === TOUR_STEPS.length - 1;

    cardEl.innerHTML =
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">' +
        '<span style="font-size:11.5px;font-weight:700;color:#0d9488;background:rgba(13,148,136,0.12);padding:3px 9px;border-radius:99px;">Panduan ' + (currentStep + 1) + ' / ' + TOUR_STEPS.length + '</span>' +
        '<button type="button" id="btnTourSkip" style="background:none;border:none;color:var(--text-muted, #64748b);font-size:12px;font-weight:600;cursor:pointer;padding:2px 6px;">Lewati</button>' +
      '</div>' +
      '<div style="font-size:15px;font-weight:700;color:var(--text-primary, #0f172a);margin-bottom:6px;">' + step.title + '</div>' +
      '<div style="font-size:13px;line-height:1.5;color:var(--text-secondary, #475569);margin-bottom:14px;">' + step.desc + '</div>' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
        '<div style="display:flex;gap:3px;align-items:center;">' + dotsHtml + '</div>' +
        '<div style="display:flex;gap:6px;">' +
          (isFirst ? '' : '<button type="button" id="btnTourPrev" class="btn btn-secondary" style="padding:6px 11px;font-size:12px;">← Kembali</button>') +
          '<button type="button" id="btnTourNext" class="btn btn-compile" style="padding:6px 14px;font-size:12px;">' + (isLast ? 'Selesai ✔' : 'Lanjut →') + '</button>' +
        '</div>' +
      '</div>';

    setTimeout(updateOverlayPosition, 160);

    var btnSkip = document.getElementById('btnTourSkip');
    var btnPrev = document.getElementById('btnTourPrev');
    var btnNext = document.getElementById('btnTourNext');
    if (btnSkip) btnSkip.addEventListener('click', endTour);
    if (btnPrev) btnPrev.addEventListener('click', function() {
      if (currentStep > 0) {
        currentStep--;
        renderStep();
      }
    });
    if (btnNext) btnNext.addEventListener('click', function() {
      if (currentStep < TOUR_STEPS.length - 1) {
        currentStep++;
        renderStep();
      } else {
        endTour();
      }
    });
  }

  function startTour(stepIndex) {
    initialAppMode = document.body.classList.contains('mode-text') ? 'text' : 'block';
    initialBottomHidden = document.body.classList.contains('bottom-panel-hidden');
    currentStep = typeof stepIndex === 'number' ? stepIndex : 0;
    isActive = true;
    if (overlayEl) overlayEl.style.display = 'block';
    renderStep();
  }

  function endTour() {
    isActive = false;
    try { localStorage.setItem(TOUR_STORAGE_KEY, '1'); } catch (e) {}
    if (overlayEl) overlayEl.style.display = 'none';

    // Kembalikan tampilan studio ke keadaan semula
    var simModal = document.getElementById('simulatorModal');
    if (simModal && !simModal.classList.contains('hidden')) {
      var btnCloseSim = document.getElementById('btnCloseSimulatorModal');
      if (btnCloseSim) btnCloseSim.click();
      else simModal.classList.add('hidden');
    }
    if (typeof window.setAppMode === 'function') {
      window.setAppMode(initialAppMode);
    }
    if (initialBottomHidden) {
      document.body.classList.add('bottom-panel-hidden');
    } else {
      document.body.classList.remove('bottom-panel-hidden');
    }
  }

  function isBlockingOverlayOpen() {
    var ids = ['welcomeModeModal', 'welcomeOverlay', 'authOverlay', 'loadingOverlay'];
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      if (el && !el.classList.contains('hidden')) {
        var st = window.getComputedStyle(el);
        if (st.display !== 'none' && st.visibility !== 'hidden') return true;
      }
    }
    return false;
  }

  function scheduleFirstRunTour() {
    try {
      if (localStorage.getItem(TOUR_STORAGE_KEY) === '1') return;
    } catch (e) { return; }

    var checks = 0;
    var timer = setInterval(function() {
      checks++;
      if (checks > 600) {
        clearInterval(timer);
        return;
      }
      if (!isBlockingOverlayOpen()) {
        clearInterval(timer);
        setTimeout(function() {
          try {
            if (!isBlockingOverlayOpen() && localStorage.getItem(TOUR_STORAGE_KEY) !== '1') {
              startTour(0);
            }
          } catch (e) {}
        }, 500);
      }
    }, 500);
  }

  document.addEventListener('DOMContentLoaded', function() {
    var btnDropdownTour = document.getElementById('btnStartTourGuideDropdown');
    if (btnDropdownTour) {
      btnDropdownTour.addEventListener('click', function(e) {
        e.preventDefault();
        e.stopPropagation();
        var dropdown = document.getElementById('userDropdownMenu');
        if (dropdown) dropdown.classList.add('hidden');
        startTour(0);
      });
    }
    scheduleFirstRunTour();
  });

  window.ArduiBlokTour = {
    start: startTour,
    end: endTour
  };
})(window);
