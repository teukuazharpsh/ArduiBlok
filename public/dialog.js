/**
 * ArduiBlok — Custom Themed Alert Dialog (public/dialog.js)
 * Menggantikan window.alert() polos browser dengan modal bertema ArduiBlok tanpa menampilkan URL server.
 */
(function(window) {
  'use strict';

  if (window.__arduiblokDialogLoaded) return;
  window.__arduiblokDialogLoaded = true;

  var nativeAlert = typeof window.alert === 'function' ? window.alert.bind(window) : function() {};
  var queue = [];
  var isShowing = false;

  function detectType(msg) {
    var lower = String(msg || '').toLowerCase();
    if (/gagal|error|tidak ada|tidak dapat|ditolak|salah|kosong|kedaluwarsa|tidak ditemukan|tidak valid|tidak didukung|belum/.test(lower)) {
      return 'error';
    }
    if (/berhasil|tersimpan|sukses|terverifikasi|disalin|siap/.test(lower)) {
      return 'success';
    }
    if (/peringatan|perhatian|pastikan|harus|wajib|tips/.test(lower)) {
      return 'warning';
    }
    return 'info';
  }

  var TYPE_META = {
    error: {
      title: 'Terjadi Kesalahan',
      accent: '#ef4444',
      bg: 'rgba(239, 68, 68, 0.14)',
      border: 'rgba(239, 68, 68, 0.4)',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2.4" style="width:22px;height:22px;"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>'
    },
    success: {
      title: 'Berhasil',
      accent: '#10b981',
      bg: 'rgba(16, 185, 129, 0.14)',
      border: 'rgba(16, 185, 129, 0.4)',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2.4" style="width:22px;height:22px;"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>'
    },
    warning: {
      title: 'Peringatan',
      accent: '#f59e0b',
      bg: 'rgba(245, 158, 11, 0.14)',
      border: 'rgba(245, 158, 11, 0.4)',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2.4" style="width:22px;height:22px;"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>'
    },
    info: {
      title: 'Informasi ArduiBlok',
      accent: '#0d9488',
      bg: 'rgba(13, 148, 136, 0.14)',
      border: 'rgba(13, 148, 136, 0.4)',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="#0d9488" stroke-width="2.4" style="width:22px;height:22px;"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>'
    }
  };

  function showNext() {
    if (isShowing || queue.length === 0) return;

    var modal = document.getElementById('arduiblokAlertModal');
    if (!modal) {
      var item = queue.shift();
      nativeAlert(item.message);
      showNext();
      return;
    }

    isShowing = true;
    var item = queue.shift();
    var meta = TYPE_META[item.type] || TYPE_META.info;

    var iconWrap = document.getElementById('abAlertIconWrap');
    var titleEl = document.getElementById('abAlertTitle');
    var bodyEl = document.getElementById('abAlertMessage');
    var cardEl = document.getElementById('abAlertCard');
    var okBtn = document.getElementById('btnCloseAbAlertOk');

    if (iconWrap) {
      iconWrap.innerHTML = meta.svg;
      iconWrap.style.background = meta.bg;
      iconWrap.style.border = '1px solid ' + meta.border;
    }
    if (titleEl) titleEl.textContent = item.title || meta.title;
    if (bodyEl) bodyEl.textContent = item.message;
    if (cardEl) cardEl.style.borderTop = '3px solid ' + meta.accent;

    modal.style.zIndex = '200000';
    if (modal.parentElement === document.body) {
      document.body.appendChild(modal);
    }
    modal.classList.remove('hidden');
    if (okBtn) {
      setTimeout(function() { try { okBtn.focus(); } catch (e) {} }, 20);
    }
  }

  function closeCurrent() {
    var modal = document.getElementById('arduiblokAlertModal');
    if (modal) modal.classList.add('hidden');
    isShowing = false;
    showNext();
  }

  function showAlert(message, options) {
    options = options || {};
    var text = message === undefined || message === null ? '' : String(message);
    var type = options.type || detectType(text);
    queue.push({
      message: text,
      type: type,
      title: options.title || ''
    });
    showNext();
  }

  window.alert = function(message) {
    showAlert(message);
  };

  window.__nativeAlert = nativeAlert;
  window.ArduiBlokDialog = {
    alert: showAlert
  };

  document.addEventListener('DOMContentLoaded', function() {
    var modal = document.getElementById('arduiblokAlertModal');
    var okBtn = document.getElementById('btnCloseAbAlertOk');
    var closeBtn = document.getElementById('btnCloseAbAlertX');
    if (okBtn) okBtn.addEventListener('click', closeCurrent);
    if (closeBtn) closeBtn.addEventListener('click', closeCurrent);
    if (modal) {
      modal.addEventListener('click', function(e) {
        if (e.target === modal) closeCurrent();
      });
    }
    document.addEventListener('keydown', function(e) {
      if (!isShowing) return;
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault();
        closeCurrent();
      }
    });
  });
})(window);
