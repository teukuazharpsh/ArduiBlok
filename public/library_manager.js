// ============================================================
// library_manager.js — Arduino External Library Manager for ArduiBlok
// ============================================================

(function (window) {
  'use strict';

  var installedCache = new Set(['Servo', 'Wire', 'SPI', 'SoftwareSerial', 'EEPROM', 'HID']);
  var currentSearchQuery = '';
  var currentCategory = 'all';

  // ── State pendukung performa ──────────────────────────────
  var installedFetchedAt = 0;
  var INSTALLED_TTL_MS = 15000;      // daftar terpasang jarang berubah
  var searchCache = new Map();       // cache hasil pencarian di sisi klien
  var SEARCH_CACHE_TTL_MS = 60000;   // 1 menit
  var activeSearchController = null; // untuk membatalkan request lama

  var ArduiBlokLibraries = {
    /**
     * Inisialisasi event listener dan state Library Manager
     */
    init: function () {
      this.bindEvents();
      this.fetchInstalledLibraries();
    },

    /**
     * Ambil daftar library yang sudah terpasang dari server
     */
    fetchInstalledLibraries: async function (force) {
      var now = Date.now();
      if (!force && installedFetchedAt && (now - installedFetchedAt) < INSTALLED_TTL_MS) {
        return; // masih segar, hindari request berulang
      }
      try {
        var res = await fetch('/api/libraries/installed', { cache: 'no-store' });
        var data = await res.json();
        if (data && data.success && Array.isArray(data.installed)) {
          installedCache = new Set(data.installed);
          installedFetchedAt = now;
        }
      } catch (e) {
        console.warn('[LibraryManager] Gagal memuat daftar library terpasang:', e.message);
      }
    },

    /**
     * Cari library dari server / registry
     */
    searchLibraries: async function (query, category, signal) {
      var cacheKey = (query || '') + '|' + (category || 'all');
      var cached = searchCache.get(cacheKey);
      if (cached && (Date.now() - cached.at) < SEARCH_CACHE_TTL_MS) {
        return cached.data; // instan untuk query berulang
      }

      try {
        var params = new URLSearchParams();
        if (query) params.append('q', query);
        if (category && category !== 'all') params.append('category', category);

        var url = '/api/libraries/search?' + params.toString();
        var res = await fetch(url, signal ? { signal: signal } : undefined);
        var data = await res.json();
        if (data && data.success && Array.isArray(data.libraries)) {
          searchCache.set(cacheKey, { at: Date.now(), data: data.libraries });
          return data.libraries;
        }
        return [];
      } catch (e) {
        if (e && e.name === 'AbortError') throw e; // biarkan pemanggil mengabaikan
        console.error('[LibraryManager] Error pencarian library:', e);
        return [];
      }
    },

    /**
     * Install library via server backend
     */
    installLibrary: async function (libName, btnElement) {
      if (!libName) return;

      var originalText = '';
      if (btnElement) {
        originalText = btnElement.innerHTML;
        btnElement.disabled = true;
        btnElement.innerHTML = '<div class="btn-spinner-inline"></div> Memasang...';
      }

      try {
        var res = await fetch('/api/libraries/install', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: libName })
        });

        var data = await res.json();
        if (data && data.success) {
          installedCache.add(libName);
          installedCache.add(libName.replace(/_/g, ' '));
          searchCache.clear();
          installedFetchedAt = 0;
          alert('Berhasil! Library "' + libName + '" siap digunakan.');
          this.renderList();
        } else {
          alert('Gagal memasang library: ' + (data.error || 'Terjadi kesalahan'));
        }
      } catch (e) {
        alert('Gagal menghubungi server untuk install library: ' + e.message);
      } finally {
        if (btnElement) {
          btnElement.disabled = false;
          btnElement.innerHTML = originalText;
        }
      }
    },

    /**
     * Upload dan pasang library kustom dari berkas .ZIP (Arduino IDE Style)
     */
    uploadZipLibrary: async function (file) {
      if (!file) return;
      if (!file.name.toLowerCase().endsWith('.zip')) {
        alert('Berkas yang dipilih harus berformat .zip (contoh: NamaLibrary.zip)');
        return;
      }

      var btnUpload = document.getElementById('btnUploadZipLib');
      var originalHtml = btnUpload ? btnUpload.innerHTML : '';
      if (btnUpload) {
        btnUpload.disabled = true;
        btnUpload.innerHTML = '<div class="btn-spinner-inline"></div> Memasang .ZIP...';
      }

      var self = this;
      try {
        // Konversi file ke base64
        var base64Data = await new Promise(function (resolve, reject) {
          var reader = new FileReader();
          reader.onload = function () {
            var dataUrl = reader.result;
            var base64 = dataUrl.split(',')[1];
            resolve(base64);
          };
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });

        var res = await fetch('/api/libraries/upload-zip', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filename: file.name,
            base64Data: base64Data
          })
        });

        var data = await res.json();
        if (data && data.success) {
          var libName = data.libraryName || file.name.replace(/\.zip$/i, '');
          installedCache.add(libName);
          installedCache.add(libName.replace(/_/g, ' '));
          installedCache.add(libName.replace(/-/g, ' '));

          searchCache.clear();
          await self.fetchInstalledLibraries(true);
          self.renderList();

          var msg = 'Berhasil! Library "' + libName + '" siap digunakan di ArduiBlok.';
          var headerInclude = data.exampleInclude || ('#include <' + (data.header || (libName + '.h')) + '>');

          if (confirm(msg + '\n\nHeader: ' + (data.header || (libName + '.h')) + '\n\nApakah Anda ingin menyisipkan baris ini ke kode C++ sekarang?\n' + headerInclude)) {
            if (window.ArduiBlokEditor) {
              window.ArduiBlokEditor.insertInclude(headerInclude);
            }
            self.closeModal();
          }
        } else {
          alert('Gagal memasang library dari .ZIP:\n' + (data.error || 'Terjadi kesalahan sistem'));
        }
      } catch (err) {
        alert('Gagal mengunggah berkas .ZIP: ' + err.message);
      } finally {
        if (btnUpload) {
          btnUpload.disabled = false;
          btnUpload.innerHTML = originalHtml;
        }
        var fileInput = document.getElementById('inputZipLib');
        if (fileInput) fileInput.value = '';
      }
    },

    /**
     * Render daftar library ke dalam modal #libraryModal
     */
    renderList: async function () {
      var grid = document.getElementById('librariesGrid');
      var loadingState = document.getElementById('librariesLoadingState');
      var emptyState = document.getElementById('librariesEmptyState');
      var countInfo = document.getElementById('librariesCountInfo');
      if (!grid) return;

      // Batalkan request pencarian sebelumnya agar respons lama tidak
      // menimpa hasil query terbaru (menghindari race condition).
      if (activeSearchController) {
        try { activeSearchController.abort(); } catch (e) { }
      }
      var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      activeSearchController = controller;

      // Tampilkan loading hanya jika grid masih kosong (hindari flicker
      // saat mengetik cepat); jika sudah ada hasil, biarkan tetap terlihat.
      var hasExisting = grid.children.length > 0;
      if (!hasExisting) {
        grid.classList.add('hidden');
        if (emptyState) emptyState.classList.add('hidden');
        if (loadingState) loadingState.classList.remove('hidden');
      }
      if (countInfo) countInfo.textContent = 'Mencari di katalog resmi library...';

      await this.fetchInstalledLibraries();

      var libraries;
      try {
        libraries = await this.searchLibraries(currentSearchQuery, currentCategory, controller ? controller.signal : null);
      } catch (e) {
        if (e && e.name === 'AbortError') return; // diabaikan: ada query lebih baru
        libraries = [];
      }

      // Jika sudah ada request yang lebih baru, jangan render hasil basi.
      if (activeSearchController !== controller) return;

      if (loadingState) loadingState.classList.add('hidden');

      if (libraries.length === 0) {
        grid.innerHTML = '';
        grid.classList.add('hidden');
        if (emptyState) emptyState.classList.remove('hidden');
        if (countInfo) countInfo.textContent = 'Tidak ada library ditemukan';
        return;
      }

      grid.classList.remove('hidden');
      if (emptyState) emptyState.classList.add('hidden');
      if (countInfo) countInfo.textContent = 'Menampilkan ' + libraries.length + ' library mikrokontroler';

      var html = '';
      var self = this;

      libraries.forEach(function (lib) {
        var isInstalled = lib.installed || installedCache.has(lib.name) || installedCache.has(lib.name.replace(/_/g, ' '));

        var statusBadge = isInstalled
          ? '<span class="lib-badge-installed">✓ Terpasang</span>'
          : '<span class="lib-badge-available">Tersedia</span>';

        var actionButtons = '';
        if (isInstalled) {
          actionButtons =
            '<button class="btn btn-include-lib" data-header="' + self.escapeAttr(lib.exampleInclude || ('#include <' + lib.header + '>')) + '" title="Sisipkan #include ke kode">' +
            '<svg class="svg-icon" viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"></polyline></svg>' +
            'Sertakan (#include)' +
            '</button>';
        } else {
          actionButtons =
            '<button class="btn btn-install-lib" data-name="' + self.escapeAttr(lib.name) + '" title="Download dan pasang library ke compiler">' +
            '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>' +
            'Pasang (Install)' +
            '</button>';
        }

        html +=
          '<div class="library-card ' + (isInstalled ? 'card-installed' : '') + '">' +
          '<div class="library-card-header">' +
          '<div>' +
          '<h3 class="library-title">' + self.escapeHtml(lib.name) + '</h3>' +
          '<div class="library-author">Oleh: <b>' + self.escapeHtml(lib.author || 'Arduino Community') + '</b> &bull; v' + self.escapeHtml(lib.version || '1.0.0') + '</div>' +
          '</div>' +
          statusBadge +
          '</div>' +
          '<p class="library-desc">' + self.escapeHtml(lib.sentence || 'Library mikrokontroler.') + '</p>' +
          '<div class="library-card-footer">' +
          '<span class="library-category-tag">' + self.escapeHtml(lib.category || 'General') + '</span>' +
          '<div class="library-actions">' + actionButtons + '</div>' +
          '</div>' +
          '</div>';
      });

      grid.innerHTML = html;

      // Event listener tombol install
      grid.querySelectorAll('.btn-install-lib').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var name = this.getAttribute('data-name');
          self.installLibrary(name, this);
        });
      });

      // Event listener tombol include
      grid.querySelectorAll('.btn-include-lib').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var header = this.getAttribute('data-header');
          if (window.ArduiBlokEditor) {
            var added = window.ArduiBlokEditor.insertInclude(header);
            if (added) {
              alert('Header library telah disisipkan ke baris atas editor!');
            } else {
              alert('Header library ini sudah ada di dalam kode editor.');
            }
            self.closeModal();
          }
        });
      });
    },

    bindEvents: function () {
      var self = this;
      var modal = document.getElementById('libraryModal');
      var btnClose = document.getElementById('btnCloseLibraryModal');
      var btnCancel = document.getElementById('btnCancelLibraryModal');
      var searchInput = document.getElementById('librarySearchInput');
      var clearSearch = document.getElementById('btnClearLibrarySearch');
      var categoryChips = document.getElementById('libraryCategoryChips');

      if (btnClose) btnClose.addEventListener('click', function () { self.closeModal(); });
      if (btnCancel) btnCancel.addEventListener('click', function () { self.closeModal(); });

      if (modal) {
        modal.addEventListener('click', function (e) {
          if (e.target === modal) self.closeModal();
        });
      }

      var searchDebounceTimer = null;
      if (searchInput) {
        searchInput.addEventListener('input', function () {
          currentSearchQuery = this.value;
          if (clearSearch) clearSearch.classList.toggle('hidden', !this.value);
          clearTimeout(searchDebounceTimer);
          // Debounce adaptif: ketikan pendek cepat, query panjang sedikit
          // lebih longgar agar tidak membanjiri server.
          var delay = this.value.length <= 2 ? 120 : 220;
          searchDebounceTimer = setTimeout(function () {
            self.renderList();
          }, delay);
        });
      }

      if (clearSearch) {
        clearSearch.addEventListener('click', function () {
          if (searchInput) {
            clearTimeout(searchDebounceTimer);
            searchInput.value = '';
            currentSearchQuery = '';
            this.classList.add('hidden');
            searchInput.focus();
            self.renderList();
          }
        });
      }

      if (categoryChips) {
        categoryChips.querySelectorAll('.category-chip').forEach(function (chip) {
          chip.addEventListener('click', function () {
            categoryChips.querySelectorAll('.category-chip').forEach(function (c) {
              c.classList.remove('active');
            });
            this.classList.add('active');
            currentCategory = this.getAttribute('data-category') || 'all';
            self.renderList();
          });
        });
      }

      // ── Handler Upload .ZIP Library (Arduino IDE Style) ──
      var btnUploadZip = document.getElementById('btnUploadZipLib');
      var inputZip = document.getElementById('inputZipLib');

      if (btnUploadZip && inputZip) {
        btnUploadZip.addEventListener('click', function () {
          inputZip.value = '';
          inputZip.click();
        });

        inputZip.addEventListener('change', function (e) {
          if (e.target.files && e.target.files.length > 0) {
            self.uploadZipLibrary(e.target.files[0]);
          }
        });
      }

      // Dukungan Drag & Drop file .ZIP ke dalam modal
      if (modal) {
        modal.addEventListener('dragover', function (e) {
          e.preventDefault();
          e.stopPropagation();
        });

        modal.addEventListener('drop', function (e) {
          e.preventDefault();
          e.stopPropagation();
          if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            var file = e.dataTransfer.files[0];
            if (file.name.toLowerCase().endsWith('.zip')) {
              self.uploadZipLibrary(file);
            }
          }
        });
      }
    },

    openModal: function () {
      var modal = document.getElementById('libraryModal');
      if (modal) {
        modal.classList.remove('hidden');
        this.renderList();
        var searchInput = document.getElementById('librarySearchInput');
        if (searchInput) setTimeout(function () { searchInput.focus(); }, 100);
      }
    },

    closeModal: function () {
      var modal = document.getElementById('libraryModal');
      if (modal) {
        modal.classList.add('hidden');
      }
    },

    escapeHtml: function (str) {
      if (!str) return '';
      return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    },

    escapeAttr: function (str) {
      if (!str) return '';
      return String(str).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
  };

  window.ArduiBlokLibraries = ArduiBlokLibraries;

})(window);
