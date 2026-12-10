/**
 * ArduiBlok — QR Code Attendance Scanner & Admin Live QR Generator (public/attendance.js)
 */
(function(window) {
  'use strict';

  var APPS_SCRIPT_TEMPLATE =
`function doPost(e) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  var data = JSON.parse(e.postData.contents || '{}');
  var SECRET = 'arduiblok_absen_2026';
  if (SECRET && data.secret !== SECRET) {
    return ContentService.createTextOutput(JSON.stringify({ success: false, error: 'Secret salah' }))
      .setMimeType(ContentService.MimeType.JSON);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['Nama', 'Email', 'Tanggal', 'Jam']);
  }
  sheet.appendRow([data.name || data.nama || '-', data.email || '-', data.date || data.tanggal || '-', data.time || data.jam || '-']);
  return ContentService.createTextOutput(JSON.stringify({ success: true }))
    .setMimeType(ContentService.MimeType.JSON);
}`;

  function loadScriptOnce(src, globalCheck) {
    return new Promise(function(resolve, reject) {
      if (globalCheck()) {
        resolve();
        return;
      }
      var existing = document.querySelector('script[data-att-src="' + src + '"]');
      if (existing) {
        existing.addEventListener('load', function() { resolve(); });
        existing.addEventListener('error', function() { reject(new Error('Gagal memuat ' + src)); });
        return;
      }
      var s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.setAttribute('data-att-src', src);
      s.onload = function() { resolve(); };
      s.onerror = function() { reject(new Error('Gagal memuat library: ' + src)); };
      document.head.appendChild(s);
    });
  }

  function getAuthHeaders() {
    var token = window.ArduiBlokAuth && window.ArduiBlokAuth.getToken ? window.ArduiBlokAuth.getToken() : '';
    if (!token) return null;
    return { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' };
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ── 1. User Camera QR Scanner ─────────────────────────────
  var scanModal = null;
  var scanVideo = null;
  var scanCanvas = null;
  var scanStatusEl = null;
  var scanResultEl = null;
  var activeStream = null;
  var scanRafId = null;
  var isSubmittingScan = false;

  function stopCamera() {
    if (scanRafId) {
      cancelAnimationFrame(scanRafId);
      scanRafId = null;
    }
    if (activeStream) {
      try {
        activeStream.getTracks().forEach(function(t) { t.stop(); });
      } catch (e) {}
      activeStream = null;
    }
    if (scanVideo) {
      scanVideo.srcObject = null;
    }
  }

  function closeScanModal() {
    stopCamera();
    isSubmittingScan = false;
    if (scanModal) scanModal.classList.add('hidden');
  }

  function setScanStatus(msg, isError) {
    if (!scanStatusEl) return;
    scanStatusEl.textContent = msg;
    scanStatusEl.style.color = isError ? '#fca5a5' : '#94a3b8';
  }

  async function submitQrToken(rawPayload) {
    if (isSubmittingScan) return;
    isSubmittingScan = true;
    stopCamera();
    setScanStatus('Memverifikasi QR Code & mencatat absensi...', false);

    var headers = getAuthHeaders();
    if (!headers) {
      setScanStatus('Sesi login tidak ditemukan. Silakan login ulang.', true);
      isSubmittingScan = false;
      return;
    }

    try {
      var res = await fetch('/api/attendance/scan', {
        method: 'POST',
        headers: headers,
        body: JSON.stringify({ token: rawPayload })
      });
      var data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error((data && data.error) || 'Absensi gagal dicatat.');
      }

      var rec = data.record || {};
      var sheetNote = data.sheetSynced
        ? '<span style="color:#059669;font-weight:600;">✅ Tersimpan otomatis ke Google Sheet</span>'
        : '<span style="color:#d97706;font-weight:600;">⚠️ Tercatat di server (' + escapeHtml(data.sheetError || 'Google Sheet belum diset') + ')</span>';

      if (scanResultEl) {
        scanResultEl.classList.remove('hidden');
        scanResultEl.innerHTML =
          '<div style="font-size:16px;font-weight:700;color:#059669;margin-bottom:6px;">✅ Absensi Berhasil!</div>' +
          '<div style="font-size:13px;color:var(--text-primary, #0f172a);line-height:1.6;">' +
            '<strong>Nama:</strong> ' + escapeHtml(rec.name) + '<br>' +
            '<strong>Tanggal:</strong> ' + escapeHtml(rec.date) + '<br>' +
            '<strong>Jam:</strong> ' + escapeHtml(rec.time) + '<br>' +
            sheetNote +
          '</div>';
      }
      setScanStatus('Selesai.', false);
    } catch (err) {
      setScanStatus(err.message, true);
      if (scanResultEl) {
        scanResultEl.classList.remove('hidden');
        scanResultEl.innerHTML =
          '<div style="font-size:14px;font-weight:700;color:#f87171;margin-bottom:8px;">❌ ' + escapeHtml(err.message) + '</div>' +
          '<button type="button" class="btn btn-compile" id="btnRetryScanQr" style="padding:6px 14px;">Scan Ulang</button>';
        var retryBtn = document.getElementById('btnRetryScanQr');
        if (retryBtn) {
          retryBtn.addEventListener('click', function() {
            if (window.ArduiBlokAndroidUI && typeof window.ArduiBlokAndroidUI.startQrScan === 'function') {
              startNativeAndroidQrScan();
            } else {
              startCameraScan();
            }
          });
        }
      }
    } finally {
      isSubmittingScan = false;
    }
  }

  function scanLoop() {
    if (!scanVideo || !scanCanvas || !activeStream || isSubmittingScan) return;
    if (scanVideo.readyState === scanVideo.HAVE_ENOUGH_DATA) {
      var w = scanVideo.videoWidth;
      var h = scanVideo.videoHeight;
      if (w > 0 && h > 0) {
        scanCanvas.width = w;
        scanCanvas.height = h;
        var ctx = scanCanvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(scanVideo, 0, 0, w, h);
        var imgData = ctx.getImageData(0, 0, w, h);
        if (typeof window.jsQR === 'function') {
          var code = window.jsQR(imgData.data, w, h, { inversionAttempts: 'dontInvert' });
          if (code && code.data) {
            submitQrToken(code.data);
            return;
          }
        }
      }
    }
    scanRafId = requestAnimationFrame(scanLoop);
  }

  async function startCameraScan() {
    stopCamera();
    isSubmittingScan = false;
    if (scanResultEl) {
      scanResultEl.classList.add('hidden');
      scanResultEl.innerHTML = '';
    }
    setScanStatus('Memuat kamera & pemindai QR...', false);

    try {
      await loadScriptOnce(
        'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js',
        function() { return typeof window.jsQR === 'function'; }
      );
    } catch (e) {
      setScanStatus('Gagal memuat library scanner QR. Pastikan koneksi internet aktif.', true);
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setScanStatus('Browser/perangkat ini tidak mendukung akses kamera.', true);
      return;
    }

    try {
      activeStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false
      });
      if (scanVideo) {
        scanVideo.srcObject = activeStream;
        await scanVideo.play();
      }
      setScanStatus('Arahkan kamera ke QR Code di layar Admin...', false);
      scanRafId = requestAnimationFrame(scanLoop);
    } catch (err) {
      setScanStatus('Kamera tidak dapat dibuka: ' + (err.message || 'Izin kamera ditolak.'), true);
    }
  }

  function startNativeAndroidQrScan() {
    isSubmittingScan = false;
    if (scanResultEl) {
      scanResultEl.classList.add('hidden');
      scanResultEl.innerHTML = '';
    }
    if (scanVideo && scanVideo.parentElement) {
      scanVideo.parentElement.style.display = 'none';
    }
    setScanStatus('Membuka kamera scanner QR Android...', false);

    window.__arduiblokOnAndroidQrScanned = function(ok, payload) {
      if (ok && payload) {
        submitQrToken(payload);
      } else {
        setScanStatus(payload || 'Pemindaian dibatalkan.', true);
        if (scanResultEl) {
          scanResultEl.classList.remove('hidden');
          scanResultEl.innerHTML =
            '<button type="button" class="btn btn-compile" id="btnRetryNativeQr" style="padding:6px 14px;">Buka Kamera Scan Lagi</button>';
          var retryBtn = document.getElementById('btnRetryNativeQr');
          if (retryBtn) {
            retryBtn.addEventListener('click', startNativeAndroidQrScan);
          }
        }
      }
    };

    window.ArduiBlokAndroidUI.startQrScan();
  }

  function openScanModal() {
    if (!window.ArduiBlokAuth || !window.ArduiBlokAuth.isLoggedIn || !window.ArduiBlokAuth.isLoggedIn()) {
      if (confirm('Silakan masuk (Login) terlebih dahulu sebelum melakukan absensi.\n\nBuka halaman Login sekarang?')) {
        if (window.ArduiBlokAuth && window.ArduiBlokAuth.showAuthModal) {
          window.ArduiBlokAuth.showAuthModal('login');
        }
      }
      return;
    }
    if (scanModal) scanModal.classList.remove('hidden');
    if (window.ArduiBlokAndroidUI && typeof window.ArduiBlokAndroidUI.startQrScan === 'function') {
      startNativeAndroidQrScan();
    } else {
      if (scanVideo && scanVideo.parentElement) {
        scanVideo.parentElement.style.display = '';
      }
      startCameraScan();
    }
  }

  // ── 2. Admin Live QR Generator (10s Auto-Refresh) ─────────
  var adminQrModal = null;
  var adminQrBox = null;
  var adminQrCountdownEl = null;
  var adminQrTimerBar = null;
  var adminQrTodayCountEl = null;
  var adminQrRecentListEl = null;
  var adminQrRefreshTimer = null;
  var adminQrCountdownTimer = null;
  var countdownSec = 10;

  function stopAdminQrTimers() {
    if (adminQrRefreshTimer) {
      clearInterval(adminQrRefreshTimer);
      adminQrRefreshTimer = null;
    }
    if (adminQrCountdownTimer) {
      clearInterval(adminQrCountdownTimer);
      adminQrCountdownTimer = null;
    }
  }

  function closeAdminQrModal() {
    stopAdminQrTimers();
    if (adminQrModal) adminQrModal.classList.add('hidden');
  }

  function renderAdminRecentLogs(logs, todayCount) {
    if (adminQrTodayCountEl) {
      adminQrTodayCountEl.textContent = String(todayCount || 0);
    }
    if (!adminQrRecentListEl) return;
    if (!logs || logs.length === 0) {
      adminQrRecentListEl.innerHTML = '<div style="color:var(--text-muted, #64748b);font-size:12px;text-align:center;padding:12px;">Belum ada yang absen hari ini.</div>';
      return;
    }
    adminQrRecentListEl.innerHTML = logs.map(function(l) {
      return '<div style="display:flex;justify-content:space-between;align-items:center;padding:6px 10px;border-bottom:1px solid var(--border-color, #e2e8f0);font-size:12.5px;">' +
        '<span style="color:var(--text-primary, #0f172a);font-weight:600;">' + escapeHtml(l.name) + '</span>' +
        '<span style="color:var(--accent-primary, #0d9488);font-family:monospace;font-weight:600;">' + escapeHtml(l.time) + '</span>' +
      '</div>';
    }).join('');
  }

  async function refreshAdminQrCode() {
    var headers = getAuthHeaders();
    if (!headers) return;
    try {
      var res = await fetch('/api/admin/attendance/qr', {
        method: 'POST',
        headers: headers
      });
      var data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error((data && data.error) || 'Gagal generate QR');
      }
      if (adminQrBox && typeof window.QRCode === 'function') {
        adminQrBox.innerHTML = '';
        new window.QRCode(adminQrBox, {
          text: data.qrPayload,
          width: 240,
          height: 240,
          colorDark: '#0f172a',
          colorLight: '#ffffff',
          correctLevel: window.QRCode.CorrectLevel.M
        });
      }
      countdownSec = 10;
      if (adminQrCountdownEl) adminQrCountdownEl.textContent = '10';
      if (adminQrTimerBar) adminQrTimerBar.style.width = '100%';
      renderAdminRecentLogs(data.recentLogs, data.todayCount);
    } catch (err) {
      if (adminQrBox) {
        adminQrBox.innerHTML = '<div style="color:#f87171;font-size:12px;padding:16px;">' + escapeHtml(err.message) + '</div>';
      }
    }
  }

  async function loadAdminAttendanceConfig() {
    var headers = getAuthHeaders();
    if (!headers) return;
    try {
      var res = await fetch('/api/admin/attendance/config', { headers: headers });
      var data = await res.json();
      if (res.ok && data.success && data.config) {
        var urlIn = document.getElementById('adminAttWebhookUrl');
        var secIn = document.getElementById('adminAttSecretKey');
        var mulIn = document.getElementById('adminAttAllowMultiple');
        if (urlIn) urlIn.value = data.config.webhookUrl || '';
        if (secIn) secIn.value = data.config.secretKey || '';
        if (mulIn) mulIn.checked = !!data.config.allowMultiplePerDay;
        renderAdminRecentLogs(data.recentLogs, data.todayCount);
      }
    } catch (e) {}
  }

  async function saveAdminAttendanceConfig() {
    var headers = getAuthHeaders();
    if (!headers) return;
    var urlIn = document.getElementById('adminAttWebhookUrl');
    var secIn = document.getElementById('adminAttSecretKey');
    var mulIn = document.getElementById('adminAttAllowMultiple');
    var statusEl = document.getElementById('adminAttConfigStatus');

    try {
      var res = await fetch('/api/admin/attendance/config', {
        method: 'POST',
        headers: headers,
        body: JSON.stringify({
          webhookUrl: urlIn ? urlIn.value.trim() : '',
          secretKey: secIn ? secIn.value.trim() : '',
          allowMultiplePerDay: mulIn ? mulIn.checked : false
        })
      });
      var ctype = res.headers.get('content-type') || '';
      if (ctype.indexOf('application/json') === -1) {
        throw new Error('Server mengembalikan HTTP ' + res.status + ' (bukan JSON). Pastikan sudah git pull dan restart Node (server/app.js) di STB.');
      }
      var data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error((data && data.error) || 'Gagal menyimpan konfigurasi');
      }
      if (statusEl) {
        statusEl.style.color = '#34d399';
        statusEl.textContent = '✅ Pengaturan Google Sheet berhasil disimpan.';
      }
    } catch (err) {
      if (statusEl) {
        statusEl.style.color = '#f87171';
        statusEl.textContent = '❌ ' + err.message;
      }
    }
  }

  async function openAdminQrModal() {
    var btnCloseAdminPanel = document.getElementById('btnCloseAdminModal');
    if (btnCloseAdminPanel) {
      btnCloseAdminPanel.click();
    } else {
      var adminPanelModal = document.getElementById('adminModal');
      if (adminPanelModal) adminPanelModal.classList.add('hidden');
    }
    if (adminQrModal) adminQrModal.classList.remove('hidden');
    stopAdminQrTimers();

    try {
      await loadScriptOnce(
        'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js',
        function() { return typeof window.QRCode === 'function'; }
      );
    } catch (e) {
      if (adminQrBox) adminQrBox.innerHTML = '<div style="color:#f87171;">Gagal memuat generator QR Code.</div>';
      return;
    }

    loadAdminAttendanceConfig();
    await refreshAdminQrCode();

    adminQrRefreshTimer = setInterval(refreshAdminQrCode, 10000);
    adminQrCountdownTimer = setInterval(function() {
      countdownSec = Math.max(0, countdownSec - 1);
      if (adminQrCountdownEl) adminQrCountdownEl.textContent = String(countdownSec);
      if (adminQrTimerBar) adminQrTimerBar.style.width = (countdownSec * 10) + '%';
    }, 1000);
  }

  // ── Init DOM Listeners ────────────────────────────────────
  document.addEventListener('DOMContentLoaded', function() {
    scanModal = document.getElementById('attendanceScanModal');
    scanVideo = document.getElementById('attendanceScanVideo');
    scanCanvas = document.getElementById('attendanceScanCanvas');
    scanStatusEl = document.getElementById('attendanceScanStatus');
    scanResultEl = document.getElementById('attendanceScanResult');

    var btnFloatingAtt = document.getElementById('btnFloatingAttendance');
    var btnCloseScan = document.getElementById('btnCloseAttendanceScan');
    var btnCancelScan = document.getElementById('btnCancelAttendanceScan');
    if (btnFloatingAtt) btnFloatingAtt.addEventListener('click', openScanModal);
    if (btnCloseScan) btnCloseScan.addEventListener('click', closeScanModal);
    if (btnCancelScan) btnCancelScan.addEventListener('click', closeScanModal);

    adminQrModal = document.getElementById('adminAttendanceQrModal');
    adminQrBox = document.getElementById('adminAttendanceQrBox');
    adminQrCountdownEl = document.getElementById('adminAttCountdown');
    adminQrTimerBar = document.getElementById('adminAttTimerBar');
    adminQrTodayCountEl = document.getElementById('adminAttTodayCount');
    adminQrRecentListEl = document.getElementById('adminAttRecentList');

    var btnOpenAdminQr = document.getElementById('btnOpenAdminAttendanceQr');
    var btnCloseAdminQr = document.getElementById('btnCloseAdminAttQr');
    var btnCloseAdminQrFooter = document.getElementById('btnCloseAdminAttQrFooter');
    var btnSaveAttCfg = document.getElementById('btnSaveAdminAttConfig');
    var btnCopyScript = document.getElementById('btnCopyAppsScript');

    if (btnOpenAdminQr) btnOpenAdminQr.addEventListener('click', openAdminQrModal);
    if (btnCloseAdminQr) btnCloseAdminQr.addEventListener('click', closeAdminQrModal);
    if (btnCloseAdminQrFooter) btnCloseAdminQrFooter.addEventListener('click', closeAdminQrModal);
    if (btnSaveAttCfg) btnSaveAttCfg.addEventListener('click', saveAdminAttendanceConfig);
    if (btnCopyScript) {
      btnCopyScript.addEventListener('click', function() {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(APPS_SCRIPT_TEMPLATE).then(function() {
            alert('Kode Google Apps Script disalin! Tempel di Google Sheet → Extensions → Apps Script.');
          });
        } else {
          prompt('Salin kode Google Apps Script berikut:', APPS_SCRIPT_TEMPLATE);
        }
      });
    }
  });
})(window);
