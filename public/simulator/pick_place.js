/**
 * ArduiBlok — Line Follower Pick & Place Engine (public/simulator/pick_place.js)
 * Manages Boxes, Drop Zone, Front IR Object Sensor, and Animated Servo Gripper.
 */

(function(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ArduiBlokPickPlace = factory();
  }
})(typeof window !== 'undefined' ? window : globalThis, function() {
  'use strict';

  var STORAGE_KEY = 'arduiblok_sim_pick_place';

  function getDefaultConfig() {
    return {
      irRangeMm: 85,
      irOffsetMm: 80,
      gripperOffsetMm: 95,
      openThresholdDeg: 35,
      closeThresholdDeg: 65,
      boxSizeMm: 40
    };
  }

  function PickPlaceManager(cfg) {
    this.config = Object.assign(getDefaultConfig(), cfg || {});
    this.boxes = [];
    this.dropZones = [];
    this.grippedBoxId = null;
    this.irDetected = false;
    this.targetServoAngle = 0;
    this.visualGripperAngle = 0;
    this.boxesInDropZone = 0;
    this._nextBoxId = 1;
    this._nextDropZoneId = 1;
    this.activeBoxId = null;
    this.activeDropZoneId = null;
    this.addBox(1450, 1120);
    this.addDropZone(1500, 950, 65);
  }

  PickPlaceManager.prototype.setConfig = function(newCfg) {
    if (!newCfg || typeof newCfg !== 'object') return;
    for (var k in newCfg) {
      if (Object.prototype.hasOwnProperty.call(this.config, k)) {
        var n = Number(newCfg[k]);
        if (isFinite(n)) this.config[k] = n;
      }
    }
  };

  PickPlaceManager.prototype.addBox = function(xMm, yMm) {
    var box = {
      id: this._nextBoxId++,
      homeXMm: Number(xMm) || 1450,
      homeYMm: Number(yMm) || 1120,
      xMm: Number(xMm) || 1450,
      yMm: Number(yMm) || 1120,
      theta: 0,
      sizeMm: this.config.boxSizeMm || 40,
      state: 'idle' // 'idle' | 'gripped' | 'placed'
    };
    this.boxes.push(box);
    this.activeBoxId = box.id;
    return box;
  };

  PickPlaceManager.prototype.addDropZone = function(xMm, yMm, radiusMm) {
    var dz = {
      id: this._nextDropZoneId++,
      xMm: Number(xMm) || 1500,
      yMm: Number(yMm) || 950,
      radiusMm: Math.max(30, Number(radiusMm) || 65),
      occupiedCount: 0
    };
    this.dropZones.push(dz);
    this.activeDropZoneId = dz.id;
    return dz;
  };

  PickPlaceManager.prototype.setBoxPos = function(boxId, xMm, yMm) {
    var b = null;
    for (var i = 0; i < this.boxes.length; i++) {
      if (this.boxes[i].id === boxId) {
        b = this.boxes[i];
        break;
      }
    }
    if (!b && this.boxes.length > 0) b = this.boxes[0];
    if (!b) {
      this.addBox(xMm, yMm);
      return;
    }
    b.homeXMm = Number(xMm) || 0;
    b.homeYMm = Number(yMm) || 0;
    b.xMm = b.homeXMm;
    b.yMm = b.homeYMm;
    b.theta = 0;
    b.state = 'idle';
    if (this.grippedBoxId === b.id) this.grippedBoxId = null;
    this.activeBoxId = b.id;
  };

  PickPlaceManager.prototype.setPrimaryBoxPos = function(xMm, yMm) {
    var targetId = this.activeBoxId || (this.boxes[0] ? this.boxes[0].id : null);
    if (targetId === null) {
      this.addBox(xMm, yMm);
      return;
    }
    this.setBoxPos(targetId, xMm, yMm);
  };

  PickPlaceManager.prototype.setDropZonePos = function(dzId, xMm, yMm, radiusMm) {
    var dz = null;
    for (var i = 0; i < this.dropZones.length; i++) {
      if (this.dropZones[i].id === dzId) {
        dz = this.dropZones[i];
        break;
      }
    }
    if (!dz && this.dropZones.length > 0) dz = this.dropZones[0];
    if (!dz) {
      this.addDropZone(xMm, yMm, radiusMm);
      return;
    }
    dz.xMm = Number(xMm) || 0;
    dz.yMm = Number(yMm) || 0;
    if (radiusMm !== undefined) dz.radiusMm = Math.max(30, Number(radiusMm) || 65);
    this.activeDropZoneId = dz.id;
  };

  PickPlaceManager.prototype.setDropZone = function(xMm, yMm, radiusMm) {
    var targetId = this.activeDropZoneId || (this.dropZones[0] ? this.dropZones[0].id : null);
    if (targetId === null) {
      this.addDropZone(xMm, yMm, radiusMm);
      return;
    }
    this.setDropZonePos(targetId, xMm, yMm, radiusMm);
  };

  PickPlaceManager.prototype.findNearestBox = function(xMm, yMm, maxDistMm) {
    var best = null;
    var bestD = maxDistMm || Infinity;
    for (var i = 0; i < this.boxes.length; i++) {
      var d = Math.hypot(this.boxes[i].xMm - xMm, this.boxes[i].yMm - yMm);
      if (d <= bestD) {
        bestD = d;
        best = this.boxes[i];
      }
    }
    return best;
  };

  PickPlaceManager.prototype.findNearestDropZone = function(xMm, yMm, extraMarginMm) {
    var best = null;
    var bestD = Infinity;
    var margin = extraMarginMm || 25;
    for (var i = 0; i < this.dropZones.length; i++) {
      var dz = this.dropZones[i];
      var d = Math.hypot(dz.xMm - xMm, dz.yMm - yMm);
      if (d <= dz.radiusMm + margin && d < bestD) {
        bestD = d;
        best = dz;
      }
    }
    return best;
  };

  PickPlaceManager.prototype.removeBox = function(boxId) {
    if (this.boxes.length <= 1) return false;
    var idx = this.boxes.findIndex(function(b) { return b.id === boxId; });
    if (idx < 0) idx = this.boxes.length - 1;
    var removed = this.boxes.splice(idx, 1)[0];
    if (removed && this.grippedBoxId === removed.id) this.grippedBoxId = null;
    this.activeBoxId = this.boxes[Math.max(0, idx - 1)].id;
    return true;
  };

  PickPlaceManager.prototype.removeDropZone = function(dzId) {
    if (this.dropZones.length <= 1) return false;
    var idx = this.dropZones.findIndex(function(dz) { return dz.id === dzId; });
    if (idx < 0) idx = this.dropZones.length - 1;
    this.dropZones.splice(idx, 1);
    this.activeDropZoneId = this.dropZones[Math.max(0, idx - 1)].id;
    return true;
  };

  PickPlaceManager.prototype.saveState = function() {
    if (typeof localStorage === 'undefined') return;
    try {
      var payload = {
        boxes: this.boxes.map(function(b) {
          return {
            id: b.id,
            homeXMm: Math.round(b.homeXMm),
            homeYMm: Math.round(b.homeYMm),
            sizeMm: b.sizeMm || 40
          };
        }),
        dropZones: this.dropZones.map(function(dz) {
          return {
            id: dz.id,
            xMm: Math.round(dz.xMm),
            yMm: Math.round(dz.yMm),
            radiusMm: dz.radiusMm || 65
          };
        }),
        activeBoxId: this.activeBoxId,
        activeDropZoneId: this.activeDropZoneId
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (e) {}
  };

  PickPlaceManager.prototype.loadState = function() {
    if (typeof localStorage === 'undefined') return false;
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return false;

      if (Array.isArray(parsed.boxes) && parsed.boxes.length > 0) {
        this.boxes = [];
        var maxBoxId = 0;
        for (var i = 0; i < parsed.boxes.length; i++) {
          var sb = parsed.boxes[i];
          var bid = Number(sb.id) || (i + 1);
          if (bid > maxBoxId) maxBoxId = bid;
          this.boxes.push({
            id: bid,
            homeXMm: Number(sb.homeXMm) || 0,
            homeYMm: Number(sb.homeYMm) || 0,
            xMm: Number(sb.homeXMm) || 0,
            yMm: Number(sb.homeYMm) || 0,
            theta: 0,
            sizeMm: Number(sb.sizeMm) || this.config.boxSizeMm || 40,
            state: 'idle'
          });
        }
        this._nextBoxId = maxBoxId + 1;
        this.activeBoxId = parsed.activeBoxId || this.boxes[0].id;
      }

      if (Array.isArray(parsed.dropZones) && parsed.dropZones.length > 0) {
        this.dropZones = [];
        var maxDzId = 0;
        for (var j = 0; j < parsed.dropZones.length; j++) {
          var sdz = parsed.dropZones[j];
          var dzid = Number(sdz.id) || (j + 1);
          if (dzid > maxDzId) maxDzId = dzid;
          this.dropZones.push({
            id: dzid,
            xMm: Number(sdz.xMm) || 0,
            yMm: Number(sdz.yMm) || 0,
            radiusMm: Math.max(30, Number(sdz.radiusMm) || 65),
            occupiedCount: 0
          });
        }
        this._nextDropZoneId = maxDzId + 1;
        this.activeDropZoneId = parsed.activeDropZoneId || this.dropZones[0].id;
      }
      this.grippedBoxId = null;
      this.boxesInDropZone = 0;
      return true;
    } catch (e) {
      return false;
    }
  };

  PickPlaceManager.prototype.reset = function() {
    this.grippedBoxId = null;
    this.irDetected = false;
    this.targetServoAngle = 0;
    this.visualGripperAngle = 0;
    this.boxesInDropZone = 0;
    for (var i = 0; i < this.boxes.length; i++) {
      var b = this.boxes[i];
      b.xMm = b.homeXMm;
      b.yMm = b.homeYMm;
      b.theta = 0;
      b.state = 'idle';
    }
  };

  PickPlaceManager.prototype.step = function(robotX, robotY, robotTheta, servoAngleDeg, dtMs) {
    var c = this.config;
    var dt = Math.max(0.1, Number(dtMs) || 1);
    this.targetServoAngle = Math.max(0, Math.min(180, Number(servoAngleDeg) || 0));

    // Animasi halus gerakan servo capit (~500 deg/detik)
    var maxStep = 0.5 * dt;
    var diff = this.targetServoAngle - this.visualGripperAngle;
    if (Math.abs(diff) <= maxStep) {
      this.visualGripperAngle = this.targetServoAngle;
    } else {
      this.visualGripperAngle += (diff > 0 ? maxStep : -maxStep);
    }

    var cosT = Math.cos(robotTheta);
    var sinT = Math.sin(robotTheta);

    // Posisi sensor IR depan & mulut capit
    var irX = robotX + c.irOffsetMm * cosT;
    var irY = robotY + c.irOffsetMm * sinT;
    var gripX = robotX + c.gripperOffsetMm * cosT;
    var gripY = robotY + c.gripperOffsetMm * sinT;

    // 1. Cek deteksi IR depan terhadap semua box yang belum ditaruh ('placed')
    var detected = false;
    for (var i = 0; i < this.boxes.length; i++) {
      var b = this.boxes[i];
      if (b.state === 'placed') continue;
      var dx = b.xMm - irX;
      var dy = b.yMm - irY;
      var fwd = dx * cosT + dy * sinT;
      var lat = Math.abs(-dx * sinT + dy * cosT);
      var halfBox = (b.sizeMm || 40) * 0.65;
      if (fwd >= -15 && fwd <= (c.irRangeMm + halfBox) && lat <= (halfBox + 18)) {
        detected = true;
        break;
      }
    }
    this.irDetected = detected;

    // 2. Logika Pick (mencapit) & Place (menaruh)
    var grippedBox = null;
    if (this.grippedBoxId !== null) {
      for (var j = 0; j < this.boxes.length; j++) {
        if (this.boxes[j].id === this.grippedBoxId) {
          grippedBox = this.boxes[j];
          break;
        }
      }
    }

    if (!grippedBox && this.targetServoAngle >= c.closeThresholdDeg) {
      var bestBox = null;
      var bestDist = 60; // radius tangkap mulut capit (mm)
      for (var k = 0; k < this.boxes.length; k++) {
        var cand = this.boxes[k];
        if (cand.state === 'placed') continue;
        var d = Math.hypot(cand.xMm - gripX, cand.yMm - gripY);
        if (d <= bestDist) {
          bestDist = d;
          bestBox = cand;
        }
      }
      if (bestBox) {
        bestBox.state = 'gripped';
        this.grippedBoxId = bestBox.id;
        grippedBox = bestBox;
      }
    } else if (grippedBox && this.targetServoAngle <= c.openThresholdDeg) {
      grippedBox.state = 'placed';
      this.grippedBoxId = null;
      grippedBox = null;
    }

    if (grippedBox) {
      grippedBox.xMm = gripX;
      grippedBox.yMm = gripY;
      grippedBox.theta = robotTheta;
    }

    // 3. Hitung box yang berada di dalam semua Drop Zone
    var dzCount = 0;
    for (var d = 0; d < this.dropZones.length; d++) {
      this.dropZones[d].occupiedCount = 0;
    }
    for (var m = 0; m < this.boxes.length; m++) {
      var bx = this.boxes[m];
      if (bx.state === 'gripped') continue;
      for (var d2 = 0; d2 < this.dropZones.length; d2++) {
        var dz = this.dropZones[d2];
        var dzDist = Math.hypot(bx.xMm - dz.xMm, bx.yMm - dz.yMm);
        if (dzDist <= dz.radiusMm) {
          dz.occupiedCount++;
          dzCount++;
          break;
        }
      }
    }
    this.boxesInDropZone = dzCount;

    return this.getStatus();
  };

  PickPlaceManager.prototype.getStatus = function() {
    var stateText = 'SIAP';
    var totalBoxes = this.boxes.length;
    if (this.grippedBoxId !== null) {
      stateText = 'TERCAPIT';
    } else if (this.boxesInDropZone > 0) {
      stateText = 'DI DROP ZONE (' + this.boxesInDropZone + '/' + totalBoxes + ')';
    } else if (this.boxes.some(function(b) { return b.state === 'placed'; })) {
      stateText = 'DILEPAS';
    }
    return {
      irDetected: this.irDetected,
      targetAngle: this.targetServoAngle,
      visualAngle: Math.round(this.visualGripperAngle),
      grippedBoxId: this.grippedBoxId,
      boxesInDropZone: this.boxesInDropZone,
      totalBoxes: totalBoxes,
      totalDropZones: this.dropZones.length,
      boxStatusText: stateText
    };
  };

  /**
   * Gambar semua Drop Zone dan semua Box di kanvas lintasan.
   */
  PickPlaceManager.prototype.drawWorld = function(ctx) {
    var multiDz = this.dropZones.length > 1;
    for (var d = 0; d < this.dropZones.length; d++) {
      var dz = this.dropZones[d];
      var isOccupied = dz.occupiedCount > 0;
      var isSelectedDz = multiDz && dz.id === this.activeDropZoneId;
      ctx.save();
      ctx.beginPath();
      ctx.arc(dz.xMm, dz.yMm, dz.radiusMm, 0, Math.PI * 2);
      ctx.fillStyle = isOccupied ? 'rgba(16, 185, 129, 0.20)' : 'rgba(14, 165, 233, 0.14)';
      ctx.fill();
      ctx.lineWidth = isSelectedDz ? 4 : 3;
      ctx.setLineDash([10, 6]);
      ctx.strokeStyle = isOccupied ? '#10b981' : (isSelectedDz ? '#0369a1' : '#0284c7');
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = isOccupied ? '#059669' : '#0369a1';
      ctx.font = 'bold 18px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(multiDz ? ('DROP ZONE ' + (d + 1)) : 'DROP ZONE', dz.xMm, dz.yMm - dz.radiusMm - 8);
      ctx.restore();
    }

    var multiBox = this.boxes.length > 1;
    for (var i = 0; i < this.boxes.length; i++) {
      var b = this.boxes[i];
      var s = b.sizeMm || 40;
      var isSelectedBox = multiBox && b.id === this.activeBoxId;
      ctx.save();
      ctx.translate(b.xMm, b.yMm);
      ctx.rotate(b.theta || 0);
      ctx.fillStyle = b.state === 'gripped' ? '#f59e0b' : (b.state === 'placed' ? '#10b981' : '#d97706');
      ctx.strokeStyle = isSelectedBox ? '#0284c7' : '#ffffff';
      ctx.lineWidth = isSelectedBox ? 3.5 : 2.5;
      ctx.beginPath();
      ctx.roundRect(-s * 0.5, -s * 0.5, s, s, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 12px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(multiBox ? ('BOX ' + (i + 1)) : 'BOX', 0, 0);
      ctx.restore();
    }
  };

  /**
   * Gambar sensor IR depan + animasi rahang capit di bagian depan robot.
   */
  PickPlaceManager.prototype.drawGripperOnRobot = function(ctx, robotX, robotY, robotTheta) {
    var c = this.config;
    var norm = Math.max(0, Math.min(1, this.visualGripperAngle / 120));
    // Saat terbuka (norm=0) rahang melebar (~28 mm), saat menutup (norm=1) rahang mengapit (~14 mm)
    var jawSpread = 28 - norm * 14;
    var baseX = c.gripperOffsetMm - 22;
    var tipX = c.gripperOffsetMm + 16;

    ctx.save();
    ctx.translate(robotX, robotY);
    ctx.rotate(robotTheta);

    // Sinar / kerucut deteksi Sensor IR Depan
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(c.irOffsetMm, 0);
    ctx.lineTo(c.irOffsetMm + c.irRangeMm, -22);
    ctx.lineTo(c.irOffsetMm + c.irRangeMm, 22);
    ctx.closePath();
    ctx.fillStyle = this.irDetected ? 'rgba(239, 68, 68, 0.24)' : 'rgba(56, 189, 248, 0.14)';
    ctx.fill();
    ctx.restore();

    // Titik Sensor IR
    ctx.fillStyle = this.irDetected ? '#ef4444' : '#38bdf8';
    ctx.beginPath();
    ctx.arc(c.irOffsetMm, 0, 5, 0, Math.PI * 2);
    ctx.fill();

    // Rahang Capit Kiri & Kanan
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Rahang kiri (-Y)
    ctx.beginPath();
    ctx.moveTo(baseX, -14);
    ctx.lineTo(baseX + 18, -jawSpread - 4);
    ctx.lineTo(tipX, -jawSpread + 3);
    ctx.stroke();

    // Rahang kanan (+Y)
    ctx.beginPath();
    ctx.moveTo(baseX, 14);
    ctx.lineTo(baseX + 18, jawSpread + 4);
    ctx.lineTo(tipX, jawSpread - 3);
    ctx.stroke();

    ctx.restore();
  };

  return {
    getDefaultConfig: getDefaultConfig,
    PickPlaceManager: PickPlaceManager
  };
});
