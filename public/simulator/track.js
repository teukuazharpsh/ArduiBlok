/**
 * ArduiBlok — Offscreen Track Renderer & Lap Detector (public/simulator/track.js)
 * Renders tracks onto an offscreen canvas in millimeter scale and caches RGBA ImageData
 * for fast luminance sampling. Includes 5 built-in tracks + custom image support.
 */

(function(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ArduiBlokTrack = factory();
  }
})(typeof window !== 'undefined' ? window : globalThis, function() {
  'use strict';

  var DEFAULT_PX_PER_MM = 1; // 1 px = 1 mm

  var TRACK_PRESETS = {
    oval: {
      id: 'oval',
      name: 'Oval Standar',
      description: 'Lintasan oval klasik untuk kalibrasi dasar dan uji PID.',
      widthMm: 2200,
      heightMm: 1400,
      lineWidthMm: 20,
      startPose: { xMm: 1100, yMm: 1120, theta: 0 },
      finishLine: { xMm: 1100, yMm: 1120, halfLengthMm: 65, nx: 1, ny: 0 }
    },
    s_curve: {
      id: 's_curve',
      name: 'Kurva S (Slalom)',
      description: 'Lintasan berliku membentuk huruf S untuk menguji respons D (Derivative).',
      widthMm: 2400,
      heightMm: 1500,
      lineWidthMm: 20,
      startPose: { xMm: 1200, yMm: 1220, theta: 0 },
      finishLine: { xMm: 1200, yMm: 1220, halfLengthMm: 65, nx: 1, ny: 0 }
    },
    sharp_turns: {
      id: 'sharp_turns',
      name: 'Tikungan Tajam (90° & Hairpin)',
      description: 'Lintasan dengan sudut siku 90° dan tikungan tajam.',
      widthMm: 2400,
      heightMm: 1500,
      lineWidthMm: 20,
      startPose: { xMm: 1100, yMm: 1240, theta: 0 },
      finishLine: { xMm: 1100, yMm: 1240, halfLengthMm: 65, nx: 1, ny: 0 }
    },
    intersection: {
      id: 'intersection',
      name: 'Persimpangan (+ / X)',
      description: 'Lintasan angka 8 / persimpangan tegak lurus untuk menguji logika lintas.',
      widthMm: 2400,
      heightMm: 1500,
      lineWidthMm: 20,
      startPose: { xMm: 1200, yMm: 1220, theta: 0 },
      finishLine: { xMm: 1200, yMm: 1220, halfLengthMm: 65, nx: 1, ny: 0 }
    },
    dashed: {
      id: 'dashed',
      name: 'Garis Putus-Putus',
      description: 'Lintasan dengan segmen garis terputus untuk menguji ketahanan kontroler.',
      widthMm: 2200,
      heightMm: 1400,
      lineWidthMm: 20,
      startPose: { xMm: 1100, yMm: 1120, theta: 0 },
      finishLine: { xMm: 1100, yMm: 1120, halfLengthMm: 65, nx: 1, ny: 0 }
    }
  };

  /**
   * Bangun polyline (titik-titik [xMm, yMm]) untuk masing-masing lintasan bawaan.
   */
  function getTrackWaypoints(trackId) {
    if (trackId === 'oval') {
      var pts = [];
      var cx1 = 700, cx2 = 1500, cy = 700, r = 420;
      for (var a = Math.PI / 2; a <= (3 * Math.PI) / 2; a += 0.05) {
        pts.push([cx1 + r * Math.cos(a), cy + r * Math.sin(a)]);
      }
      for (var b = -Math.PI / 2; b <= Math.PI / 2; b += 0.05) {
        pts.push([cx2 + r * Math.cos(b), cy + r * Math.sin(b)]);
      }
      return { closed: true, dashed: false, points: pts };
    }

    if (trackId === 's_curve') {
      return {
        closed: true,
        dashed: false,
        points: sampleSmoothLoop([
          [550, 1220], [1200, 1220], [1850, 1220],
          [2050, 1000], [1900, 760], [1500, 820],
          [1250, 620], [1550, 400], [1900, 320],
          [1400, 240], [900, 320], [650, 560],
          [400, 420], [300, 760], [380, 1060]
        ], 18)
      };
    }

    if (trackId === 'sharp_turns') {
      return {
        closed: true,
        dashed: false,
        points: [
          [450, 1240], [1850, 1240], [1850, 880],
          [1350, 880], [1350, 580], [1950, 580],
          [1950, 260], [950, 260], [950, 620],
          [520, 280], [350, 650], [650, 850],
          [450, 1020]
        ]
      };
    }

    if (trackId === 'intersection') {
      // Angka 8 / persimpangan tegak lurus di tengah (1200, 750)
      return {
        closed: true,
        dashed: false,
        points: [
          [750, 1220], [1650, 1220], [1950, 1020], [1950, 750],
          [1200, 750], [450, 750], [450, 450], [750, 280],
          [1200, 280], [1200, 750], [1200, 1220]
        ]
      };
    }

    if (trackId === 'dashed') {
      var dpts = [];
      var dcx1 = 700, dcx2 = 1500, dcy = 700, dr = 420;
      for (var da = Math.PI / 2; da <= (3 * Math.PI) / 2; da += 0.05) {
        dpts.push([dcx1 + dr * Math.cos(da), dcy + dr * Math.sin(da)]);
      }
      for (var db = -Math.PI / 2; db <= Math.PI / 2; db += 0.05) {
        dpts.push([dcx2 + dr * Math.cos(db), dcy + dr * Math.sin(db)]);
      }
      return { closed: true, dashed: true, dashMm: 80, gapMm: 45, points: dpts };
    }

    return getTrackWaypoints('oval');
  }

  function sampleSmoothLoop(ctrl, subdivisions) {
    var out = [];
    var n = ctrl.length;
    for (var i = 0; i < n; i++) {
      var p0 = ctrl[(i - 1 + n) % n];
      var p1 = ctrl[i];
      var p2 = ctrl[(i + 1) % n];
      var p3 = ctrl[(i + 2) % n];
      for (var s = 0; s < subdivisions; s++) {
        var t = s / subdivisions;
        var t2 = t * t;
        var t3 = t2 * t;
        var x = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
        var y = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
        out.push([x, y]);
      }
    }
    return out;
  }

  /**
   * Software rasterizer fallback (dipakai di Node.js saat DOM canvas tidak tersedia).
   */
  function createSoftwareBuffer(widthPx, heightPx, bgRgb) {
    var data = new Uint8ClampedArray(widthPx * heightPx * 4);
    for (var i = 0; i < data.length; i += 4) {
      data[i] = bgRgb[0];
      data[i + 1] = bgRgb[1];
      data[i + 2] = bgRgb[2];
      data[i + 3] = 255;
    }
    return { width: widthPx, height: heightPx, data: data };
  }

  function drawSoftwareThickSegment(buf, x1, y1, x2, y2, radiusPx, rgb) {
    var minX = Math.max(0, Math.floor(Math.min(x1, x2) - radiusPx - 1));
    var maxX = Math.min(buf.width - 1, Math.ceil(Math.max(x1, x2) + radiusPx + 1));
    var minY = Math.max(0, Math.floor(Math.min(y1, y2) - radiusPx - 1));
    var maxY = Math.min(buf.height - 1, Math.ceil(Math.max(y1, y2) + radiusPx + 1));

    var dx = x2 - x1;
    var dy = y2 - y1;
    var lenSq = dx * dx + dy * dy;
    var rSq = radiusPx * radiusPx;

    for (var py = minY; py <= maxY; py++) {
      for (var px = minX; px <= maxX; px++) {
        var t = lenSq > 0 ? ((px - x1) * dx + (py - y1) * dy) / lenSq : 0;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        var projX = x1 + t * dx;
        var projY = y1 + t * dy;
        var distSq = (px - projX) * (px - projX) + (py - projY) * (py - projY);
        if (distSq <= rSq) {
          var idx = (py * buf.width + px) * 4;
          buf.data[idx] = rgb[0];
          buf.data[idx + 1] = rgb[1];
          buf.data[idx + 2] = rgb[2];
          buf.data[idx + 3] = 255;
        }
      }
    }
  }

  /**
   * Kelas TrackManager: menggambar lintasan luring, sampling luminans, & deteksi lap/finish.
   */
  function TrackManager(options) {
    var opts = options || {};
    this.pxPerMm = opts.pxPerMm || DEFAULT_PX_PER_MM;
    this.trackId = opts.trackId || 'oval';
    this.polarity = opts.polarity || 'dark_line'; // 'dark_line' | 'light_line'
    this.canvas = null;
    this.ctx = null;
    this.imageData = null;

    this.widthMm = 2200;
    this.heightMm = 1400;
    this.lineWidthMm = 20;
    this.startPose = { xMm: 1100, yMm: 1120, theta: 0 };
    this.finishLine = { xMm: 1100, yMm: 1120, halfLengthMm: 65, nx: 1, ny: 0 };
    this.finishPoint = { xMm: 1100, yMm: 1120, radiusMm: 60 };
    this._customImageSource = null;
    this._customDxfText = null;
    this._lastGeom = null;

    // State lap & finish
    this.lapCount = 0;
    this.currentLapStartMs = 0;
    this.lastLapMs = null;
    this.bestLapMs = null;
    this.finished = false;
    this.finishTimeMs = null;
    this._prevSide = null;
    this._leftFinishArea = false;
    this._lastCrossMs = -10000;

    this.loadPreset(this.trackId);
  }

  TrackManager.prototype.setPolarity = function(polarity) {
    var next = (polarity === 'light_line') ? 'light_line' : 'dark_line';
    if (this.polarity !== next) {
      this.polarity = next;
      if (this.trackId !== 'custom') {
        this.loadPreset(this.trackId);
      }
    }
  };

  TrackManager.prototype.loadPreset = function(trackId) {
    var preset = TRACK_PRESETS[trackId] || TRACK_PRESETS.oval;
    this.trackId = preset.id;
    this.widthMm = preset.widthMm;
    this.heightMm = preset.heightMm;
    this.lineWidthMm = preset.lineWidthMm;
    this.startPose = {
      xMm: preset.startPose.xMm,
      yMm: preset.startPose.yMm,
      theta: preset.startPose.theta
    };
    this.finishLine = {
      xMm: preset.finishLine.xMm,
      yMm: preset.finishLine.yMm,
      halfLengthMm: preset.finishLine.halfLengthMm,
      nx: preset.finishLine.nx,
      ny: preset.finishLine.ny
    };
    this.finishPoint = {
      xMm: preset.finishLine.xMm,
      yMm: preset.finishLine.yMm,
      radiusMm: 60
    };

    this.pxPerMm = DEFAULT_PX_PER_MM;
    this._customImageSource = null;
    this._customDxfText = null;
    var geom = getTrackWaypoints(this.trackId);
    this._lastGeom = geom;
    this._renderGeometry(geom);
    this.resetLapState(0);
    return preset;
  };

  TrackManager.prototype._renderGeometry = function(geom) {
    var wPx = Math.round(this.widthMm * this.pxPerMm);
    var hPx = Math.round(this.heightMm * this.pxPerMm);
    var bgColor = this.polarity === 'light_line' ? '#18181b' : '#f8fafc';
    var lineColor = this.polarity === 'light_line' ? '#f8fafc' : '#111827';
    var bgRgb = this.polarity === 'light_line' ? [24, 24, 27] : [248, 250, 252];
    var lineRgb = this.polarity === 'light_line' ? [248, 250, 252] : [17, 24, 39];

    if (typeof document !== 'undefined') {
      if (!this.canvas) {
        this.canvas = document.createElement('canvas');
      }
      this.canvas.width = wPx;
      this.canvas.height = hPx;
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      var ctx = this.ctx;

      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, wPx, hPx);

      ctx.strokeStyle = lineColor;
      ctx.lineWidth = this.lineWidthMm * this.pxPerMm;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (geom.dashed) {
        ctx.setLineDash([
          (geom.dashMm || 80) * this.pxPerMm,
          (geom.gapMm || 45) * this.pxPerMm
        ]);
      } else {
        ctx.setLineDash([]);
      }

      ctx.beginPath();
      for (var i = 0; i < geom.points.length; i++) {
        var px = geom.points[i][0] * this.pxPerMm;
        var py = geom.points[i][1] * this.pxPerMm;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      if (geom.closed) ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);

      this.imageData = ctx.getImageData(0, 0, wPx, hPx);
      return;
    }

    // Fallback Node.js (untuk uji unit tanpa DOM)
    var buf = createSoftwareBuffer(wPx, hPx, bgRgb);
    var rPx = (this.lineWidthMm * this.pxPerMm) * 0.5;
    var pts = geom.points;
    var count = geom.closed ? pts.length : pts.length - 1;
    var dashAccum = 0;
    var dashLen = (geom.dashMm || 80) * this.pxPerMm;
    var gapLen = (geom.gapMm || 45) * this.pxPerMm;
    var cycleLen = dashLen + gapLen;

    for (var s = 0; s < count; s++) {
      var pA = pts[s];
      var pB = pts[(s + 1) % pts.length];
      var ax = pA[0] * this.pxPerMm, ay = pA[1] * this.pxPerMm;
      var bx = pB[0] * this.pxPerMm, by = pB[1] * this.pxPerMm;
      var segLen = Math.hypot(bx - ax, by - ay);
      if (!geom.dashed) {
        drawSoftwareThickSegment(buf, ax, ay, bx, by, rPx, lineRgb);
      } else {
        var pos = 0;
        while (pos < segLen) {
          var mod = dashAccum % cycleLen;
          var inDash = mod < dashLen;
          var rem = inDash ? (dashLen - mod) : (cycleLen - mod);
          var stepLen = Math.min(rem, segLen - pos);
          if (inDash && stepLen > 0) {
            var t0 = pos / segLen;
            var t1 = (pos + stepLen) / segLen;
            drawSoftwareThickSegment(
              buf,
              ax + (bx - ax) * t0, ay + (by - ay) * t0,
              ax + (bx - ax) * t1, ay + (by - ay) * t1,
              rPx, lineRgb
            );
          }
          pos += stepLen;
          dashAccum += stepLen;
        }
      }
    }
    this.imageData = buf;
  };

  /**
   * Muat gambar lintasan kustom (HTMLImageElement / Canvas / ImageData)
   * dengan mempertahankan rasio aspek asli agar tidak gepeng.
   */
  TrackManager.prototype.loadCustomImage = function(imgOrCanvas, widthMm, heightMm) {
    this.trackId = 'custom';
    this._customImageSource = imgOrCanvas;
    this._customDxfText = null;
    this._lastGeom = null;
    var natW = imgOrCanvas.naturalWidth || imgOrCanvas.videoWidth || imgOrCanvas.width || 2200;
    var natH = imgOrCanvas.naturalHeight || imgOrCanvas.videoHeight || imgOrCanvas.height || 1400;

    if (widthMm && heightMm) {
      this.widthMm = widthMm;
      this.heightMm = heightMm;
    } else {
      // Pertahankan rasio aspek asli; jika terlalu kecil (<600px) atau terlalu besar (>4500px), skalakan proporsional ke sisi terpanjang 2400 mm
      var maxSide = Math.max(natW, natH);
      if (maxSide >= 600 && maxSide <= 4500) {
        this.widthMm = Math.round(natW);
        this.heightMm = Math.round(natH);
      } else {
        var scale = 2400 / Math.max(1, maxSide);
        this.widthMm = Math.max(200, Math.round(natW * scale));
        this.heightMm = Math.max(200, Math.round(natH * scale));
      }
    }

    this.pxPerMm = Math.min(1, 3600 / Math.max(1, this.widthMm, this.heightMm));
    var wPx = Math.max(100, Math.round(this.widthMm * this.pxPerMm));
    var hPx = Math.max(100, Math.round(this.heightMm * this.pxPerMm));

    if (typeof document !== 'undefined') {
      if (!this.canvas) this.canvas = document.createElement('canvas');
      this.canvas.width = wPx;
      this.canvas.height = hPx;
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      this.ctx.fillStyle = '#ffffff';
      this.ctx.fillRect(0, 0, wPx, hPx);
      this.ctx.drawImage(imgOrCanvas, 0, 0, wPx, hPx);
      this.imageData = this.ctx.getImageData(0, 0, wPx, hPx);
    }
    this.startPose = {
      xMm: Math.round(this.widthMm * 0.15),
      yMm: Math.round(this.heightMm * 0.5),
      theta: 0
    };
    this.finishPoint = {
      xMm: Math.round(this.widthMm * 0.85),
      yMm: Math.round(this.heightMm * 0.5),
      radiusMm: 60
    };
    this.finishLine = {
      xMm: this.finishPoint.xMm,
      yMm: this.finishPoint.yMm,
      halfLengthMm: 65,
      nx: 1,
      ny: 0
    };
    this.resetLapState(0);
    return { widthMm: this.widthMm, heightMm: this.heightMm, naturalWidth: natW, naturalHeight: natH };
  };

  /**
   * Skalakan ulang ukuran fisik track (mm) dengan rasio tertentu (dari kalibrasi titik A-B)
   * tanpa mengubah ukuran fisik robot. Posisi start & finish ikut diskalakan proporsional.
   */
  TrackManager.prototype.rescaleTrack = function(ratio) {
    var r = Number(ratio);
    if (!isFinite(r) || r <= 0.05 || r > 50) {
      throw new Error('Rasio skala tidak valid (harus antara 0.05 dan 50).');
    }

    var newW = Math.max(200, Math.round(this.widthMm * r));
    var newH = Math.max(200, Math.round(this.heightMm * r));
    var prevStart = {
      xMm: this.startPose.xMm * r,
      yMm: this.startPose.yMm * r,
      theta: this.startPose.theta
    };
    var prevFinish = {
      xMm: this.finishPoint.xMm * r,
      yMm: this.finishPoint.yMm * r,
      radiusMm: this.finishPoint.radiusMm
    };

    if (this.trackId === 'custom' && this._customImageSource) {
      this.loadCustomImage(this._customImageSource, newW, newH);
    } else if (this.trackId === 'custom_dxf' && this._customDxfPolys) {
      this.widthMm = newW;
      this.heightMm = newH;
      this.pxPerMm = Math.min(1, 3600 / Math.max(1, newW, newH));
      this._customDxfPolys = this._customDxfPolys.map(function(pl) {
        return {
          closed: pl.closed,
          points: pl.points.map(function(pt) { return [pt[0] * r, pt[1] * r]; })
        };
      });
      this._renderDxfPolys(this._customDxfPolys);
    } else {
      this.widthMm = newW;
      this.heightMm = newH;
      this.pxPerMm = Math.min(1, 3600 / Math.max(1, newW, newH));
      if (this._lastGeom) {
        // Skalakan titik geometri preset jika preset
        var scaledPts = this._lastGeom.points.map(function(pt) {
          return [pt[0] * r, pt[1] * r];
        });
        this._lastGeom = {
          closed: this._lastGeom.closed,
          dashed: this._lastGeom.dashed,
          dashMm: this._lastGeom.dashMm ? this._lastGeom.dashMm * r : undefined,
          gapMm: this._lastGeom.gapMm ? this._lastGeom.gapMm * r : undefined,
          points: scaledPts
        };
        this._renderGeometry(this._lastGeom);
      } else if (this.canvas && typeof document !== 'undefined') {
        // Fallback: salin kanvas lama ke ukuran pxPerMm baru
        var oldCanvas = this.canvas;
        var wPx = Math.max(100, Math.round(newW * this.pxPerMm));
        var hPx = Math.max(100, Math.round(newH * this.pxPerMm));
        var nextCanvas = document.createElement('canvas');
        nextCanvas.width = wPx;
        nextCanvas.height = hPx;
        var nCtx = nextCanvas.getContext('2d', { willReadFrequently: true });
        nCtx.drawImage(oldCanvas, 0, 0, wPx, hPx);
        this.canvas = nextCanvas;
        this.ctx = nCtx;
        this.imageData = nCtx.getImageData(0, 0, wPx, hPx);
      }
    }

    this.setStartPose(prevStart.xMm, prevStart.yMm, prevStart.theta, false);
    this.setFinishPoint(prevFinish.xMm, prevFinish.yMm, prevFinish.radiusMm);
    return { widthMm: this.widthMm, heightMm: this.heightMm, pxPerMm: this.pxPerMm };
  };

  /**
   * Atur posisi start secara manual pada lintasan (independen dari titik finish).
   */
  TrackManager.prototype.setStartPose = function(xMm, yMm, thetaRad, updateFinish) {
    this.startPose = {
      xMm: Math.max(20, Math.min(this.widthMm - 20, Number(xMm) || 0)),
      yMm: Math.max(20, Math.min(this.heightMm - 20, Number(yMm) || 0)),
      theta: Number(thetaRad) || 0
    };
    if (updateFinish === true) {
      this.finishLine = {
        xMm: this.startPose.xMm,
        yMm: this.startPose.yMm,
        halfLengthMm: 65,
        nx: Math.cos(this.startPose.theta),
        ny: Math.sin(this.startPose.theta)
      };
      this.finishPoint = {
        xMm: this.startPose.xMm,
        yMm: this.startPose.yMm,
        radiusMm: this.finishPoint ? this.finishPoint.radiusMm : 60
      };
    }
    this.resetLapState(0);
  };

  /**
   * Atur titik/penanda Finish secara manual pada lintasan.
   */
  TrackManager.prototype.setFinishPoint = function(xMm, yMm, radiusMm) {
    var rad = Math.max(20, Math.min(200, Number(radiusMm) || (this.finishPoint ? this.finishPoint.radiusMm : 60)));
    this.finishPoint = {
      xMm: Math.max(20, Math.min(this.widthMm - 20, Number(xMm) || 0)),
      yMm: Math.max(20, Math.min(this.heightMm - 20, Number(yMm) || 0)),
      radiusMm: rad
    };
    this.finishLine = {
      xMm: this.finishPoint.xMm,
      yMm: this.finishPoint.yMm,
      halfLengthMm: Math.max(40, rad),
      nx: Math.cos(this.startPose.theta || 0),
      ny: Math.sin(this.startPose.theta || 0)
    };
    this.resetLapState(0);
  };

  /**
   * Mengurai file ASCII DXF (LINE, LWPOLYLINE, POLYLINE/VERTEX, ARC, CIRCLE)
   * menjadi array polyline [[x, y], ...] dalam skala milimeter.
   */
  function parseDxfToPolylines(dxfText) {
    if (typeof dxfText !== 'string' || !dxfText.trim()) {
      throw new Error('Berkas DXF kosong.');
    }
    var rawLines = dxfText.split(/\r?\n/);
    var pairs = [];
    for (var i = 0; i + 1 < rawLines.length; i += 2) {
      pairs.push({
        code: parseInt(rawLines[i].trim(), 10),
        val: rawLines[i + 1].trim()
      });
    }

    var inEntities = false;
    var polylines = [];
    var curEntity = null;
    var curPoly = null;

    function flushEntity() {
      if (!curEntity) return;
      var t = curEntity.type;
      if (t === 'LINE' && curEntity.x1 !== undefined && curEntity.x2 !== undefined) {
        polylines.push({
          closed: false,
          points: [[curEntity.x1, curEntity.y1], [curEntity.x2, curEntity.y2]]
        });
      } else if (t === 'LWPOLYLINE' && curEntity.points.length >= 2) {
        polylines.push({
          closed: Boolean(curEntity.flags & 1),
          points: curEntity.points
        });
      } else if (t === 'CIRCLE' && curEntity.r > 0) {
        var cPts = [];
        for (var a = 0; a < 48; a++) {
          var ang = (a / 48) * Math.PI * 2;
          cPts.push([curEntity.cx + curEntity.r * Math.cos(ang), curEntity.cy + curEntity.r * Math.sin(ang)]);
        }
        polylines.push({ closed: true, points: cPts });
      } else if (t === 'ARC' && curEntity.r > 0) {
        var sDeg = curEntity.a0 || 0;
        var eDeg = curEntity.a1 || 360;
        if (eDeg <= sDeg) eDeg += 360;
        var steps = Math.max(8, Math.ceil((eDeg - sDeg) / 6));
        var aPts = [];
        for (var k = 0; k <= steps; k++) {
          var rad = ((sDeg + (eDeg - sDeg) * (k / steps)) * Math.PI) / 180;
          aPts.push([curEntity.cx + curEntity.r * Math.cos(rad), curEntity.cy + curEntity.r * Math.sin(rad)]);
        }
        polylines.push({ closed: false, points: aPts });
      }
      curEntity = null;
    }

    for (var p = 0; p < pairs.length; p++) {
      var code = pairs[p].code;
      var val = pairs[p].val;

      if (code === 0 && val === 'SECTION') {
        if (p + 1 < pairs.length && pairs[p + 1].code === 2 && pairs[p + 1].val === 'ENTITIES') {
          inEntities = true;
          p++;
        }
        continue;
      }
      if (!inEntities) continue;
      if (code === 0 && val === 'ENDSEC') {
        flushEntity();
        break;
      }

      if (code === 0) {
        if (val === 'VERTEX' && curPoly) {
          curEntity = { type: 'VERTEX', x: 0, y: 0 };
          continue;
        }
        if (val === 'SEQEND' && curPoly) {
          if (curEntity && curEntity.type === 'VERTEX') {
            curPoly.points.push([curEntity.x, curEntity.y]);
            curEntity = null;
          }
          if (curPoly.points.length >= 2) {
            polylines.push({ closed: curPoly.closed, points: curPoly.points });
          }
          curPoly = null;
          continue;
        }
        if (curEntity && curEntity.type === 'VERTEX' && curPoly) {
          curPoly.points.push([curEntity.x, curEntity.y]);
          curEntity = null;
        }
        flushEntity();
        if (val === 'POLYLINE') {
          curPoly = { closed: false, points: [] };
        } else if (val === 'LINE' || val === 'LWPOLYLINE' || val === 'CIRCLE' || val === 'ARC') {
          curEntity = { type: val, points: [], flags: 0, cx: 0, cy: 0, r: 0 };
        }
        continue;
      }

      if (curPoly && !curEntity && code === 70) {
        curPoly.closed = Boolean(parseInt(val, 10) & 1);
      }

      if (!curEntity) continue;
      var num = parseFloat(val);
      if (curEntity.type === 'LINE') {
        if (code === 10) curEntity.x1 = num;
        else if (code === 20) curEntity.y1 = num;
        else if (code === 11) curEntity.x2 = num;
        else if (code === 21) curEntity.y2 = num;
      } else if (curEntity.type === 'LWPOLYLINE') {
        if (code === 70) curEntity.flags = parseInt(val, 10) || 0;
        else if (code === 10) curEntity._pendingX = num;
        else if (code === 20 && curEntity._pendingX !== undefined) {
          curEntity.points.push([curEntity._pendingX, num]);
          curEntity._pendingX = undefined;
        }
      } else if (curEntity.type === 'VERTEX') {
        if (code === 10) curEntity.x = num;
        else if (code === 20) curEntity.y = num;
      } else if (curEntity.type === 'CIRCLE' || curEntity.type === 'ARC') {
        if (code === 10) curEntity.cx = num;
        else if (code === 20) curEntity.cy = num;
        else if (code === 40) curEntity.r = num;
        else if (code === 50) curEntity.a0 = num;
        else if (code === 51) curEntity.a1 = num;
      }
    }
    flushEntity();

    if (polylines.length === 0) {
      throw new Error('Tidak ditemukan entitas garis (LINE, LWPOLYLINE, POLYLINE, ARC, CIRCLE) pada berkas DXF.');
    }
    return polylines;
  }

  /**
   * Muat berkas DXF ke kanvas lintasan luring dengan skala milimeter otomatis.
   */
  TrackManager.prototype.loadDxf = function(dxfText, lineWidthMm) {
    var polylines = parseDxfToPolylines(dxfText);
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (var i = 0; i < polylines.length; i++) {
      var pts = polylines[i].points;
      for (var j = 0; j < pts.length; j++) {
        if (pts[j][0] < minX) minX = pts[j][0];
        if (pts[j][0] > maxX) maxX = pts[j][0];
        if (pts[j][1] < minY) minY = pts[j][1];
        if (pts[j][1] > maxY) maxY = pts[j][1];
      }
    }

    var spanX = Math.max(1, maxX - minX);
    var spanY = Math.max(1, maxY - minY);
    var marginMm = 150;
    var scale = 1;
    // Jika ukuran gambar terlalu kecil (<200, misal meter/cm) atau terlalu besar (>6000), skalakan agar muat di ~2200x1400 mm
    if (Math.max(spanX, spanY) < 200 || Math.max(spanX, spanY) > 6000) {
      scale = Math.min((2200 - 2 * marginMm) / spanX, (1400 - 2 * marginMm) / spanY);
    }

    var scaledPolys = [];
    for (var k = 0; k < polylines.length; k++) {
      var sPts = polylines[k].points.map(function(pt) {
        return [
          marginMm + (pt[0] - minX) * scale,
          marginMm + (maxY - pt[1]) * scale // balik sumbu Y dari CAD (+atas) ke kanvas (+bawah)
        ];
      });
      scaledPolys.push({ closed: polylines[k].closed, points: sPts });
    }

    this.trackId = 'custom_dxf';
    this._customImageSource = null;
    this._lastGeom = null;
    this._customDxfPolys = scaledPolys;
    this.widthMm = Math.max(400, Math.ceil(spanX * scale + 2 * marginMm));
    this.heightMm = Math.max(400, Math.ceil(spanY * scale + 2 * marginMm));
    this.pxPerMm = Math.min(1, 3600 / Math.max(1, this.widthMm, this.heightMm));
    this.lineWidthMm = lineWidthMm || 20;

    this._renderDxfPolys(scaledPolys);

    // Set startPose pada titik tengah segmen pertama DXF
    var first = scaledPolys[0].points;
    var mx = (first[0][0] + first[1][0]) * 0.5;
    var my = (first[0][1] + first[1][1]) * 0.5;
    var ang = Math.atan2(first[1][1] - first[0][1], first[1][0] - first[0][0]);
    this.setStartPose(mx, my, ang, true);
    return {
      widthMm: this.widthMm,
      heightMm: this.heightMm,
      entitiesCount: scaledPolys.length
    };
  };

  TrackManager.prototype._renderDxfPolys = function(polys) {
    var wPx = Math.max(100, Math.round(this.widthMm * this.pxPerMm));
    var hPx = Math.max(100, Math.round(this.heightMm * this.pxPerMm));
    var bgColor = this.polarity === 'light_line' ? '#18181b' : '#f8fafc';
    var lineColor = this.polarity === 'light_line' ? '#f8fafc' : '#111827';
    var bgRgb = this.polarity === 'light_line' ? [24, 24, 27] : [248, 250, 252];
    var lineRgb = this.polarity === 'light_line' ? [248, 250, 252] : [17, 24, 39];

    if (typeof document !== 'undefined') {
      if (!this.canvas) this.canvas = document.createElement('canvas');
      this.canvas.width = wPx;
      this.canvas.height = hPx;
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      this.ctx.fillStyle = bgColor;
      this.ctx.fillRect(0, 0, wPx, hPx);
      this.ctx.strokeStyle = lineColor;
      this.ctx.lineWidth = this.lineWidthMm * this.pxPerMm;
      this.ctx.lineCap = 'round';
      this.ctx.lineJoin = 'round';
      for (var pIdx = 0; pIdx < polys.length; pIdx++) {
        var sp = polys[pIdx];
        this.ctx.beginPath();
        for (var q = 0; q < sp.points.length; q++) {
          var px = sp.points[q][0] * this.pxPerMm;
          var py = sp.points[q][1] * this.pxPerMm;
          if (q === 0) this.ctx.moveTo(px, py);
          else this.ctx.lineTo(px, py);
        }
        if (sp.closed) this.ctx.closePath();
        this.ctx.stroke();
      }
      this.imageData = this.ctx.getImageData(0, 0, wPx, hPx);
    } else {
      var buf = createSoftwareBuffer(wPx, hPx, bgRgb);
      var rPx = (this.lineWidthMm * this.pxPerMm) * 0.5;
      for (var nIdx = 0; nIdx < polys.length; nIdx++) {
        var np = polys[nIdx];
        var cnt = np.closed ? np.points.length : np.points.length - 1;
        for (var sIdx = 0; sIdx < cnt; sIdx++) {
          var a = np.points[sIdx];
          var b = np.points[(sIdx + 1) % np.points.length];
          drawSoftwareThickSegment(buf, a[0] * this.pxPerMm, a[1] * this.pxPerMm, b[0] * this.pxPerMm, b[1] * this.pxPerMm, rPx, lineRgb);
        }
      }
      this.imageData = buf;
    }
  };

  /**
   * Hitung rata-rata luminans (0.0 = hitam, 1.0 = putih) dalam area bercak lingkaran.
   */
  TrackManager.prototype.sampleLuminanceAt = function(xMm, yMm, radiusMm) {
    if (!this.imageData) return 1.0;
    var img = this.imageData;
    var data = img.data;
    var w = img.width;
    var h = img.height;

    var cx = xMm * this.pxPerMm;
    var cy = yMm * this.pxPerMm;
    var rPx = Math.max(0.5, (radiusMm || 2) * this.pxPerMm);
    var rSq = rPx * rPx;

    var minX = Math.max(0, Math.floor(cx - rPx));
    var maxX = Math.min(w - 1, Math.ceil(cx + rPx));
    var minY = Math.max(0, Math.floor(cy - rPx));
    var maxY = Math.min(h - 1, Math.ceil(cy + rPx));

    if (minX > maxX || minY > maxY) {
      // Di luar batas kanvas -> latar belakang
      return this.polarity === 'light_line' ? 0.0 : 1.0;
    }

    var sumLum = 0;
    var count = 0;
    for (var py = minY; py <= maxY; py++) {
      var dy = py - cy;
      for (var px = minX; px <= maxX; px++) {
        var dx = px - cx;
        if (dx * dx + dy * dy <= rSq) {
          var idx = (py * w + px) * 4;
          var lum = (0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]) / 255;
          sumLum += lum;
          count++;
        }
      }
    }

    if (count === 0) {
      var ix = Math.max(0, Math.min(w - 1, Math.round(cx)));
      var iy = Math.max(0, Math.min(h - 1, Math.round(cy)));
      var iidx = (iy * w + ix) * 4;
      return (0.299 * data[iidx] + 0.587 * data[iidx + 1] + 0.114 * data[iidx + 2]) / 255;
    }

    return sumLum / count;
  };

  TrackManager.prototype.resetLapState = function(simTimeMs) {
    this.lapCount = 0;
    this.currentLapStartMs = simTimeMs || 0;
    this.lastLapMs = null;
    this.bestLapMs = null;
    this.finished = false;
    this.finishTimeMs = null;
    this._prevSide = null;
    this._leftFinishArea = false;
    this._lastCrossMs = -10000;
  };

  /**
   * Periksa apakah robot mencapai titik Finish (point-to-point) atau melewati garis finish (closed-loop).
   */
  TrackManager.prototype.updateLap = function(xMm, yMm, simTimeMs) {
    var fp = this.finishPoint || { xMm: this.finishLine.xMm, yMm: this.finishLine.yMm, radiusMm: 60 };
    var startToFinishDist = Math.hypot(fp.xMm - this.startPose.xMm, fp.yMm - this.startPose.yMm);
    var isPointToPoint = startToFinishDist > (fp.radiusMm + 40);
    var distToFinish = Math.hypot(xMm - fp.xMm, yMm - fp.yMm);

    var crossed = false;

    if (isPointToPoint) {
      // Mode Start -> Finish terpisah: catat waktu tempuh tepat saat robot masuk zona Finish
      if (!this.finished && distToFinish <= fp.radiusMm && simTimeMs > 50) {
        this.finished = true;
        this.finishTimeMs = simTimeMs - this.currentLapStartMs;
        this.lapCount += 1;
        this.lastLapMs = this.finishTimeMs;
        if (this.bestLapMs === null || this.finishTimeMs < this.bestLapMs) {
          this.bestLapMs = this.finishTimeMs;
        }
        crossed = true;
      }
    } else {
      // Mode lintasan tertutup (Start == Finish): harus menjauh lalu kembali melewati garis/zona Finish
      var fl = this.finishLine;
      if (fl) {
        var dx = xMm - fl.xMm;
        var dy = yMm - fl.yMm;
        var signedDist = dx * fl.nx + dy * fl.ny;
        var perpDist = Math.abs(-dx * fl.ny + dy * fl.nx);

        if (Math.abs(signedDist) > 120 && distToFinish > 120) {
          this._leftFinishArea = true;
        }

        if (this._prevSide !== null && this._prevSide < 0 && signedDist >= 0) {
          if (perpDist <= fl.halfLengthMm && this._leftFinishArea && (simTimeMs - this._lastCrossMs > 1500)) {
            crossed = true;
            this._lastCrossMs = simTimeMs;
            this._leftFinishArea = false;
            this.lapCount += 1;
            var lapTime = simTimeMs - this.currentLapStartMs;
            if (lapTime > 0) {
              this.finished = true;
              this.finishTimeMs = lapTime;
              this.lastLapMs = lapTime;
              if (this.bestLapMs === null || lapTime < this.bestLapMs) {
                this.bestLapMs = lapTime;
              }
            }
            this.currentLapStartMs = simTimeMs;
          }
        }
        this._prevSide = signedDist;
      }
    }

    var info = this.getLapInfo(simTimeMs);
    info.justCompletedLap = crossed;
    info.isPointToPoint = isPointToPoint;
    return info;
  };

  TrackManager.prototype.getLapInfo = function(simTimeMs) {
    return {
      lapCount: this.lapCount,
      currentLapMs: Math.max(0, (simTimeMs || 0) - this.currentLapStartMs),
      lastLapMs: this.lastLapMs,
      bestLapMs: this.bestLapMs,
      finished: this.finished,
      finishTimeMs: this.finishTimeMs
    };
  };

  return {
    TRACK_PRESETS: TRACK_PRESETS,
    getTrackWaypoints: getTrackWaypoints,
    parseDxfToPolylines: parseDxfToPolylines,
    TrackManager: TrackManager
  };
});
