/**
 * ArduiBlok — Custom Robot Designer (public/simulator/robot_designer.js)
 * Floating visual editor for uploading a custom top-down robot .PNG,
 * placing Left/Right wheels (axle & trackWidthMm), individual or array sensors,
 * and LED D13, then rendering the sprite in the simulator.
 */

(function(root) {
  'use strict';

  var STORAGE_KEY = 'arduiblok_sim_custom_robot';
  var activeTool = 'wheel_l'; // 'wheel_l' | 'wheel_r' | 'sensor' | 'led'
  var draggingTarget = null; // { kind: 'wheel_l' | 'wheel_r' | 'led' | 'sensor', index?: number }
  var spriteImg = null;
  var spriteImgSrc = '';
  var onApplyCallback = null;

  function buildArraySensors(count, spacingMm, forwardFromAxleMm, axleX, axleY) {
    var list = [];
    var half = (count - 1) * 0.5;
    for (var i = 0; i < count; i++) {
      list.push({
        xMm: Math.round((axleX + forwardFromAxleMm) * 10) / 10,
        yMm: Math.round((axleY + (i - half) * spacingMm) * 10) / 10
      });
    }
    return list;
  }

  function getDefaultDesign() {
    var d = {
      enabled: false,
      imageDataUrl: '',
      imageRotationDeg: 0,
      physicalLengthMm: 170,
      aspectRatio: 0.78, // height / length setelah rotasi
      wheelL: { xMm: -20, yMm: -67.5 },
      wheelR: { xMm: -20, yMm: 67.5 },
      ledPos: { xMm: -35, yMm: 0 },
      sensorMode: 'array', // 'array' | 'free'
      sensorCount: 5,
      sensorSpacingMm: 14,
      sensorForwardMm: 75,
      sensors: []
    };
    d.sensors = buildArraySensors(5, 14, 75, -20, 0);
    return d;
  }

  function loadDesign() {
    var base = getDefaultDesign();
    if (typeof localStorage === 'undefined') return base;
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return base;
      var p = JSON.parse(raw);
      if (!p || typeof p !== 'object') return base;
      base.enabled = Boolean(p.enabled);
      if (typeof p.imageDataUrl === 'string') base.imageDataUrl = p.imageDataUrl;
      if ([0, 90, 180, 270].indexOf(Number(p.imageRotationDeg)) !== -1) {
        base.imageRotationDeg = Number(p.imageRotationDeg);
      }
      if (isFinite(Number(p.physicalLengthMm)) && Number(p.physicalLengthMm) >= 40) {
        base.physicalLengthMm = Number(p.physicalLengthMm);
      }
      if (isFinite(Number(p.aspectRatio)) && Number(p.aspectRatio) > 0.1) {
        base.aspectRatio = Number(p.aspectRatio);
      }
      if (p.wheelL && isFinite(p.wheelL.xMm) && isFinite(p.wheelL.yMm)) {
        base.wheelL = { xMm: Number(p.wheelL.xMm), yMm: Number(p.wheelL.yMm) };
      }
      if (p.wheelR && isFinite(p.wheelR.xMm) && isFinite(p.wheelR.yMm)) {
        base.wheelR = { xMm: Number(p.wheelR.xMm), yMm: Number(p.wheelR.yMm) };
      }
      if (p.ledPos && isFinite(p.ledPos.xMm) && isFinite(p.ledPos.yMm)) {
        base.ledPos = { xMm: Number(p.ledPos.xMm), yMm: Number(p.ledPos.yMm) };
      }
      if (p.sensorMode === 'free' || p.sensorMode === 'array') {
        base.sensorMode = p.sensorMode;
      }
      if (isFinite(Number(p.sensorCount))) {
        base.sensorCount = Math.max(1, Math.min(16, Math.round(Number(p.sensorCount))));
      }
      if (isFinite(Number(p.sensorSpacingMm))) {
        base.sensorSpacingMm = Math.max(2, Number(p.sensorSpacingMm));
      }
      if (isFinite(Number(p.sensorForwardMm))) {
        base.sensorForwardMm = Number(p.sensorForwardMm);
      }
      if (Array.isArray(p.sensors) && p.sensors.length > 0) {
        base.sensors = p.sensors.slice(0, 16).map(function(s) {
          return { xMm: Number(s.xMm) || 0, yMm: Number(s.yMm) || 0 };
        });
      }
    } catch (e) {}
    return base;
  }

  function saveDesign(d) {
    if (typeof localStorage === 'undefined') return false;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(d));
      return true;
    } catch (e) {
      return false;
    }
  }

  var design = loadDesign();

  function ensureSpriteLoaded() {
    if (!design.imageDataUrl) {
      spriteImg = null;
      spriteImgSrc = '';
      return;
    }
    if (spriteImgSrc !== design.imageDataUrl) {
      spriteImgSrc = design.imageDataUrl;
      spriteImg = new Image();
      spriteImg.onload = function() {
        renderEditorCanvas();
      };
      spriteImg.src = spriteImgSrc;
    }
  }

  function getAxleCenter(d) {
    var ref = d || design;
    return {
      xMm: (ref.wheelL.xMm + ref.wheelR.xMm) * 0.5,
      yMm: (ref.wheelL.yMm + ref.wheelR.yMm) * 0.5
    };
  }

  function getTrackWidthMm(d) {
    var ref = d || design;
    return Math.max(20, Math.round(Math.hypot(ref.wheelR.xMm - ref.wheelL.xMm, ref.wheelR.yMm - ref.wheelL.yMm)));
  }

  function getSensorOffsetsFromAxle(d) {
    var ref = d || design;
    var axle = getAxleCenter(ref);
    return ref.sensors.map(function(s) {
      return {
        dxMm: Math.round((s.xMm - axle.xMm) * 10) / 10,
        dyMm: Math.round((s.yMm - axle.yMm) * 10) / 10
      };
    });
  }

  function getEffectiveAspect(d) {
    var ref = d || design;
    if (spriteImg && spriteImg.naturalWidth && spriteImg.naturalHeight) {
      var rot = ref.imageRotationDeg || 0;
      if (rot === 90 || rot === 270) {
        return spriteImg.naturalWidth / spriteImg.naturalHeight;
      }
      return spriteImg.naturalHeight / spriteImg.naturalWidth;
    }
    return ref.aspectRatio || 0.78;
  }

  /**
   * Gambar robot kustom pada kanvas Simulator di pose (xMm, yMm, theta).
   */
  function drawCustomRobot(ctx, xMm, yMm, theta, ledOn) {
    ensureSpriteLoaded();
    var axle = getAxleCenter(design);
    var lenMm = design.physicalLengthMm || 170;
    var widMm = lenMm * getEffectiveAspect(design);

    ctx.save();
    ctx.translate(xMm, yMm);
    ctx.rotate(theta);

    // Gambar sprite PNG jika ada, dengan poros roda sebagai titik tumpu (0, 0)
    ctx.save();
    ctx.translate(-axle.xMm, -axle.yMm);
    if (spriteImg && spriteImg.complete && spriteImg.naturalWidth > 0) {
      var rotRad = ((design.imageRotationDeg || 0) * Math.PI) / 180;
      ctx.rotate(rotRad);
      var drawW = (design.imageRotationDeg === 90 || design.imageRotationDeg === 270) ? widMm : lenMm;
      var drawH = (design.imageRotationDeg === 90 || design.imageRotationDeg === 270) ? lenMm : widMm;
      ctx.drawImage(spriteImg, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    } else {
      ctx.fillStyle = 'rgba(0, 135, 138, 0.85)';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(-lenMm * 0.5, -widMm * 0.5, lenMm, widMm, 12);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    // Indikator LED D13 virtual relatif terhadap poros roda
    var lx = design.ledPos.xMm - axle.xMm;
    var ly = design.ledPos.yMm - axle.yMm;
    ctx.fillStyle = ledOn ? '#facc15' : '#475569';
    ctx.beginPath();
    ctx.arc(lx, ly, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.restore();
  }

  // ── Editor Canvas Rendering & Interaction ─────────────────
  var editorTransform = { scale: 1.5, cx: 220, cy: 170 };

  function renderEditorCanvas() {
    var canvas = document.getElementById('robotDesignerCanvas');
    if (!canvas) return;
    ensureSpriteLoaded();

    var parent = canvas.parentElement;
    if (parent && parent.clientWidth > 50 && parent.clientHeight > 50) {
      if (canvas.width !== parent.clientWidth || canvas.height !== parent.clientHeight) {
        canvas.width = parent.clientWidth;
        canvas.height = parent.clientHeight;
      }
    }

    var cw = canvas.width;
    var ch = canvas.height;
    var ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, cw, ch);

    var lenMm = design.physicalLengthMm || 170;
    var widMm = lenMm * getEffectiveAspect(design);
    var viewSpanMm = Math.max(lenMm + 110, widMm + 110, 260);
    var scale = Math.min(cw / viewSpanMm, ch / viewSpanMm);
    var cx = cw * 0.5;
    var cy = ch * 0.5;
    editorTransform = { scale: scale, cx: cx, cy: cy };

    // Grid latar 20 mm
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    var stepPx = 20 * scale;
    for (var gx = cx % stepPx; gx < cw; gx += stepPx) {
      ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, ch); ctx.stroke();
    }
    for (var gy = cy % stepPx; gy < ch; gy += stepPx) {
      ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(cw, gy); ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);

    // Gambar PNG robot atau placeholder bodi
    if (spriteImg && spriteImg.complete && spriteImg.naturalWidth > 0) {
      ctx.save();
      var rotRad = ((design.imageRotationDeg || 0) * Math.PI) / 180;
      ctx.rotate(rotRad);
      var drawW = (design.imageRotationDeg === 90 || design.imageRotationDeg === 270) ? widMm : lenMm;
      var drawH = (design.imageRotationDeg === 90 || design.imageRotationDeg === 270) ? lenMm : widMm;
      ctx.drawImage(spriteImg, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
      ctx.restore();
    } else {
      ctx.fillStyle = 'rgba(0, 135, 138, 0.2)';
      ctx.strokeStyle = '#0ea5e9';
      ctx.lineWidth = 2 / scale;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(-lenMm * 0.5, -widMm * 0.5, lenMm, widMm);
      ctx.setLineDash([]);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '12px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Upload gambar .PNG tampak atas', 0, -6);
      ctx.fillText('(Arah depan menghadap KANAN →)', 0, 12);
    }

    // Garis poros roda L <-> R dan panah arah depan
    var axle = getAxleCenter(design);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.5 / scale;
    ctx.beginPath();
    ctx.moveTo(design.wheelL.xMm, design.wheelL.yMm);
    ctx.lineTo(design.wheelR.xMm, design.wheelR.yMm);
    ctx.stroke();

    // Panah depan dari poros roda
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.7)';
    ctx.beginPath();
    ctx.moveTo(axle.xMm, axle.yMm);
    ctx.lineTo(axle.xMm + 45, axle.yMm);
    ctx.stroke();

    // Penanda Roda L dan R
    [
      { pt: design.wheelL, label: 'L', color: '#0284c7' },
      { pt: design.wheelR, label: 'R', color: '#0284c7' }
    ].forEach(function(w) {
      ctx.fillStyle = w.color;
      ctx.beginPath();
      ctx.arc(w.pt.xMm, w.pt.yMm, 9 / scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 2 / scale;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold ' + Math.round(10 / scale) + 'px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(w.label, w.pt.xMm, w.pt.yMm);
    });

    // Penanda Sensor S0..Sn
    for (var i = 0; i < design.sensors.length; i++) {
      var s = design.sensors[i];
      ctx.fillStyle = '#22c55e';
      ctx.beginPath();
      ctx.arc(s.xMm, s.yMm, 6 / scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 1.5 / scale;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.fillStyle = '#dcfce7';
      ctx.font = 'bold ' + Math.round(9 / scale) + 'px Inter, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('S' + i, s.xMm + 8 / scale, s.yMm);
    }

    // Penanda LED D13
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.arc(design.ledPos.xMm, design.ledPos.yMm, 6 / scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 1.5 / scale;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.restore();

    var elStats = document.getElementById('rdComputedStats');
    if (elStats) {
      elStats.textContent = 'Lebar Roda W: ' + getTrackWidthMm(design) + ' mm | Sensor: ' + design.sensors.length + ' titik';
    }
  }

  function clientToLocalMm(clientX, clientY) {
    var canvas = document.getElementById('robotDesignerCanvas');
    var rect = canvas.getBoundingClientRect();
    return {
      xMm: (clientX - rect.left - editorTransform.cx) / editorTransform.scale,
      yMm: (clientY - rect.top - editorTransform.cy) / editorTransform.scale
    };
  }

  function syncDesignerInputs() {
    var elUse = document.getElementById('rdUseCustom');
    var elLen = document.getElementById('rdLengthMm');
    var elMode = document.getElementById('rdSensorMode');
    var elCount = document.getElementById('rdSensorCount');
    var elSpace = document.getElementById('rdSensorSpacing');
    if (elUse) elUse.checked = design.enabled;
    if (elLen) elLen.value = design.physicalLengthMm;
    if (elMode) elMode.value = design.sensorMode;
    if (elCount) elCount.value = design.sensorCount;
    if (elSpace) elSpace.value = design.sensorSpacingMm;
  }

  function rebuildArrayFromInputs() {
    var axle = getAxleCenter(design);
    design.sensors = buildArraySensors(
      design.sensorCount,
      design.sensorSpacingMm,
      design.sensorForwardMm,
      axle.xMm,
      axle.yMm
    );
  }

  function bindDesignerEvents() {
    var btnOpen = document.getElementById('btnSimOpenRobotDesigner');
    var btnClose = document.getElementById('btnCloseRobotDesignerModal');
    var modal = document.getElementById('robotDesignerModal');
    var canvas = document.getElementById('robotDesignerCanvas');

    if (btnOpen && modal) {
      btnOpen.addEventListener('click', function() {
        syncDesignerInputs();
        modal.classList.remove('hidden');
        renderEditorCanvas();
      });
    }
    if (btnClose && modal) {
      btnClose.addEventListener('click', function() {
        modal.classList.add('hidden');
      });
    }

    // Tool selector
    document.querySelectorAll('.rd-tool-btn').forEach(function(btn) {
      btn.addEventListener('click', function() {
        activeTool = btn.getAttribute('data-rd-tool') || 'wheel_l';
        document.querySelectorAll('.rd-tool-btn').forEach(function(b) { b.classList.remove('active'); });
        btn.classList.add('active');
      });
    });

    // Upload PNG (kompresi maksimal 480px agar muat di localStorage)
    var fileInput = document.getElementById('rdUploadPng');
    if (fileInput) {
      fileInput.addEventListener('change', function(e) {
        var f = e.target.files && e.target.files[0];
        if (!f) return;
        var reader = new FileReader();
        reader.onload = function(ev) {
          var img = new Image();
          img.onload = function() {
            var maxDim = 480;
            var sc = Math.min(1, maxDim / Math.max(img.width, img.height));
            var c = document.createElement('canvas');
            c.width = Math.max(16, Math.round(img.width * sc));
            c.height = Math.max(16, Math.round(img.height * sc));
            c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
            design.imageDataUrl = c.toDataURL('image/png');
            design.imageRotationDeg = 0;
            design.aspectRatio = img.height / Math.max(1, img.width);
            design.enabled = true;
            syncDesignerInputs();
            renderEditorCanvas();
          };
          img.src = ev.target.result;
        };
        reader.readAsDataURL(f);
      });
    }

    var btnRotate = document.getElementById('rdRotate90');
    if (btnRotate) {
      btnRotate.addEventListener('click', function() {
        design.imageRotationDeg = ((design.imageRotationDeg || 0) + 90) % 360;
        renderEditorCanvas();
      });
    }

    var elLen = document.getElementById('rdLengthMm');
    if (elLen) {
      elLen.addEventListener('change', function() {
        design.physicalLengthMm = Math.max(50, Math.min(600, parseFloat(elLen.value) || 170));
        renderEditorCanvas();
      });
    }

    var elMode = document.getElementById('rdSensorMode');
    var elCount = document.getElementById('rdSensorCount');
    var elSpace = document.getElementById('rdSensorSpacing');
    if (elMode) {
      elMode.addEventListener('change', function() {
        design.sensorMode = elMode.value === 'free' ? 'free' : 'array';
        if (design.sensorMode === 'array') rebuildArrayFromInputs();
        renderEditorCanvas();
      });
    }
    if (elCount) {
      elCount.addEventListener('change', function() {
        design.sensorCount = Math.max(1, Math.min(16, parseInt(elCount.value, 10) || 5));
        rebuildArrayFromInputs();
        renderEditorCanvas();
      });
    }
    if (elSpace) {
      elSpace.addEventListener('change', function() {
        design.sensorSpacingMm = Math.max(2, parseFloat(elSpace.value) || 14);
        if (design.sensorMode === 'array') rebuildArrayFromInputs();
        renderEditorCanvas();
      });
    }

    var elUse = document.getElementById('rdUseCustom');
    if (elUse) {
      elUse.addEventListener('change', function() {
        design.enabled = elUse.checked;
      });
    }

    var btnSave = document.getElementById('rdSaveApply');
    if (btnSave) {
      btnSave.addEventListener('click', function() {
        saveDesign(design);
        if (typeof onApplyCallback === 'function') {
          onApplyCallback(getApplyPayload());
        }
        if (modal) modal.classList.add('hidden');
      });
    }

    var btnReset = document.getElementById('rdResetDefault');
    if (btnReset) {
      btnReset.addEventListener('click', function() {
        design = getDefaultDesign();
        saveDesign(design);
        syncDesignerInputs();
        renderEditorCanvas();
        if (typeof onApplyCallback === 'function') {
          onApplyCallback(getApplyPayload());
        }
      });
    }

    // Drag interaktif pada kanvas editor (mouse & sentuh)
    if (canvas) {
      var pickTarget = function(pt) {
        if (activeTool === 'wheel_l') return { kind: 'wheel_l' };
        if (activeTool === 'wheel_r') return { kind: 'wheel_r' };
        if (activeTool === 'led') return { kind: 'led' };
        if (activeTool === 'sensor') {
          if (design.sensorMode === 'free') {
            var bestIdx = 0;
            var bestDist = Infinity;
            for (var i = 0; i < design.sensors.length; i++) {
              var d = Math.hypot(pt.xMm - design.sensors[i].xMm, pt.yMm - design.sensors[i].yMm);
              if (d < bestDist) { bestDist = d; bestIdx = i; }
            }
            return { kind: 'sensor_single', index: bestIdx };
          }
          return { kind: 'sensor_array' };
        }
        return null;
      };

      var applyDrag = function(pt) {
        if (!draggingTarget) return;
        var rx = Math.round(pt.xMm * 10) / 10;
        var ry = Math.round(pt.yMm * 10) / 10;
        if (draggingTarget.kind === 'wheel_l') design.wheelL = { xMm: rx, yMm: ry };
        else if (draggingTarget.kind === 'wheel_r') design.wheelR = { xMm: rx, yMm: ry };
        else if (draggingTarget.kind === 'led') design.ledPos = { xMm: rx, yMm: ry };
        else if (draggingTarget.kind === 'sensor_single') {
          design.sensors[draggingTarget.index] = { xMm: rx, yMm: ry };
        } else if (draggingTarget.kind === 'sensor_array') {
          var axle = getAxleCenter(design);
          design.sensorForwardMm = Math.round(rx - axle.xMm);
          design.sensors = buildArraySensors(
            design.sensorCount,
            design.sensorSpacingMm,
            design.sensorForwardMm,
            axle.xMm,
            ry
          );
        }
        renderEditorCanvas();
      };

      canvas.addEventListener('mousedown', function(e) {
        var pt = clientToLocalMm(e.clientX, e.clientY);
        draggingTarget = pickTarget(pt);
        applyDrag(pt);
      });
      window.addEventListener('mousemove', function(e) {
        if (!draggingTarget) return;
        applyDrag(clientToLocalMm(e.clientX, e.clientY));
      });
      window.addEventListener('mouseup', function() { draggingTarget = null; });

      canvas.addEventListener('touchstart', function(e) {
        if (!e.touches || e.touches.length !== 1) return;
        e.preventDefault();
        var pt = clientToLocalMm(e.touches[0].clientX, e.touches[0].clientY);
        draggingTarget = pickTarget(pt);
        applyDrag(pt);
      }, { passive: false });
      canvas.addEventListener('touchmove', function(e) {
        if (!draggingTarget || !e.touches || e.touches.length !== 1) return;
        e.preventDefault();
        applyDrag(clientToLocalMm(e.touches[0].clientX, e.touches[0].clientY));
      }, { passive: false });
      window.addEventListener('touchend', function() { draggingTarget = null; });
    }
  }

  function getApplyPayload() {
    return {
      enabled: design.enabled,
      trackWidthMm: getTrackWidthMm(design),
      sensorCount: design.sensors.length,
      sensorSpacingMm: design.sensorSpacingMm,
      sensorOffsets: getSensorOffsetsFromAxle(design)
    };
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bindDesignerEvents);
    } else {
      bindDesignerEvents();
    }
  }

  root.ArduiBlokRobotDesigner = {
    isEnabled: function() { return Boolean(design.enabled); },
    getDesign: function() { return design; },
    getTrackWidthMm: function() { return getTrackWidthMm(design); },
    getSensorOffsetsFromAxle: function() { return getSensorOffsetsFromAxle(design); },
    getApplyPayload: getApplyPayload,
    setOnApply: function(cb) { onApplyCallback = cb; },
    drawCustomRobot: drawCustomRobot,
    renderEditorCanvas: renderEditorCanvas
  };
})(typeof window !== 'undefined' ? window : globalThis);
