// ============================================================
// code_editor.js — Arduino C++ Text Editor Manager for ArduiBlok
// ============================================================

(function(window) {
  'use strict';

  var editorInstance = null;
  var isEditorInitialized = false;
  var aiEditSnapshot = null;
  var currentFontSize = parseFloat(localStorage.getItem('arduiblok_editor_font_size')) || 13.5;
  if (isNaN(currentFontSize) || currentFontSize < 9 || currentFontSize > 28) {
    currentFontSize = 13.5;
  }

  var DEFAULT_CPP_SKETCH = 
`// ============================================================
// ArduiBlok — C++ Microcontroller Text IDE
// Tulis kode program mikrokontroler secara langsung di bawah ini
// ============================================================

void setup() {
  // Inisialisasi pin dan komunikasi serial
  pinMode(13, OUTPUT);
  Serial.begin(9600);
  Serial.println("ArduiBlok C++ IDE Siap!");
}

void loop() {
  // Kode program utama yang berjalan berulang kali
  digitalWrite(13, HIGH);
  delay(1000);
  digitalWrite(13, LOW);
  delay(1000);
}
`;

  // Bersihkan penanda diff AI (marker baris) dari sesi editor.
  function clearAiEditMarks() {
    if (!editorInstance || !aiEditSnapshot) return;
    var session = editorInstance.getSession();
    var i;
    for (i = 0; i < aiEditSnapshot.markerIds.length; i++) {
      try { session.removeMarker(aiEditSnapshot.markerIds[i]); } catch (e) {}
    }
    aiEditSnapshot.markerIds = [];
  }

  var ArduiBlokEditor = {
    /**
     * Inisialisasi Ace Code Editor
     */
    init: function(containerId, options) {
      if (typeof ace === 'undefined') {
        console.error('[ArduiBlokEditor] Ace Editor library belum dimuat.');
        return null;
      }

      var el = document.getElementById(containerId);
      if (!el) {
        console.error('[ArduiBlokEditor] Kontainer editor tidak ditemukan: ' + containerId);
        return null;
      }

      if (editorInstance) {
        return editorInstance;
      }

      options = options || {};
      editorInstance = ace.edit(containerId);

      // Konfigurasi mode dan opsi editor
      editorInstance.session.setMode('ace/mode/c_cpp');
      editorInstance.setOptions({
        fontSize: currentFontSize + 'px',
        fontFamily: "'JetBrains Mono', 'Fira Code', 'Courier New', monospace",
        tabSize: 2,
        useSoftTabs: true,
        showPrintMargin: false,
        highlightActiveLine: true,
        wrap: true,
        enableBasicAutocompletion: true,
        enableLiveAutocompletion: true,
        enableSnippets: true,
        cursorStyle: 'smooth',
        behavioursEnabled: true
      });

      // Shortcut keyboard kompilasi (Ctrl+R / Cmd+R) langsung dari dalam editor
      editorInstance.commands.addCommand({
        name: 'compileSketch',
        bindKey: { win: 'Ctrl-R', mac: 'Command-R' },
        exec: function() {
          var btnCompile = document.getElementById('btnCompile');
          if (btnCompile && !btnCompile.disabled) {
            btnCompile.click();
          }
        },
        readOnly: true
      });

      // Sinkronisasi tema visual
      this.syncTheme();

      // Muat kode tersimpan atau gunakan template default
      var savedCode = localStorage.getItem('arduiblok_text_code');
      if (savedCode && savedCode.trim().length > 0) {
        editorInstance.setValue(savedCode, -1);
      } else {
        editorInstance.setValue(DEFAULT_CPP_SKETCH, -1);
      }

      // Auto-save perubahan kode teks ke localStorage
      editorInstance.on('change', function() {
        var currentCode = editorInstance.getValue();
        localStorage.setItem('arduiblok_text_code', currentCode);
        if (typeof options.onChange === 'function') {
          options.onChange(currentCode);
        }
      });

      isEditorInitialized = true;
      this._setupZoomControls(el);
      return editorInstance;
    },

    setFontSize: function(size) {
      var clamped = Math.max(9, Math.min(28, Math.round(size * 2) / 2));
      currentFontSize = clamped;
      try {
        localStorage.setItem('arduiblok_editor_font_size', String(clamped));
      } catch (e) {}
      if (editorInstance) {
        editorInstance.setFontSize(clamped + 'px');
      }
      var label = document.getElementById('editorZoomLevelLabel');
      if (label) {
        label.textContent = Math.round((clamped / 13.5) * 100) + '%';
      }
      return clamped;
    },

    zoom: function(delta) {
      return this.setFontSize(currentFontSize + delta);
    },

    _setupZoomControls: function(el) {
      var self = this;
      if (!el) return;

      // 1. Pinch-to-Zoom (2 jari di layar sentuh HP/Tablet)
      var pinchStartDist = 0;
      var pinchStartFont = currentFontSize;

      function getTouchDist(touches) {
        var dx = touches[0].clientX - touches[1].clientX;
        var dy = touches[0].clientY - touches[1].clientY;
        return Math.sqrt(dx * dx + dy * dy);
      }

      el.addEventListener('touchstart', function(e) {
        if (e.touches && e.touches.length === 2) {
          pinchStartDist = getTouchDist(e.touches);
          pinchStartFont = currentFontSize;
        }
      }, { passive: true });

      el.addEventListener('touchmove', function(e) {
        if (e.touches && e.touches.length === 2 && pinchStartDist > 10) {
          e.preventDefault();
          var dist = getTouchDist(e.touches);
          var ratio = dist / pinchStartDist;
          self.setFontSize(pinchStartFont * ratio);
        }
      }, { passive: false });

      // 2. Ctrl + Scroll Mouse di PC
      el.addEventListener('wheel', function(e) {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          self.zoom(e.deltaY < 0 ? 1 : -1);
        }
      }, { passive: false });
    },

    /**
     * Ambil isi teks kode C++ saat ini
     */
    getValue: function() {
      if (editorInstance) {
        return editorInstance.getValue();
      }
      return localStorage.getItem('arduiblok_text_code') || DEFAULT_CPP_SKETCH;
    },

    /**
     * Atur isi kode C++ ke editor
     */
    setValue: function(codeStr) {
      if (editorInstance) {
        if (aiEditSnapshot) { clearAiEditMarks(); aiEditSnapshot = null; }
        editorInstance.setValue(codeStr || DEFAULT_CPP_SKETCH, -1);
        editorInstance.clearSelection();
      }
      localStorage.setItem('arduiblok_text_code', codeStr || DEFAULT_CPP_SKETCH);
    },

    /**
     * Injeksi baris #include <Library.h> di baris paling atas editor
     */
    insertInclude: function(headerString) {
      if (!headerString) return;
      var currentCode = this.getValue();
      
      // Periksa apakah header sudah ada
      var checkPattern = headerString.split('\n')[0].trim();
      if (checkPattern && currentCode.includes(checkPattern)) {
        return false; // Sudah terpasang
      }

      var newCode = headerString.trim() + '\n\n' + currentCode;
      this.setValue(newCode);
      return true;
    },

    /**
     * Sinkronisasi tema gelap/terang editor dengan UI website
     */
    syncTheme: function() {
      if (!editorInstance) return;
      var docTheme = document.documentElement.getAttribute('data-theme') || 
                     document.body.getAttribute('data-theme') || 
                     localStorage.getItem('arduiblok_theme') || 
                     'light';
      var isDark = (docTheme === 'dark') || 
                   document.body.classList.contains('dark-theme') || 
                   document.documentElement.classList.contains('dark');

      if (isDark) {
        editorInstance.setTheme('ace/theme/tomorrow_night');
      } else {
        editorInstance.setTheme('ace/theme/chrome');
      }
    },

    /**
     * Format / Prettify indentasi kode C++
     */
    formatCode: function() {
      if (!editorInstance) return;
      var code = editorInstance.getValue();
      var lines = code.split('\n');
      var formatted = [];
      var indent = 0;
      var tab = '  ';

      for (var i = 0; i < lines.length; i++) {
        var line = lines[i].trim();

        if (line.length === 0) {
          formatted.push('');
          continue;
        }

        // Hitung penutupan kurung kurawal
        if (line.startsWith('}') || line.startsWith('};') || line.startsWith(')')) {
          indent = Math.max(0, indent - 1);
        }

        var indentStr = '';
        for (var j = 0; j < indent; j++) {
          indentStr += tab;
        }
        formatted.push(indentStr + line);

        // Hitung pembukaan kurung kurawal
        var openBraces = (line.match(/{/g) || []).length;
        var closeBraces = (line.match(/}/g) || []).length;
        indent += (openBraces - closeBraces);
        indent = Math.max(0, indent);
      }

      editorInstance.setValue(formatted.join('\n'), -1);
    },

    /**
     * Refresh ukuran editor saat container di-resize
     */
    resize: function() {
      if (editorInstance) {
        editorInstance.resize();
      }
    },

    /**
     * Fokus ke editor
     */
    focus: function() {
      if (editorInstance) {
        editorInstance.focus();
      }
    },

    /**
     * Terapkan hasil edit AI ke editor dan tandai baris yang ditambahkan.
     * addedRanges berisi { start, end } indeks baris 0-based (inklusif).
     * Edit baru ditolak selama hasil edit AI sebelumnya belum diterima/dibatalkan.
     * Mengembalikan { before, addedLines } atau null jika editor belum siap
     * atau masih ada hasil edit AI yang aktif.
     */
    applyAiEdit: function(newCode, addedRanges) {
      if (!editorInstance) return null;
      if (aiEditSnapshot) return null;
      var before = editorInstance.getValue();
      aiEditSnapshot = { before: before, markerIds: [] };
      editorInstance.setValue(String(newCode == null ? '' : newCode), -1);
      editorInstance.clearSelection();

      var Range = null;
      try { Range = ace.require('ace/range').Range; } catch (e) {
        try { Range = editorInstance.getSelectionRange().constructor; } catch (e2) {}
      }

      var session = editorInstance.getSession();
      var lineCount = session.getLength();
      var totalMarked = 0;
      var ranges = addedRanges || [];

      for (var i = 0; i < ranges.length; i++) {
        var r = ranges[i];
        if (!r) continue;
        var start = Math.max(0, Math.min(lineCount - 1, r.start | 0));
        var end = Math.max(0, Math.min(lineCount - 1, r.end | 0));
        if (end < start) continue;
        totalMarked += (end - start + 1);

        if (Range) {
          try {
            var markerId = session.addMarker(new Range(start, 0, end + 1, 0), 'ai-diff-added-line', 'fullLine');
            if (markerId !== undefined && markerId !== null) {
              aiEditSnapshot.markerIds.push(markerId);
            }
          } catch (e) {}
        }
      }

      return { before: before, addedLines: totalMarked };
    },

    /**
     * Batalkan hasil edit AI dan kembalikan kode ke kondisi sebelum edit.
     */
    revertAiEdit: function() {
      if (!aiEditSnapshot || !editorInstance) return false;
      clearAiEditMarks();
      var before = aiEditSnapshot.before;
      aiEditSnapshot = null;
      editorInstance.setValue(before, -1);
      editorInstance.clearSelection();
      return true;
    },

    /**
     * Terima hasil edit AI: hapus penanda diff dan jadikan kode saat ini sebagai kondisi baru.
     */
    acceptAiEdit: function() {
      if (!aiEditSnapshot) return false;
      clearAiEditMarks();
      aiEditSnapshot = null;
      return true;
    },

    /**
     * Cek apakah saat ini ada hasil edit AI yang menunggu keputusan terima/batal.
     */
    hasAiEdit: function() {
      return !!aiEditSnapshot;
    }
  };

  window.ArduiBlokEditor = ArduiBlokEditor;

})(window);
