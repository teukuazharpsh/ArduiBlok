/**
 * ArduiBlok — Operator Arena Controller (public/simulator/arena_ui.js)
 * Mengelola Room Pertandingan 3-Device (1 Operator + Pemain 1 + Pemain 2).
 */
(function(root) {
  'use strict';

  var roomCode = null;
  var operatorSecret = null;
  var eventSource = null;

  var trackManager = null;
  var simEngine1 = null;
  var physics1 = null;
  var sensorArray1 = null;
  var pinBridge1 = null;
  var pickPlace1 = null;

  var simEngine2 = null;
  var physics2 = null;
  var sensorArray2 = null;
  var pinBridge2 = null;
  var pickPlace2 = null;

  var robotMode = 'line_only';
  var placementMode = 'pan';
  var defaultOwner = 'both';

  var startPose1 = null;
  var startPose2 = null;
  var checkpoints = []; // { id, xMm, yMm, theta, owner: 'both'|'p1'|'p2' }
  var boxes = [];       // { id, xMm, yMm, owner: 'both'|'p1'|'p2' }
  var dropZones = [];   // { id, xMm, yMm, radiusMm, owner: 'both'|'p1'|'p2' }
  var nextObjId = 1;
  var activeObj = null; // { type: 'cp'|'box'|'dz', id }

  var trailPoints1 = [];
  var trailPoints2 = [];
  var lastReading1 = null;
  var lastReading2 = null;
  var lapState1 = null;
  var lapState2 = null;
  var lastReachedCp = { 1: null, 2: null };
  var playerFrozen = { 1: false, 2: false };
  var raceWinner = null;

  var playersData = {
    1: { connected: false, ready: false, playerName: 'Menunggu...', trailColor: '#0ea5e9', hex: null },
    2: { connected: false, ready: false, playerName: 'Menunggu...', trailColor: '#ef4444', hex: null }
  };

  var lastRenderTransform = { scale: 1, offsetX: 0, offsetY: 0 };
  var canvasZoom = 1.0;
  var followSplitMode = false;
  var scalePtA = null;
  var scalePtB = null;
  var isDragging = false;
  var lastTelemetryPushMs = 0;
  var playerCustomDesign = { 1: null, 2: null };
  var playerCustomImg = { 1: null, 2: null };
  var STORAGE_ROOM_KEY = 'arduiblok_arena_room';
  var STORAGE_LAYOUT_KEY = 'arduiblok_arena_layout';
  var STORAGE_TRACK_ASSET_KEY = 'arduiblok_arena_track_asset';
  var isRestoringCustomTrack = false;

  function openTrackDb(cb) {
    if (typeof indexedDB === 'undefined') { cb(null); return; }
    try {
      var req = indexedDB.open('arduiblok_arena_db', 1);
      req.onupgradeneeded = function(ev) {
        var db = ev.target.result;
        if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets');
      };
      req.onsuccess = function(ev) { cb(ev.target.result); };
      req.onerror = function() { cb(null); };
    } catch (e) { cb(null); }
  }

  function saveTrackAsset(type, data) {
    openTrackDb(function(db) {
      if (db) {
        try {
          var tx = db.transaction('assets', 'readwrite');
          var store = tx.objectStore('assets');
          if (!type || !data) store.delete('custom_track');
          else store.put({ type: type, data: data }, 'custom_track');
        } catch (e) {}
      }
    });
    if (typeof localStorage !== 'undefined') {
      try {
        if (!type || !data) localStorage.removeItem(STORAGE_TRACK_ASSET_KEY);
        else localStorage.setItem(STORAGE_TRACK_ASSET_KEY, JSON.stringify({ type: type, data: data }));
      } catch (e) {}
    }
  }

  function loadTrackAsset(cb) {
    openTrackDb(function(db) {
      if (db) {
        try {
          var tx = db.transaction('assets', 'readonly');
          var req = tx.objectStore('assets').get('custom_track');
          req.onsuccess = function() {
            if (req.result && req.result.data) {
              cb(req.result);
              return;
            }
            fallbackLocal();
          };
          req.onerror = fallbackLocal;
          return;
        } catch (e) {}
      }
      fallbackLocal();
    });
    function fallbackLocal() {
      if (typeof localStorage === 'undefined') { cb(null); return; }
      try {
        var raw = localStorage.getItem(STORAGE_TRACK_ASSET_KEY);
        cb(raw ? JSON.parse(raw) : null);
      } catch (e) { cb(null); }
    }
  }

  function saveArenaLayout() {
    if (isRestoringCustomTrack) return;
    if (typeof localStorage === 'undefined' || !trackManager) return;
    try {
      localStorage.setItem(STORAGE_LAYOUT_KEY, JSON.stringify({
        trackId: trackManager.trackId,
        widthMm: trackManager.widthMm,
        heightMm: trackManager.heightMm,
        robotMode: robotMode,
        startPose1: startPose1,
        startPose2: startPose2,
        finishPoint: trackManager.finishPoint,
        checkpoints: checkpoints,
        boxes: boxes,
        dropZones: dropZones,
        defaultOwner: defaultOwner,
        canvasZoom: canvasZoom
      }));
    } catch (e) {}
  }

  function applyRestoredLayoutSync(fromCustomAsset) {
    if (typeof localStorage === 'undefined' || !trackManager) return;
    try {
      var raw = localStorage.getItem(STORAGE_LAYOUT_KEY);
      if (!raw) return;
      var saved = JSON.parse(raw);
      if (!saved || typeof saved !== 'object') return;

      var isCustom = (saved.trackId === 'custom' || saved.trackId === 'custom_image' || saved.trackId === 'custom_dxf');
      if (!fromCustomAsset && saved.trackId && !isCustom) {
        trackManager.setTrack(saved.trackId);
        var selT = document.getElementById('arenaTrackSelect');
        if (selT) selT.value = saved.trackId;
      }

      if (!fromCustomAsset && !isCustom && saved.widthMm && trackManager.widthMm && Math.abs(saved.widthMm - trackManager.widthMm) > 1) {
        trackManager.rescaleTrack(saved.widthMm / trackManager.widthMm);
      }
      if (saved.robotMode) {
        robotMode = saved.robotMode === 'pick_place' ? 'pick_place' : 'line_only';
        var selM = document.getElementById('arenaRobotModeSelect');
        if (selM) selM.value = robotMode;
      }
      if (saved.startPose1) startPose1 = saved.startPose1;
      if (saved.startPose2) startPose2 = saved.startPose2;
      if (saved.finishPoint) {
        trackManager.setFinishPoint(saved.finishPoint.xMm, saved.finishPoint.yMm);
        if (trackManager.finishPoint && saved.finishPoint.radiusMm) {
          trackManager.finishPoint.radiusMm = Math.max(20, Math.min(500, Number(saved.finishPoint.radiusMm) || 60));
        }
      }
      var elFinR = document.getElementById('arenaFinishRadiusInput');
      if (elFinR && trackManager.finishPoint) {
        elFinR.value = Math.round(trackManager.finishPoint.radiusMm || 60);
      }
      if (Array.isArray(saved.checkpoints)) checkpoints = saved.checkpoints;
      if (Array.isArray(saved.boxes)) boxes = saved.boxes;
      if (Array.isArray(saved.dropZones)) dropZones = saved.dropZones;
      var elBW = document.getElementById('arenaBoxWInput');
      var elBH = document.getElementById('arenaBoxHInput');
      var elBC = document.getElementById('arenaBoxColorInput');
      var elDzR = document.getElementById('arenaDzRadiusInput');
      var elDzC = document.getElementById('arenaDzColorInput');
      if (boxes.length > 0) {
        if (elBW) elBW.value = Math.round(boxes[0].widthMm || 40);
        if (elBH) elBH.value = Math.round(boxes[0].heightMm || 40);
        if (elBC && boxes[0].color) elBC.value = boxes[0].color;
      }
      if (dropZones.length > 0) {
        if (elDzR) elDzR.value = Math.round(dropZones[0].radiusMm || 65);
        if (elDzC && dropZones[0].color) elDzC.value = dropZones[0].color;
      }
      if (saved.defaultOwner) {
        defaultOwner = saved.defaultOwner;
        var selO = document.getElementById('arenaOwnerSelect');
        if (selO) selO.value = defaultOwner;
      }
      if (saved.canvasZoom) setCanvasZoom(saved.canvasZoom);

      var maxId = 0;
      checkpoints.concat(boxes, dropZones).forEach(function(item) {
        if (item && Number(item.id) > maxId) maxId = Number(item.id);
      });
      nextObjId = Math.max(nextObjId, maxId + 1);
      syncPickPlaceManagers();
    } catch (e) {}
  }

  function restoreCustomTrackAssetAsync() {
    if (!trackManager || typeof localStorage === 'undefined') return;
    var saved = null;
    try {
      var raw = localStorage.getItem(STORAGE_LAYOUT_KEY);
      if (raw) saved = JSON.parse(raw);
    } catch (e) {}
    if (!saved || (saved.trackId !== 'custom' && saved.trackId !== 'custom_image' && saved.trackId !== 'custom_dxf')) {
      return;
    }

    isRestoringCustomTrack = true;
    loadTrackAsset(function(asset) {
      if (!asset || !asset.data) {
        isRestoringCustomTrack = false;
        return;
      }
      if (asset.type === 'dxf') {
        trackManager.loadDxf(asset.data);
        if (saved.widthMm && trackManager.widthMm && Math.abs(saved.widthMm - trackManager.widthMm) > 1) {
          trackManager.rescaleTrack(saved.widthMm / trackManager.widthMm);
        }
        applyRestoredLayoutSync(true);
        isRestoringCustomTrack = false;
        resetWorld();
        renderObjectsSidebar();
        pushLayoutToServer();
      } else if (asset.type === 'image') {
        var img = new Image();
        img.onload = function() {
          trackManager.loadCustomImage(img, saved.widthMm || undefined, saved.heightMm || undefined);
          applyRestoredLayoutSync(true);
          isRestoringCustomTrack = false;
          resetWorld();
          renderObjectsSidebar();
          pushLayoutToServer();
        };
        img.onerror = function() {
          isRestoringCustomTrack = false;
        };
        img.src = asset.data;
      } else {
        isRestoringCustomTrack = false;
      }
    });
  }

  function createEmptyLap() {
    return {
      finished: false,
      finishTimeMs: null,
      lapCount: 0,
      lastLapMs: null,
      bestLapMs: null,
      currentLapStartMs: 0,
      _leftFinishArea: false,
      _prevSide: null,
      _lastCrossMs: -99999
    };
  }

  function formatTimeMs(ms) {
    var val = Math.max(0, Number(ms) || 0);
    var totalSec = val / 1000;
    var mins = Math.floor(totalSec / 60);
    var secs = Math.floor(totalSec % 60);
    var centis = Math.floor((val % 1000) / 10);
    return String(mins).padStart(2, '0') + ':' + String(secs).padStart(2, '0') + '.' + String(centis).padStart(2, '0');
  }

  function hexToRgba(hex, alpha) {
    var clean = String(hex || '#0ea5e9').replace('#', '').trim();
    if (clean.length === 3) clean = clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2];
    var r = parseInt(clean.slice(0, 2), 16);
    var g = parseInt(clean.slice(2, 4), 16);
    var b = parseInt(clean.slice(4, 6), 16);
    if (!isFinite(r) || !isFinite(g) || !isFinite(b)) return 'rgba(14, 165, 233, ' + alpha + ')';
    return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + alpha + ')';
  }

  function ownerColor(owner) {
    if (owner === 'p1') return '#0ea5e9';
    if (owner === 'p2') return '#ef4444';
    return '#a855f7';
  }

  function ownerShortLabel(owner) {
    if (owner === 'p1') return 'P1';
    if (owner === 'p2') return 'P2';
    return 'P1+P2';
  }

  function updateLapForState(tm, st, xMm, yMm, simTimeMs) {
    if (!tm || !st) return st;
    var fp = tm.finishPoint || { xMm: tm.finishLine.xMm, yMm: tm.finishLine.yMm, radiusMm: 60 };
    var startToFinishDist = Math.hypot(fp.xMm - tm.startPose.xMm, fp.yMm - tm.startPose.yMm);
    var isPointToPoint = startToFinishDist > (fp.radiusMm + 40);
    var distToFinish = Math.hypot(xMm - fp.xMm, yMm - fp.yMm);

    if (isPointToPoint) {
      if (!st.finished && distToFinish <= fp.radiusMm && simTimeMs > 50) {
        st.finished = true;
        st.finishTimeMs = simTimeMs - st.currentLapStartMs;
        st.lapCount += 1;
        st.lastLapMs = st.finishTimeMs;
      }
    } else {
      var fl = tm.finishLine;
      if (fl) {
        var dx = xMm - fl.xMm;
        var dy = yMm - fl.yMm;
        var signedDist = dx * fl.nx + dy * fl.ny;
        var perpDist = Math.abs(-dx * fl.ny + dy * fl.nx);
        if (Math.abs(signedDist) > 120 && distToFinish > 120) st._leftFinishArea = true;
        if (st._prevSide !== null && st._prevSide < 0 && signedDist >= 0) {
          if (perpDist <= fl.halfLengthMm && st._leftFinishArea && (simTimeMs - st._lastCrossMs > 1500)) {
            st._lastCrossMs = simTimeMs;
            st._leftFinishArea = false;
            st.lapCount += 1;
            var lapTime = simTimeMs - st.currentLapStartMs;
            if (lapTime > 0) {
              st.finished = true;
              st.finishTimeMs = lapTime;
              st.lastLapMs = lapTime;
            }
            st.currentLapStartMs = simTimeMs;
          }
        }
        st._prevSide = signedDist;
      }
    }
    return st;
  }

  function syncPickPlaceManagers() {
    if (!pickPlace1 || !pickPlace2) return;
    function applyFilter(pp, slotKey) {
      pp.boxes = boxes
        .filter(function(b) { return b.owner === 'both' || b.owner === slotKey; })
        .map(function(b) {
          return {
            id: b.id,
            homeXMm: b.xMm,
            homeYMm: b.yMm,
            xMm: b.xMm,
            yMm: b.yMm,
            theta: 0,
            sizeMm: Math.max(b.widthMm || 40, b.heightMm || 40),
            state: 'idle'
          };
        });
      pp.dropZones = dropZones
        .filter(function(d) { return d.owner === 'both' || d.owner === slotKey; })
        .map(function(d) {
          return {
            id: d.id,
            xMm: d.xMm,
            yMm: d.yMm,
            radiusMm: d.radiusMm || 65,
            occupiedCount: 0
          };
        });
      pp.reset();
    }
    applyFilter(pickPlace1, 'p1');
    applyFilter(pickPlace2, 'p2');
  }

  function initEngines() {
    var physParams = root.ArduiBlokPhysics.loadParams();
    var sensorCfg = root.ArduiBlokSensors.loadConfig();
    var robotCfg = root.ArduiBlokPinBridge.loadRobotConfig();

    trackManager = new root.ArduiBlokTrack.TrackManager({
      trackId: 'oval',
      polarity: sensorCfg.polarity
    });

    var sp = trackManager.startPose || { xMm: 1100, yMm: 1120, theta: 0 };
    startPose1 = { xMm: sp.xMm, yMm: sp.yMm, theta: sp.theta || 0 };
    startPose2 = {
      xMm: Math.max(20, sp.xMm - Math.cos(sp.theta || 0) * 140),
      yMm: Math.max(20, sp.yMm - Math.sin(sp.theta || 0) * 140),
      theta: sp.theta || 0
    };

    boxes = [{ id: nextObjId++, xMm: 1450, yMm: 1120, widthMm: 40, heightMm: 40, owner: 'both' }];
    dropZones = [{ id: nextObjId++, xMm: 1500, yMm: 950, radiusMm: 65, owner: 'both' }];

    simEngine1 = new root.ArduiBlokSimEngine.SimEngine({ bridgeGlobalSerial: false });
    physics1 = new root.ArduiBlokPhysics.RobotPhysics(physParams);
    sensorArray1 = new root.ArduiBlokSensors.SensorArray(sensorCfg);
    pinBridge1 = new root.ArduiBlokPinBridge.PinBridge(simEngine1, robotCfg);
    pickPlace1 = new root.ArduiBlokPickPlace.PickPlaceManager();

    simEngine2 = new root.ArduiBlokSimEngine.SimEngine({ bridgeGlobalSerial: false });
    physics2 = new root.ArduiBlokPhysics.RobotPhysics(physParams);
    sensorArray2 = new root.ArduiBlokSensors.SensorArray(sensorCfg);
    pinBridge2 = new root.ArduiBlokPinBridge.PinBridge(simEngine2, robotCfg);
    pickPlace2 = new root.ArduiBlokPickPlace.PickPlaceManager();

    simEngine1.onChunk(function(simMs, endCycle) {
      if (simEngine1.lastFlashBytes && !playerFrozen[1]) {
        var st1 = physics1.getState();
        lastReading1 = sensorArray1.read(st1.xMm, st1.yMm, st1.theta, trackManager, 1);
        pinBridge1.writeSensorsToEmulator(lastReading1);
        var cmd1 = pinBridge1.readMotorCommands(endCycle);
        var next1 = physics1.step(cmd1.left, cmd1.right, 0.001);
        if (robotMode === 'pick_place' && pickPlace1) {
          var pp1 = pickPlace1.step(next1.xMm, next1.yMm, next1.theta, pinBridge1.getServoGripperAngle(), 1);
          pinBridge1.writeIrObjectPin(pp1.irDetected);
        }
        updateLapForState(trackManager, lapState1, next1.xMm, next1.yMm, simMs);
        recordTrail(trailPoints1, next1.xMm, next1.yMm);
        for (var ci1 = 0; ci1 < checkpoints.length; ci1++) {
          var cp1 = checkpoints[ci1];
          if ((cp1.owner === 'both' || cp1.owner === 'p1') && Math.hypot(next1.xMm - cp1.xMm, next1.yMm - cp1.yMm) <= 65) {
            lastReachedCp[1] = cp1;
          }
        }
      }

      if (simEngine2.lastFlashBytes && !playerFrozen[2]) {
        var st2 = physics2.getState();
        lastReading2 = sensorArray2.read(st2.xMm, st2.yMm, st2.theta, trackManager, 1);
        pinBridge2.writeSensorsToEmulator(lastReading2);
        simEngine2.step1ms();
        var endCycle2 = simEngine2.cpu ? simEngine2.cpu.cycles : endCycle;
        var cmd2 = pinBridge2.readMotorCommands(endCycle2);
        var next2 = physics2.step(cmd2.left, cmd2.right, 0.001);
        if (robotMode === 'pick_place' && pickPlace2) {
          var pp2 = pickPlace2.step(next2.xMm, next2.yMm, next2.theta, pinBridge2.getServoGripperAngle(), 1);
          pinBridge2.writeIrObjectPin(pp2.irDetected);
        }
        updateLapForState(trackManager, lapState2, next2.xMm, next2.yMm, simMs);
        recordTrail(trailPoints2, next2.xMm, next2.yMm);
        for (var ci2 = 0; ci2 < checkpoints.length; ci2++) {
          var cp2 = checkpoints[ci2];
          if ((cp2.owner === 'both' || cp2.owner === 'p2') && Math.hypot(next2.xMm - cp2.xMm, next2.yMm - cp2.yMm) <= 65) {
            lastReachedCp[2] = cp2;
          }
        }
      }

      if (raceWinner === null) {
        if (lapState1.finished && !lapState2.finished) raceWinner = 1;
        else if (lapState2.finished && !lapState1.finished) raceWinner = 2;
        else if (lapState1.finished && lapState2.finished) {
          raceWinner = (lapState1.finishTimeMs <= lapState2.finishTimeMs) ? 1 : 2;
        }
      }

      var now = performance.now();
      if (now - lastTelemetryPushMs >= 140 || raceWinner !== null) {
        lastTelemetryPushMs = now;
        pushTelemetry(simMs);
      }
    });

    simEngine1.onStatus(function(_ev, stats) {
      updateControlButtons(stats);
      updateMatchUI(stats);
    });

    applyRestoredLayoutSync();
    resetWorld();
    restoreCustomTrackAssetAsync();
  }

  function recordTrail(arr, xMm, yMm) {
    if (arr.length === 0) {
      arr.push([xMm, yMm]);
      return;
    }
    var last = arr[arr.length - 1];
    if (Math.hypot(xMm - last[0], yMm - last[1]) >= 8) {
      arr.push([xMm, yMm]);
      if (arr.length > 1500) arr.shift();
    }
  }

  function resetWorld() {
    if (!trackManager) return;
    if (simEngine1) simEngine1.reset();
    if (simEngine2) simEngine2.reset();

    var p1 = startPose1 || trackManager.startPose;
    var p2 = startPose2 || trackManager.startPose;

    physics1.resetMm(p1.xMm, p1.yMm, p1.theta || 0);
    sensorArray1.reset();
    pinBridge1.reset();
    trailPoints1 = [[p1.xMm, p1.yMm]];
    lastReading1 = sensorArray1.read(p1.xMm, p1.yMm, p1.theta || 0, trackManager, 0);

    physics2.resetMm(p2.xMm, p2.yMm, p2.theta || 0);
    sensorArray2.reset();
    pinBridge2.reset();
    trailPoints2 = [[p2.xMm, p2.yMm]];
    lastReading2 = sensorArray2.read(p2.xMm, p2.yMm, p2.theta || 0, trackManager, 0);

    lapState1 = createEmptyLap();
    lapState2 = createEmptyLap();
    lastReachedCp = { 1: null, 2: null };
    playerFrozen = { 1: false, 2: false };
    raceWinner = null;
    syncPickPlaceManagers();
    if (robotMode === 'pick_place') {
      if (pickPlace1 && pinBridge1) {
        var stInit1 = pickPlace1.step(p1.xMm, p1.yMm, p1.theta || 0, 0, 1);
        pinBridge1.writeIrObjectPin(stInit1.irDetected);
      }
      if (pickPlace2 && pinBridge2) {
        var stInit2 = pickPlace2.step(p2.xMm, p2.yMm, p2.theta || 0, 0, 1);
        pinBridge2.writeIrObjectPin(stInit2.irDetected);
      }
    }
    var elDims = document.getElementById('arenaTrackDims');
    if (elDims && trackManager) {
      elDims.textContent = 'Track: ' + Math.round(trackManager.widthMm) + ' × ' + Math.round(trackManager.heightMm) + ' mm';
    }
    updateMatchUI(simEngine1 ? simEngine1.getStats() : { simTimeMs: 0 });
  }

  function updateControlButtons(stats) {
    var btnRun = document.getElementById('btnArenaRun');
    var btnPause = document.getElementById('btnArenaPause');
    var hasAnyHex = Boolean((simEngine1 && simEngine1.lastFlashBytes) || (simEngine2 && simEngine2.lastFlashBytes));
    var running = Boolean(stats && stats.running);
    if (btnRun) btnRun.disabled = !hasAnyHex || running;
    if (btnPause) btnPause.disabled = !running;
  }

  function updateMatchUI(stats) {
    var tMs = (stats && stats.simTimeMs) || 0;
    var elTimer = document.getElementById('arenaTimerLabel');
    if (elTimer) elTimer.textContent = formatTimeMs(tMs);

    var elP1Time = document.getElementById('arenaP1Time');
    var elP2Time = document.getElementById('arenaP2Time');
    if (elP1Time) {
      elP1Time.textContent = (lapState1 && lapState1.finished)
        ? ('🏁 ' + formatTimeMs(lapState1.finishTimeMs))
        : formatTimeMs(tMs);
    }
    if (elP2Time) {
      elP2Time.textContent = (lapState2 && lapState2.finished)
        ? ('🏁 ' + formatTimeMs(lapState2.finishTimeMs))
        : formatTimeMs(tMs);
    }

    var elBanner = document.getElementById('arenaWinnerBanner');
    if (elBanner) {
      if (raceWinner) {
        var winnerName = (playersData[raceWinner] && playersData[raceWinner].playerName) || ('Pemain ' + raceWinner);
        var winMs = raceWinner === 1 ? lapState1.finishTimeMs : lapState2.finishTimeMs;
        elBanner.textContent = '🏆 PEMAIN ' + raceWinner + ' (' + winnerName + ') MENANG! ' + formatTimeMs(winMs);
        elBanner.classList.remove('hidden');
      } else {
        elBanner.classList.add('hidden');
      }
    }
  }

  function renderPlayersSidebar() {
    [1, 2].forEach(function(slot) {
      var p = playersData[slot];
      var elName = document.getElementById('arenaP' + slot + 'Name');
      var elStatus = document.getElementById('arenaP' + slot + 'Status');
      var elDot = document.getElementById('arenaP' + slot + 'ColorDot');
      if (elName) elName.textContent = p.connected ? (p.playerName || ('Pemain ' + slot)) : 'Menunggu...';
      if (elDot) elDot.style.background = p.trailColor || (slot === 1 ? '#0ea5e9' : '#ef4444');
      if (elStatus) {
        if (!p.connected) {
          elStatus.textContent = 'Belum bergabung';
          elStatus.className = 'badge-wait';
        } else if (!p.ready) {
          elStatus.textContent = 'Terhubung (belum kirim program)';
          elStatus.className = 'badge-wait';
        } else {
          elStatus.textContent = 'Siap bertanding';
          elStatus.className = 'badge-ok';
        }
      }

      var elCfg = document.getElementById('arenaP' + slot + 'Config');
      if (elCfg) {
        if (!p.ready) {
          elCfg.textContent = 'Menunggu pemain mengirim program & konfigurasi...';
        } else {
          var bridge = slot === 1 ? pinBridge1 : pinBridge2;
          var phys = slot === 1 ? physics1 : physics2;
          var sens = slot === 1 ? sensorArray1 : sensorArray2;
          var pp = slot === 1 ? pickPlace1 : pickPlace2;
          var rc = bridge ? bridge.config : null;
          var ppP = phys ? phys.params : null;
          var sc = sens ? sens.config : null;
          var lines = [];
          if (rc) {
            lines.push('Driver : ' + rc.driver);
            lines.push('Motor L: PWM=' + rc.left.pwm + ' IN=' + rc.left.in1 + ',' + rc.left.in2);
            lines.push('Motor R: PWM=' + rc.right.pwm + ' IN=' + rc.right.in1 + ',' + rc.right.in2);
            if (rc.pickPlace) {
              lines.push('Capit  : IR=' + rc.pickPlace.irPin + ' Servo=' + rc.pickPlace.servoPin);
            }
          }
          if (sc) {
            lines.push('Sensor : ' + sc.count + 'x (' + sc.mode + ', ' + sc.polarity + ')');
            lines.push('         Jarak=' + sc.spacingMm + 'mm Offset=' + sc.forwardOffsetMm + 'mm Th=' + sc.threshold);
            if (rc && rc.sensors && Array.isArray(rc.sensors.pins)) {
              lines.push('Pin S  : ' + rc.sensors.pins.join(','));
            }
          }
          if (ppP) {
            lines.push('Fisika : Roda=' + ppP.wheelDiameterMm + 'mm Lebar=' + ppP.trackWidthMm + 'mm Batt=' + ppP.batteryVoltage + 'V');
          }
          if (pp && pp.config) {
            lines.push('Gripper: IR=' + pp.config.irRangeMm + 'mm Open=' + pp.config.openThresholdDeg + '° Close=' + pp.config.closeThresholdDeg + '°');
          }
          lines.push('Desain : ' + (playerCustomDesign[slot] && playerCustomDesign[slot].enabled ? 'Kustom PNG' : 'Standar'));
          elCfg.textContent = lines.join('\n');
        }
      }
    });
  }

  function selectArenaObject(type, id, switchMode) {
    var arr = type === 'cp' ? checkpoints : (type === 'box' ? boxes : dropZones);
    var item = arr.find(function(x) { return x.id === id; });
    if (!item) return;
    activeObj = { type: type, id: id };

    var selOwner = document.getElementById('arenaOwnerSelect');
    if (selOwner && item.owner) selOwner.value = item.owner;

    if (type === 'box') {
      var elBW = document.getElementById('arenaBoxWInput');
      var elBH = document.getElementById('arenaBoxHInput');
      var elBC = document.getElementById('arenaBoxColorInput');
      if (elBW) elBW.value = Math.round(item.widthMm || 40);
      if (elBH) elBH.value = Math.round(item.heightMm || 40);
      if (elBC) elBC.value = item.color || '#f59e0b';
    } else if (type === 'dz') {
      var elDzR = document.getElementById('arenaDzRadiusInput');
      var elDzC = document.getElementById('arenaDzColorInput');
      if (elDzR) elDzR.value = Math.round(item.radiusMm || 65);
      if (elDzC) elDzC.value = item.color || '#10b981';
    }

    if (switchMode) {
      setMode(type);
    }
    renderObjectsSidebar();
  }

  function renderObjectsSidebar() {
    var listEl = document.getElementById('arenaObjectsList');
    if (!listEl) return;

    var html = '';
    function buildRow(type, idx, item, icon) {
      var isActive = activeObj && activeObj.type === type && activeObj.id === item.id;
      return '<div class="obj-row" style="' + (isActive ? 'outline:1px solid #38bdf8;background:rgba(14,165,233,0.14);' : '') + '">' +
        '<button type="button" class="btn arena-obj-select-btn" data-obj-type="' + type + '" data-obj-id="' + item.id + '" title="Pilih objek ini untuk digeser/diatur" style="padding:3px 7px;font-size:0.74rem;border:none;background:transparent;">' + icon + ' #' + (idx + 1) + '</button>' +
        '<select data-obj-type="' + type + '" data-obj-id="' + item.id + '" class="arena-obj-owner-sel">' +
        '<option value="both"' + (item.owner === 'both' ? ' selected' : '') + '>👥 Keduanya</option>' +
        '<option value="p1"' + (item.owner === 'p1' ? ' selected' : '') + '>🔵 Pemain 1</option>' +
        '<option value="p2"' + (item.owner === 'p2' ? ' selected' : '') + '>🔴 Pemain 2</option>' +
        '</select>' +
        '<button type="button" class="btn arena-obj-del-btn" data-obj-type="' + type + '" data-obj-id="' + item.id + '" title="Hapus">🗑️</button>' +
        '</div>';
    }

    checkpoints.forEach(function(cp, i) { html += buildRow('cp', i, cp, '🚩 CP'); });
    if (robotMode === 'pick_place') {
      boxes.forEach(function(b, i) { html += buildRow('box', i, b, '📦 Box'); });
      dropZones.forEach(function(d, i) { html += buildRow('dz', i, d, '🎯 DZ'); });
    }

    listEl.innerHTML = html || '<div style="font-size:0.75rem;color:var(--text-secondary);">Belum ada CP/Box/Drop Zone.</div>';

    listEl.querySelectorAll('.arena-obj-select-btn').forEach(function(btn) {
      btn.addEventListener('click', function() {
        var t = btn.getAttribute('data-obj-type');
        var id = Number(btn.getAttribute('data-obj-id'));
        selectArenaObject(t, id, true);
      });
    });

    listEl.querySelectorAll('.arena-obj-owner-sel').forEach(function(sel) {
      sel.addEventListener('change', function() {
        var t = sel.getAttribute('data-obj-type');
        var id = Number(sel.getAttribute('data-obj-id'));
        var arr = t === 'cp' ? checkpoints : (t === 'box' ? boxes : dropZones);
        var found = arr.find(function(x) { return x.id === id; });
        if (found) {
          found.owner = sel.value;
          syncPickPlaceManagers();
          pushLayoutToServer();
        }
      });
    });

    listEl.querySelectorAll('.arena-obj-del-btn').forEach(function(btn) {
      btn.addEventListener('click', function() {
        var t = btn.getAttribute('data-obj-type');
        var id = Number(btn.getAttribute('data-obj-id'));
        if (t === 'cp') checkpoints = checkpoints.filter(function(x) { return x.id !== id; });
        else if (t === 'box') boxes = boxes.filter(function(x) { return x.id !== id; });
        else dropZones = dropZones.filter(function(x) { return x.id !== id; });
        syncPickPlaceManagers();
        renderObjectsSidebar();
        pushLayoutToServer();
      });
    });
  }

  function applyPlayerSubmission(slot, payload) {
    if (!payload) return;
    playersData[slot] = {
      connected: true,
      ready: Boolean(payload.hex),
      playerName: payload.playerName || ('Pemain ' + slot),
      trailColor: payload.trailColor || (slot === 1 ? '#0ea5e9' : '#ef4444'),
      hex: payload.hex || null
    };

    var eng = slot === 1 ? simEngine1 : simEngine2;
    var phys = slot === 1 ? physics1 : physics2;
    var sens = slot === 1 ? sensorArray1 : sensorArray2;
    var bridge = slot === 1 ? pinBridge1 : pinBridge2;

    if (payload.robotConfig && bridge) bridge.setConfig(payload.robotConfig, false);
    if (payload.physicsParams && phys) phys.setParams(payload.physicsParams, false);
    if (payload.sensorConfig && sens) sens.setConfig(payload.sensorConfig, false);
    var pp = slot === 1 ? pickPlace1 : pickPlace2;
    if (payload.pickPlaceConfig && pp) pp.setConfig(payload.pickPlaceConfig);
    if (payload.customRobotData && payload.customRobotData.enabled) {
      playerCustomDesign[slot] = payload.customRobotData;
      if (pp && payload.customRobotData.gripperPos && payload.customRobotData.wheelL && payload.customRobotData.wheelR) {
        var axleXCfg = (payload.customRobotData.wheelL.xMm + payload.customRobotData.wheelR.xMm) * 0.5;
        var gripOff = Math.max(20, Math.round(payload.customRobotData.gripperPos.xMm - axleXCfg));
        pp.setConfig({ gripperOffsetMm: gripOff, irOffsetMm: Math.max(15, gripOff - 15) });
      }
      if (payload.customRobotData.imageDataUrl) {
        var img = new Image();
        img.onload = function() { playerCustomImg[slot] = img; };
        img.src = payload.customRobotData.imageDataUrl;
      } else {
        playerCustomImg[slot] = null;
      }
    } else {
      playerCustomDesign[slot] = null;
      playerCustomImg[slot] = null;
    }
    if (payload.hex && eng) eng.loadBase64Hex(payload.hex);
    if (simEngine1 && !simEngine1.running) {
      resetWorld();
    }

    renderPlayersSidebar();
    updateControlButtons(simEngine1 ? simEngine1.getStats() : null);
  }

  async function createRoom() {
    var codeEl = document.getElementById('arenaCodeText');
    if (codeEl) codeEl.textContent = '...';
    try {
      var res = await fetch('/api/arena/create', { method: 'POST' });
      if (!res.ok) {
        if (codeEl) {
          codeEl.textContent = 'ERR-' + res.status;
          codeEl.title = 'Server belum memuat API /api/arena. Silakan restart server Node.js!';
        }
        return;
      }
      var data = await res.json();
      if (!data.success || !data.code) {
        if (codeEl) codeEl.textContent = 'GAGAL';
        return;
      }
      roomCode = data.code;
      operatorSecret = data.operatorSecret;
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(STORAGE_ROOM_KEY, JSON.stringify({ roomCode: roomCode, operatorSecret: operatorSecret }));
        } catch (e) {}
      }
      if (codeEl) {
        codeEl.textContent = roomCode;
        codeEl.title = 'Kode Pertandingan aktif';
      }
      connectRoomEvents();
      pushLayoutToServer();
    } catch (err) {
      console.error('[Arena] Gagal membuat room:', err);
      if (codeEl) {
        codeEl.textContent = 'OFFLINE';
        codeEl.title = 'Gagal menghubungi server: ' + err.message;
      }
    }
  }

  function connectRoomEvents() {
    if (eventSource) {
      try { eventSource.close(); } catch (e) {}
    }
    if (!roomCode) return;
    eventSource = new EventSource('/api/arena/' + encodeURIComponent(roomCode) + '/events');

    eventSource.addEventListener('room_update', function(ev) {
      try {
        var summary = JSON.parse(ev.data);
        if (summary && summary.players) {
          [1, 2].forEach(function(slot) {
            var ps = summary.players[slot];
            if (ps) {
              playersData[slot].connected = ps.connected;
              playersData[slot].ready = ps.ready;
              playersData[slot].playerName = ps.playerName || ('Pemain ' + slot);
              if (ps.trailColor) playersData[slot].trailColor = ps.trailColor;
            }
          });
          renderPlayersSidebar();
        }
      } catch (e) {}
    });

    eventSource.addEventListener('player_submit', function(ev) {
      try {
        var msg = JSON.parse(ev.data);
        if (msg && (msg.slot === 1 || msg.slot === 2) && msg.player) {
          applyPlayerSubmission(msg.slot, msg.player);
        }
      } catch (e) {}
    });

    eventSource.addEventListener('player_retry_cp', function(ev) {
      try {
        var msg = JSON.parse(ev.data);
        if (msg && (msg.slot === 1 || msg.slot === 2)) {
          retryPlayerAtCheckpoint(msg.slot);
        }
      } catch (e) {}
    });

    eventSource.addEventListener('player_nudge', function(ev) {
      try {
        var msg = JSON.parse(ev.data);
        if (msg && (msg.slot === 1 || msg.slot === 2)) {
          nudgePlayerRobot(msg.slot, msg.dxMm || 0, msg.dyMm || 0, msg.deltaDeg || 0);
        }
      } catch (e) {}
    });

    eventSource.addEventListener('player_resume', function(ev) {
      try {
        var msg = JSON.parse(ev.data);
        if (msg && (msg.slot === 1 || msg.slot === 2)) {
          playerFrozen[msg.slot] = false;
        }
      } catch (e) {}
    });
  }

  function retryPlayerAtCheckpoint(slot) {
    if (!trackManager) return;
    var phys = slot === 1 ? physics1 : physics2;
    var sens = slot === 1 ? sensorArray1 : sensorArray2;
    var bridge = slot === 1 ? pinBridge1 : pinBridge2;
    var eng = slot === 1 ? simEngine1 : simEngine2;
    if (!phys || !sens || !bridge) return;

    playerFrozen[slot] = true;

    var target = lastReachedCp[slot] || (slot === 1 ? startPose1 : startPose2) || trackManager.startPose;
    var tx = target.xMm;
    var ty = target.yMm;
    var tt = target.theta || 0;

    phys.resetMm(tx, ty, tt);
    sens.reset();
    bridge.reset();
    if (eng && typeof eng.resetKeepClock === 'function') {
      eng.resetKeepClock();
    }
    var reading = sens.read(tx, ty, tt, trackManager, 0);
    if (slot === 1) lastReading1 = reading;
    else lastReading2 = reading;
    bridge.writeSensorsToEmulator(reading);
  }

  function nudgePlayerRobot(slot, dxMm, dyMm, deltaDeg) {
    if (!trackManager) return;
    var phys = slot === 1 ? physics1 : physics2;
    var sens = slot === 1 ? sensorArray1 : sensorArray2;
    if (!phys) return;

    var cur = phys.getState();
    var nx = Math.max(20, Math.min(trackManager.widthMm - 20, cur.xMm + (Number(dxMm) || 0)));
    var ny = Math.max(20, Math.min(trackManager.heightMm - 20, cur.yMm + (Number(dyMm) || 0)));
    var deg = Math.round(((cur.theta || 0) * 180) / Math.PI) + (Number(deltaDeg) || 0);
    while (deg > 180) deg -= 360;
    while (deg < -180) deg += 360;
    var nt = (deg * Math.PI) / 180;

    phys.resetMm(nx, ny, nt);
    if (sens) {
      sens.reset();
      var r = sens.read(nx, ny, nt, trackManager, 0);
      if (slot === 1) lastReading1 = r;
      else lastReading2 = r;
    }

    if (!(simEngine1 && simEngine1.running)) {
      if (slot === 1) {
        startPose1 = { xMm: nx, yMm: ny, theta: nt };
        trailPoints1 = [[nx, ny]];
      } else {
        startPose2 = { xMm: nx, yMm: ny, theta: nt };
        trailPoints2 = [[nx, ny]];
      }
      saveArenaLayout();
    }
  }

  async function restoreOrCreateRoom() {
    if (typeof localStorage !== 'undefined') {
      try {
        var raw = localStorage.getItem(STORAGE_ROOM_KEY);
        if (raw) {
          var saved = JSON.parse(raw);
          if (saved && saved.roomCode && saved.operatorSecret) {
            var res = await fetch('/api/arena/' + encodeURIComponent(saved.roomCode) + '?secret=' + encodeURIComponent(saved.operatorSecret));
            if (res.ok) {
              var data = await res.json();
              if (data && data.success) {
                roomCode = saved.roomCode;
                operatorSecret = saved.operatorSecret;
                var codeEl = document.getElementById('arenaCodeText');
                if (codeEl) codeEl.textContent = roomCode;
                if (data.fullPlayers) {
                  [1, 2].forEach(function(slot) {
                    if (data.fullPlayers[slot]) applyPlayerSubmission(slot, data.fullPlayers[slot]);
                  });
                }
                connectRoomEvents();
                pushLayoutToServer();
                return;
              }
            }
          }
        }
      } catch (e) {}
    }
    await createRoom();
  }

  async function pushLayoutToServer() {
    saveArenaLayout();
    if (!roomCode || !operatorSecret || !trackManager) return;
    try {
      await fetch('/api/arena/' + encodeURIComponent(roomCode) + '/layout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operatorSecret: operatorSecret,
          layout: {
            trackId: trackManager.trackId,
            robotMode: robotMode,
            startPose1: startPose1,
            startPose2: startPose2,
            finishPoint: trackManager.finishPoint,
            checkpoints: checkpoints,
            boxes: boxes,
            dropZones: dropZones
          }
        })
      });
    } catch (e) {}
  }

  async function pushControlToServer(action, speedFactor) {
    if (!roomCode || !operatorSecret) return;
    try {
      await fetch('/api/arena/' + encodeURIComponent(roomCode) + '/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operatorSecret: operatorSecret,
          action: action,
          speedFactor: speedFactor
        })
      });
    } catch (e) {}
  }

  async function pushTelemetry(simMs) {
    if (!roomCode || !operatorSecret) return;
    try {
      await fetch('/api/arena/' + encodeURIComponent(roomCode) + '/telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operatorSecret: operatorSecret,
          telemetry: {
            simTimeMs: simMs,
            winner: raceWinner,
            p1: { finished: lapState1.finished, finishTimeMs: lapState1.finishTimeMs },
            p2: { finished: lapState2.finished, finishTimeMs: lapState2.finishTimeMs }
          }
        })
      });
    } catch (e) {}
  }

  function drawRobotSprite(ctx, st, colorHex, label, badgeOffsetX, slot) {
    var phys = slot === 1 ? physics1 : physics2;
    var sens = slot === 1 ? sensorArray1 : sensorArray2;
    var pp = slot === 1 ? pickPlace1 : pickPlace2;
    var bridge = slot === 1 ? pinBridge1 : pinBridge2;
    var reading = slot === 1 ? lastReading1 : lastReading2;
    var ledOn = bridge ? bridge.getLedState() : false;
    var design = playerCustomDesign[slot];
    var imgObj = playerCustomImg[slot];

    if (design && design.enabled) {
      var lw = design.wheelL || design.leftWheel || { xMm: -20, yMm: -55 };
      var rw = design.wheelR || design.rightWheel || { xMm: -20, yMm: 55 };
      var axleX = (lw.xMm + rw.xMm) * 0.5;
      var axleY = (lw.yMm + rw.yMm) * 0.5;
      var lenMm = design.physicalLengthMm || 170;
      var rotDeg = design.imageRotationDeg || 0;
      var aspect = design.aspectRatio || 0.78;
      if (imgObj && imgObj.naturalWidth && imgObj.naturalHeight) {
        aspect = (rotDeg === 90 || rotDeg === 270)
          ? (imgObj.naturalWidth / imgObj.naturalHeight)
          : (imgObj.naturalHeight / imgObj.naturalWidth);
      }
      var widMm = lenMm * aspect;

      ctx.save();
      ctx.translate(st.xMm, st.yMm);
      ctx.rotate(st.theta);

      ctx.save();
      ctx.translate(-axleX, -axleY);
      if (imgObj && imgObj.complete && imgObj.naturalWidth > 0) {
        ctx.rotate((rotDeg * Math.PI) / 180);
        var drawW = (rotDeg === 90 || rotDeg === 270) ? widMm : lenMm;
        var drawH = (rotDeg === 90 || rotDeg === 270) ? lenMm : widMm;
        ctx.drawImage(imgObj, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
      } else {
        ctx.fillStyle = hexToRgba(colorHex, 0.85);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.roundRect(-lenMm * 0.5, -widMm * 0.5, lenMm, widMm, 12);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();

      var lx = ((design.ledPos && design.ledPos.xMm) || 0) - axleX;
      var ly = ((design.ledPos && design.ledPos.yMm) || 0) - axleY;
      ctx.fillStyle = ledOn ? '#facc15' : '#475569';
      ctx.beginPath();
      ctx.arc(lx, ly, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else {
      var W = (phys && phys.params && phys.params.trackWidthMm) || 135;
      var wheelD = (phys && phys.params && phys.params.wheelDiameterMm) || 65;
      var fwdOff = (sens && sens.config && sens.config.forwardOffsetMm) || 75;

      ctx.save();
      ctx.translate(st.xMm, st.yMm);
      ctx.rotate(st.theta);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(-wheelD * 0.45, -W * 0.5 - 10, wheelD * 0.9, 12);
      ctx.fillRect(-wheelD * 0.45, W * 0.5 - 2, wheelD * 0.9, 12);
      ctx.fillStyle = hexToRgba(colorHex, 0.88);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(-35, -W * 0.44, fwdOff + 30, W * 0.88, 14);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(fwdOff - 12, 0);
      ctx.lineTo(fwdOff - 32, -11);
      ctx.lineTo(fwdOff - 32, 11);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = ledOn ? '#facc15' : '#475569';
      ctx.beginPath();
      ctx.arc(-10, 0, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (robotMode === 'pick_place' && pp) {
      pp.drawGripperOnRobot(ctx, st.xMm, st.yMm, st.theta);
    }

    if (reading && reading.sensors && sens) {
      for (var i = 0; i < reading.sensors.length; i++) {
        var sp = reading.sensors[i];
        ctx.beginPath();
        ctx.arc(sp.xMm, sp.yMm, Math.max(4, (sens.config.spotRadiusMm || 3) + 1.5), 0, Math.PI * 2);
        ctx.fillStyle = sp.digital === 1 ? '#22c55e' : '#ef4444';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
      }
    }

    ctx.save();
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = colorHex;
    ctx.beginPath();
    ctx.roundRect(st.xMm + badgeOffsetX - 16, st.yMm - 68, 32, 19, 6);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, st.xMm + badgeOffsetX, st.yMm - 58);
    ctx.restore();
  }

  function drawArenaWorld(ctx) {
    if (trackManager.canvas) {
      ctx.drawImage(trackManager.canvas, 0, 0, trackManager.widthMm, trackManager.heightMm);
    }

    // Start P1 & P2 markers
    [
      { pose: startPose1, label: 'START P1', col: playersData[1].trailColor || '#0ea5e9' },
      { pose: startPose2, label: 'START P2', col: playersData[2].trailColor || '#ef4444' }
    ].forEach(function(item) {
      if (!item.pose) return;
      ctx.save();
      ctx.beginPath();
      ctx.arc(item.pose.xMm, item.pose.yMm, 24, 0, Math.PI * 2);
      ctx.fillStyle = hexToRgba(item.col, 0.22);
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = item.col;
      ctx.stroke();
      ctx.fillStyle = item.col;
      ctx.font = 'bold 16px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(item.label, item.pose.xMm, item.pose.yMm - 32);
      ctx.restore();
    });

    // Finish marker
    if (trackManager.finishPoint) {
      var fp = trackManager.finishPoint;
      ctx.save();
      ctx.beginPath();
      ctx.arc(fp.xMm, fp.yMm, fp.radiusMm || 60, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(239, 68, 68, 0.16)';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.setLineDash([10, 6]);
      ctx.strokeStyle = '#ef4444';
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#ef4444';
      ctx.font = 'bold 20px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('FINISH', fp.xMm, fp.yMm - (fp.radiusMm || 60) - 10);
      ctx.restore();
    }

    // Checkpoints dengan warna & tag pemilik
    checkpoints.forEach(function(cp, idx) {
      var col = ownerColor(cp.owner);
      ctx.save();
      ctx.beginPath();
      ctx.arc(cp.xMm, cp.yMm, 24, 0, Math.PI * 2);
      ctx.fillStyle = hexToRgba(col, 0.22);
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = col;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = col;
      ctx.font = 'bold 15px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('CP' + (idx + 1) + ' (' + ownerShortLabel(cp.owner) + ')', cp.xMm, cp.yMm - 30);
      ctx.restore();
    });

    // Box & Drop Zone (Pick & Place)
    if (robotMode === 'pick_place') {
      dropZones.forEach(function(dz, idx) {
        var col = dz.color || ownerColor(dz.owner);
        ctx.save();
        ctx.beginPath();
        ctx.arc(dz.xMm, dz.yMm, dz.radiusMm || 65, 0, Math.PI * 2);
        ctx.fillStyle = hexToRgba(col, 0.15);
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 5]);
        ctx.strokeStyle = col;
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = col;
        ctx.font = 'bold 15px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('DZ' + (idx + 1) + ' (' + ownerShortLabel(dz.owner) + ')', dz.xMm, dz.yMm - (dz.radiusMm || 65) - 8);
        ctx.restore();
      });

      function drawLiveBox(bx, by, bTheta, bw, bh, col, tagText, isPlaced) {
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(bTheta || 0);
        ctx.fillStyle = isPlaced ? 'rgba(34, 197, 94, 0.88)' : hexToRgba(col, 0.85);
        ctx.strokeStyle = isPlaced ? '#bbf7d0' : '#ffffff';
        ctx.lineWidth = 2;
        ctx.fillRect(-bw * 0.5, -bh * 0.5, bw, bh);
        ctx.strokeRect(-bw * 0.5, -bh * 0.5, bw, bh);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 12px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(tagText, 0, 4);
        ctx.restore();
      }

      boxes.forEach(function(b, idx) {
        var col = b.color || ownerColor(b.owner);
        var bw = b.widthMm || 40;
        var bh = b.heightMm || 40;
        var l1 = pickPlace1 && pickPlace1.boxes.find(function(x) { return x.id === b.id; });
        var l2 = pickPlace2 && pickPlace2.boxes.find(function(x) { return x.id === b.id; });

        if (b.owner === 'p1') {
          var src1 = l1 || b;
          drawLiveBox(src1.xMm, src1.yMm, src1.theta, bw, bh, col, 'B' + (idx + 1) + ' P1', src1.state === 'placed');
        } else if (b.owner === 'p2') {
          var src2 = l2 || b;
          drawLiveBox(src2.xMm, src2.yMm, src2.theta, bw, bh, col, 'B' + (idx + 1) + ' P2', src2.state === 'placed');
        } else {
          var p1Moved = l1 && (l1.state !== 'idle' || Math.hypot(l1.xMm - b.xMm, l1.yMm - b.yMm) > 2);
          var p2Moved = l2 && (l2.state !== 'idle' || Math.hypot(l2.xMm - b.xMm, l2.yMm - b.yMm) > 2);
          if (p1Moved && p2Moved) {
            drawLiveBox(l1.xMm, l1.yMm, l1.theta, bw, bh, col, 'B' + (idx + 1) + ' P1', l1.state === 'placed');
            drawLiveBox(l2.xMm, l2.yMm, l2.theta, bw, bh, col, 'B' + (idx + 1) + ' P2', l2.state === 'placed');
          } else {
            var srcBoth = p2Moved ? l2 : (l1 || b);
            drawLiveBox(srcBoth.xMm, srcBoth.yMm, srcBoth.theta, bw, bh, col, 'B' + (idx + 1) + ' P1+P2', srcBoth.state === 'placed');
          }
        }
      });
    }

    // Trails
    [
      { pts: trailPoints1, col: playersData[1].trailColor || '#0ea5e9' },
      { pts: trailPoints2, col: playersData[2].trailColor || '#ef4444' }
    ].forEach(function(tr) {
      if (tr.pts.length < 2) return;
      ctx.save();
      ctx.strokeStyle = hexToRgba(tr.col, 0.7);
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      tr.pts.forEach(function(p, i) {
        if (i === 0) ctx.moveTo(p[0], p[1]);
        else ctx.lineTo(p[0], p[1]);
      });
      ctx.stroke();
      ctx.restore();
    });

    // Robots
    if (physics1 && physics2) {
      var st1 = physics1.getState();
      var st2 = physics2.getState();
      var overlap = Math.hypot(st2.xMm - st1.xMm, st2.yMm - st1.yMm) < 45;
      drawRobotSprite(ctx, st1, playersData[1].trailColor || '#0ea5e9', 'P1', overlap ? -28 : 0, 1);
      drawRobotSprite(ctx, st2, playersData[2].trailColor || '#ef4444', 'P2', overlap ? 28 : 0, 2);
    }

    // Penggaris Kalibrasi Skala A -> B
    if (scalePtA) {
      ctx.save();
      if (scalePtB) {
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 4;
        ctx.setLineDash([12, 8]);
        ctx.beginPath();
        ctx.moveTo(scalePtA.xMm, scalePtA.yMm);
        ctx.lineTo(scalePtB.xMm, scalePtB.yMm);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      [
        { pt: scalePtA, label: 'A' },
        { pt: scalePtB, label: 'B' }
      ].forEach(function(item) {
        if (!item.pt) return;
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.arc(item.pt.xMm, item.pt.yMm, 14, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 14px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(item.label, item.pt.xMm, item.pt.yMm);
      });
      ctx.restore();
    }
  }

  function renderFrame() {
    requestAnimationFrame(renderFrame);
    var canvas = document.getElementById('arenaCanvas');
    if (!canvas || !trackManager) return;
    var wrap = canvas.parentElement;
    var vw = Math.max(200, wrap.clientWidth);
    var vh = Math.max(200, wrap.clientHeight);
    var fitScale = Math.min(vw / trackManager.widthMm, vh / trackManager.heightMm) * 0.94;
    var ctx = canvas.getContext('2d');

    if (followSplitMode && physics1 && physics2) {
      if (canvas.width !== vw || canvas.height !== vh) {
        canvas.width = vw;
        canvas.height = vh;
      }
      ctx.clearRect(0, 0, vw, vh);
      var halfW = Math.floor(vw * 0.5);
      var camScale = fitScale * Math.max(1.6, canvasZoom * 1.6);

      var st1 = physics1.getState();
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, halfW, vh);
      ctx.clip();
      ctx.translate(halfW * 0.5 - st1.xMm * camScale, vh * 0.5 - st1.yMm * camScale);
      ctx.scale(camScale, camScale);
      drawArenaWorld(ctx);
      ctx.restore();

      var st2 = physics2.getState();
      ctx.save();
      ctx.beginPath();
      ctx.rect(halfW, 0, vw - halfW, vh);
      ctx.clip();
      ctx.translate(halfW + (vw - halfW) * 0.5 - st2.xMm * camScale, vh * 0.5 - st2.yMm * camScale);
      ctx.scale(camScale, camScale);
      drawArenaWorld(ctx);
      ctx.restore();

      // Garis pemisah & label kamera kiri/kanan + Badge VS di tengah
      ctx.save();
      var divGrad = ctx.createLinearGradient(0, 0, 0, vh);
      divGrad.addColorStop(0, '#0ea5e9');
      divGrad.addColorStop(0.5, '#facc15');
      divGrad.addColorStop(1, '#ef4444');
      ctx.fillStyle = divGrad;
      ctx.fillRect(halfW - 1.5, 0, 3, vh);

      ctx.font = 'bold 12px Inter, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';

      ctx.fillStyle = 'rgba(14, 165, 233, 0.88)';
      ctx.beginPath();
      ctx.roundRect(12, 12, 130, 26, 6);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText('📷 PEMAIN 1', 22, 25);

      ctx.fillStyle = 'rgba(239, 68, 68, 0.88)';
      ctx.beginPath();
      ctx.roundRect(vw - 142, 12, 130, 26, 6);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.fillText('📷 PEMAIN 2', vw - 77, 25);

      // Lencana VS di tengah layar
      var vsX = halfW;
      var vsY = vh * 0.5;
      var vsGrad = ctx.createLinearGradient(vsX - 28, vsY - 28, vsX + 28, vsY + 28);
      vsGrad.addColorStop(0, '#0284c7');
      vsGrad.addColorStop(0.5, '#0f172a');
      vsGrad.addColorStop(1, '#dc2626');

      ctx.shadowColor = 'rgba(250, 204, 21, 0.55)';
      ctx.shadowBlur = 18;
      ctx.fillStyle = vsGrad;
      ctx.beginPath();
      ctx.arc(vsX, vsY, 28, 0, Math.PI * 2);
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#facc15';
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'italic 900 22px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('VS', vsX - 1, vsY + 1);
      ctx.restore();

      lastRenderTransform = { scale: camScale, offsetX: halfW * 0.5 - st1.xMm * camScale, offsetY: vh * 0.5 - st1.yMm * camScale };
      return;
    }

    var scale = fitScale * canvasZoom;
    var targetW = canvasZoom > 1.0 ? Math.max(vw, Math.ceil(trackManager.widthMm * scale + 24)) : vw;
    var targetH = canvasZoom > 1.0 ? Math.max(vh, Math.ceil(trackManager.heightMm * scale + 24)) : vh;
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    ctx.clearRect(0, 0, targetW, targetH);

    var offsetX = (targetW - trackManager.widthMm * scale) * 0.5;
    var offsetY = (targetH - trackManager.heightMm * scale) * 0.5;
    lastRenderTransform = { scale: scale, offsetX: offsetX, offsetY: offsetY };

    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);
    drawArenaWorld(ctx);
    ctx.restore();
  }

  function clientToMm(clientX, clientY) {
    var canvas = document.getElementById('arenaCanvas');
    var rect = canvas.getBoundingClientRect();
    return {
      xMm: (clientX - rect.left - lastRenderTransform.offsetX) / lastRenderTransform.scale,
      yMm: (clientY - rect.top - lastRenderTransform.offsetY) / lastRenderTransform.scale
    };
  }

  function setMode(mode) {
    placementMode = mode;
    var isCalib = (mode === 'calibrate_a' || mode === 'calibrate_b');
    var map = {
      pan: 'btnArenaModePan',
      start1: 'btnArenaModeStart1',
      start2: 'btnArenaModeStart2',
      finish: 'btnArenaModeFinish',
      cp: 'btnArenaModeCp',
      box: 'btnArenaModeBox',
      dz: 'btnArenaModeDz'
    };
    Object.keys(map).forEach(function(k) {
      var el = document.getElementById(map[k]);
      if (el) el.classList.toggle('active', k === mode);
    });
    var btnScale = document.getElementById('btnArenaScale');
    var scaleBar = document.getElementById('arenaScaleBar');
    if (btnScale) btnScale.classList.toggle('active', isCalib);
    if (scaleBar) {
      scaleBar.classList.toggle('hidden', !isCalib);
      scaleBar.style.display = isCalib ? 'flex' : 'none';
    }
    var canvas = document.getElementById('arenaCanvas');
    if (canvas) canvas.style.cursor = (mode === 'pan') ? 'grab' : 'crosshair';
  }

  function setCanvasZoom(nextZoom) {
    canvasZoom = Math.max(0.5, Math.min(4.0, Math.round(nextZoom * 100) / 100));
    var btnFit = document.getElementById('btnArenaZoomFit');
    if (btnFit) btnFit.textContent = 'Fit (' + Math.round(canvasZoom * 100) + '%)';
  }

  function rotateSelectedRobot(deltaDeg) {
    if (simEngine1 && simEngine1.running) return;
    var targetPose = (placementMode === 'start2') ? startPose2 : startPose1;
    if (!targetPose) return;
    var curDeg = Math.round(((targetPose.theta || 0) * 180) / Math.PI);
    var nextDeg = curDeg + deltaDeg;
    while (nextDeg > 180) nextDeg -= 360;
    while (nextDeg < -180) nextDeg += 360;
    targetPose.theta = (nextDeg * Math.PI) / 180;
    resetWorld();
    pushLayoutToServer();
  }

  function bindEvents() {
    document.getElementById('btnArenaCopyCode').addEventListener('click', function() {
      if (!roomCode) return;
      if (navigator.clipboard) navigator.clipboard.writeText(roomCode);
    });
    document.getElementById('btnArenaNewRoom').addEventListener('click', createRoom);

    var sidebarEl = document.getElementById('arenaSidebar');
    var btnToggleSb = document.getElementById('btnArenaToggleSidebar');
    var btnEdgeSb = document.getElementById('btnArenaSidebarEdgeToggle');
    var btnCloseSb = document.getElementById('btnArenaCloseSidebar');
    function setSidebarOpen(isOpen) {
      if (!sidebarEl) return;
      sidebarEl.classList.toggle('collapsed', !isOpen);
      if (btnToggleSb) btnToggleSb.classList.toggle('active', isOpen);
      if (btnEdgeSb) btnEdgeSb.textContent = isOpen ? '▶' : '◀';
    }
    if (btnToggleSb) {
      btnToggleSb.addEventListener('click', function() {
        setSidebarOpen(sidebarEl && sidebarEl.classList.contains('collapsed'));
      });
    }
    if (btnEdgeSb) {
      btnEdgeSb.addEventListener('click', function() {
        setSidebarOpen(sidebarEl && sidebarEl.classList.contains('collapsed'));
      });
    }
    if (btnCloseSb) {
      btnCloseSb.addEventListener('click', function() { setSidebarOpen(false); });
    }

    document.getElementById('btnArenaRun').addEventListener('click', function() {
      if (!simEngine1) return;
      var spd = parseFloat(document.getElementById('arenaSpeedSelect').value) || 1;
      simEngine1.setSpeed(spd);
      simEngine1.start();
      pushControlToServer('start', spd);
    });
    document.getElementById('btnArenaPause').addEventListener('click', function() {
      if (simEngine1) simEngine1.pause();
      pushControlToServer('pause');
    });
    document.getElementById('btnArenaReset').addEventListener('click', function() {
      resetWorld();
      pushControlToServer('reset');
    });
    document.getElementById('arenaSpeedSelect').addEventListener('change', function() {
      var spd = parseFloat(this.value) || 1;
      if (simEngine1) simEngine1.setSpeed(spd);
    });

    document.getElementById('arenaTrackSelect').addEventListener('change', function() {
      if (!trackManager) return;
      trackManager.setTrack(this.value);
      saveTrackAsset(null, null);
      var sp = trackManager.startPose;
      startPose1 = { xMm: sp.xMm, yMm: sp.yMm, theta: sp.theta || 0 };
      startPose2 = { xMm: Math.max(20, sp.xMm - 140), yMm: sp.yMm, theta: sp.theta || 0 };
      resetWorld();
      pushLayoutToServer();
    });

    document.getElementById('arenaTrackUpload').addEventListener('change', function(e) {
      var f = e.target.files && e.target.files[0];
      if (!f || !trackManager) return;
      var reader = new FileReader();
      if (f.name.toLowerCase().endsWith('.dxf')) {
        reader.onload = function(ev) {
          var dxfText = String(ev.target.result || '');
          trackManager.loadDxf(dxfText);
          saveTrackAsset('dxf', dxfText);
          resetWorld();
          pushLayoutToServer();
        };
        reader.readAsText(f);
      } else {
        reader.onload = function(ev) {
          var imgData = String(ev.target.result || '');
          var img = new Image();
          img.onload = function() {
            trackManager.loadCustomImage(img);
            saveTrackAsset('image', imgData);
            resetWorld();
            pushLayoutToServer();
          };
          img.src = imgData;
        };
        reader.readAsDataURL(f);
      }
    });

    var btnExportArena = document.getElementById('btnArenaExportConfig');
    if (btnExportArena) {
      btnExportArena.addEventListener('click', function() {
        if (!trackManager) return;
        var isCustom = (trackManager.trackId === 'custom' || trackManager.trackId === 'custom_image' || trackManager.trackId === 'custom_dxf');
        function finishExport(asset) {
          var payload = {
            version: 1,
            exportedAt: new Date().toISOString(),
            layout: {
              trackId: trackManager.trackId,
              widthMm: trackManager.widthMm,
              heightMm: trackManager.heightMm,
              robotMode: robotMode,
              startPose1: startPose1,
              startPose2: startPose2,
              finishPoint: trackManager.finishPoint,
              checkpoints: checkpoints,
              boxes: boxes,
              dropZones: dropZones,
              defaultOwner: defaultOwner,
              canvasZoom: canvasZoom
            },
            customTrack: isCustom ? (asset || null) : null
          };
          var blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url;
          a.download = 'arduiblok-arena-' + (roomCode || 'config') + '.json';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(function() { URL.revokeObjectURL(url); }, 1000);
        }
        if (isCustom) loadTrackAsset(finishExport);
        else finishExport(null);
      });
    }

    var inpImportArena = document.getElementById('arenaImportConfigInput');
    if (inpImportArena) {
      inpImportArena.addEventListener('change', function(e) {
        var f = e.target.files && e.target.files[0];
        if (!f || !trackManager) return;
        var reader = new FileReader();
        reader.onload = function(ev) {
          try {
            var parsed = JSON.parse(String(ev.target.result || ''));
            if (!parsed || !parsed.layout) {
              alert('Format file konfigurasi Arena tidak valid.');
              return;
            }
            var lay = parsed.layout;
            if (typeof localStorage !== 'undefined') {
              localStorage.setItem(STORAGE_LAYOUT_KEY, JSON.stringify(lay));
            }
            var ct = parsed.customTrack;
            if (ct && ct.data) {
              saveTrackAsset(ct.type, ct.data);
              isRestoringCustomTrack = true;
              if (ct.type === 'dxf') {
                trackManager.loadDxf(ct.data);
                if (lay.widthMm && trackManager.widthMm && Math.abs(lay.widthMm - trackManager.widthMm) > 1) {
                  trackManager.rescaleTrack(lay.widthMm / trackManager.widthMm);
                }
                applyRestoredLayoutSync(true);
                isRestoringCustomTrack = false;
                resetWorld();
                renderObjectsSidebar();
                pushLayoutToServer();
              } else {
                var img = new Image();
                img.onload = function() {
                  trackManager.loadCustomImage(img, lay.widthMm || undefined, lay.heightMm || undefined);
                  applyRestoredLayoutSync(true);
                  isRestoringCustomTrack = false;
                  resetWorld();
                  renderObjectsSidebar();
                  pushLayoutToServer();
                };
                img.src = ct.data;
              }
            } else {
              saveTrackAsset(null, null);
              applyRestoredLayoutSync(false);
              resetWorld();
              renderObjectsSidebar();
              pushLayoutToServer();
            }
          } catch (err) {
            alert('Gagal membaca file Arena: ' + err.message);
          }
        };
        reader.readAsText(f);
        inpImportArena.value = '';
      });
    }

    document.getElementById('arenaRobotModeSelect').addEventListener('change', function() {
      robotMode = this.value === 'pick_place' ? 'pick_place' : 'line_only';
      renderObjectsSidebar();
      resetWorld();
      pushLayoutToServer();
    });

    document.getElementById('arenaOwnerSelect').addEventListener('change', function() {
      defaultOwner = this.value;
      if (activeObj) {
        var arr = activeObj.type === 'cp' ? checkpoints : (activeObj.type === 'box' ? boxes : dropZones);
        var found = arr.find(function(x) { return x.id === activeObj.id; });
        if (found) {
          found.owner = defaultOwner;
          syncPickPlaceManagers();
          renderObjectsSidebar();
          pushLayoutToServer();
        }
      }
    });

    document.getElementById('btnArenaModePan').addEventListener('click', function() { setMode('pan'); });
    document.getElementById('btnArenaModeStart1').addEventListener('click', function() { setMode('start1'); });
    document.getElementById('btnArenaModeStart2').addEventListener('click', function() { setMode('start2'); });
    document.getElementById('btnArenaRotLeft').addEventListener('click', function() { rotateSelectedRobot(-15); });
    document.getElementById('btnArenaRotRight').addEventListener('click', function() { rotateSelectedRobot(15); });
    document.getElementById('btnArenaModeFinish').addEventListener('click', function() { setMode('finish'); });
    var inpFinR = document.getElementById('arenaFinishRadiusInput');
    if (inpFinR) {
      if (trackManager && trackManager.finishPoint) {
        inpFinR.value = Math.round(trackManager.finishPoint.radiusMm || 60);
      }
      inpFinR.addEventListener('input', function() {
        if (!trackManager || !trackManager.finishPoint) return;
        var r = Math.max(20, Math.min(500, Number(inpFinR.value) || 60));
        trackManager.finishPoint.radiusMm = r;
        saveArenaLayout();
      });
      inpFinR.addEventListener('change', function() {
        if (!trackManager || !trackManager.finishPoint) return;
        var r = Math.max(20, Math.min(500, Number(inpFinR.value) || 60));
        trackManager.finishPoint.radiusMm = r;
        inpFinR.value = r;
        pushLayoutToServer();
      });
    }
    document.getElementById('btnArenaModeCp').addEventListener('click', function() { setMode('cp'); });
    document.getElementById('btnArenaModeBox').addEventListener('click', function() { setMode('box'); });
    document.getElementById('btnArenaModeDz').addEventListener('click', function() { setMode('dz'); });

    var btnFollowSplit = document.getElementById('btnArenaFollowSplit');
    if (btnFollowSplit) {
      btnFollowSplit.addEventListener('click', function() {
        followSplitMode = !followSplitMode;
        btnFollowSplit.classList.toggle('active', followSplitMode);
      });
    }
    document.getElementById('btnArenaZoomOut').addEventListener('click', function() { setCanvasZoom(canvasZoom - 0.25); });
    document.getElementById('btnArenaZoomIn').addEventListener('click', function() { setCanvasZoom(canvasZoom + 0.25); });
    document.getElementById('btnArenaZoomFit').addEventListener('click', function() { setCanvasZoom(1.0); });

    document.getElementById('btnArenaScale').addEventListener('click', function() {
      scalePtA = null;
      scalePtB = null;
      document.getElementById('arenaScaleStatus').textContent = 'Langkah 1/2: Klik Titik A pada track...';
      document.getElementById('btnArenaApplyScale').disabled = true;
      setMode('calibrate_a');
    });
    document.getElementById('btnArenaCancelScale').addEventListener('click', function() {
      scalePtA = null;
      scalePtB = null;
      setMode('pan');
    });
    document.getElementById('btnArenaApplyScale').addEventListener('click', function() {
      if (!trackManager || !scalePtA || !scalePtB) return;
      var measuredMm = Math.hypot(scalePtB.xMm - scalePtA.xMm, scalePtB.yMm - scalePtA.yMm);
      if (measuredMm < 10) return;
      var rawVal = parseFloat(document.getElementById('arenaScaleInput').value) || 0;
      var unit = document.getElementById('arenaScaleUnit').value || 'm';
      var mult = unit === 'm' ? 1000 : (unit === 'cm' ? 10 : 1);
      var realMm = rawVal * mult;
      if (!isFinite(realMm) || realMm <= 0) return;
      var ratio = realMm / measuredMm;
      trackManager.rescaleTrack(ratio);
      if (startPose1) { startPose1.xMm *= ratio; startPose1.yMm *= ratio; }
      if (startPose2) { startPose2.xMm *= ratio; startPose2.yMm *= ratio; }
      checkpoints.forEach(function(cp) { cp.xMm *= ratio; cp.yMm *= ratio; });
      boxes.forEach(function(b) { b.xMm *= ratio; b.yMm *= ratio; });
      dropZones.forEach(function(d) { d.xMm *= ratio; d.yMm *= ratio; });
      scalePtA = null;
      scalePtB = null;
      setMode('pan');
      resetWorld();
      pushLayoutToServer();
    });

    document.getElementById('btnArenaAddCp').addEventListener('click', function() {
      var item = { id: nextObjId++, xMm: 1200 + checkpoints.length * 60, yMm: 1120, theta: 0, owner: defaultOwner };
      checkpoints.push(item);
      activeObj = { type: 'cp', id: item.id };
      setMode('cp');
      renderObjectsSidebar();
      pushLayoutToServer();
    });
    document.getElementById('btnArenaAddBox').addEventListener('click', function() {
      robotMode = 'pick_place';
      document.getElementById('arenaRobotModeSelect').value = 'pick_place';
      var bw = Math.max(10, Math.min(300, Number((document.getElementById('arenaBoxWInput') || {}).value) || 40));
      var bh = Math.max(10, Math.min(300, Number((document.getElementById('arenaBoxHInput') || {}).value) || 40));
      var bcol = (document.getElementById('arenaBoxColorInput') || {}).value || '#f59e0b';
      var item = { id: nextObjId++, xMm: 1450 + boxes.length * 50, yMm: 1120, widthMm: bw, heightMm: bh, color: bcol, owner: defaultOwner };
      boxes.push(item);
      activeObj = { type: 'box', id: item.id };
      setMode('box');
      syncPickPlaceManagers();
      renderObjectsSidebar();
      pushLayoutToServer();
    });
    document.getElementById('btnArenaAddDz').addEventListener('click', function() {
      robotMode = 'pick_place';
      document.getElementById('arenaRobotModeSelect').value = 'pick_place';
      var dzR = Math.max(20, Math.min(500, Number((document.getElementById('arenaDzRadiusInput') || {}).value) || 65));
      var dzCol = (document.getElementById('arenaDzColorInput') || {}).value || '#10b981';
      var item = { id: nextObjId++, xMm: 1500 + dropZones.length * 80, yMm: 950, radiusMm: dzR, color: dzCol, owner: defaultOwner };
      dropZones.push(item);
      activeObj = { type: 'dz', id: item.id };
      setMode('dz');
      syncPickPlaceManagers();
      renderObjectsSidebar();
      pushLayoutToServer();
    });

    var inpBoxW = document.getElementById('arenaBoxWInput');
    var inpBoxH = document.getElementById('arenaBoxHInput');
    var inpBoxColor = document.getElementById('arenaBoxColorInput');
    var inpDzR = document.getElementById('arenaDzRadiusInput');
    var inpDzColor = document.getElementById('arenaDzColorInput');

    if (inpBoxColor) {
      inpBoxColor.addEventListener('input', function() {
        if (!boxes.length) return;
        var targetBox = (activeObj && activeObj.type === 'box' && boxes.find(function(b) { return b.id === activeObj.id; })) || boxes[0];
        targetBox.color = inpBoxColor.value;
        saveArenaLayout();
      });
      inpBoxColor.addEventListener('change', function() {
        if (!boxes.length) return;
        var targetBox = (activeObj && activeObj.type === 'box' && boxes.find(function(b) { return b.id === activeObj.id; })) || boxes[0];
        targetBox.color = inpBoxColor.value;
        pushLayoutToServer();
      });
    }
    if (inpDzColor) {
      inpDzColor.addEventListener('input', function() {
        if (!dropZones.length) return;
        var targetDz = (activeObj && activeObj.type === 'dz' && dropZones.find(function(d) { return d.id === activeObj.id; })) || dropZones[0];
        targetDz.color = inpDzColor.value;
        saveArenaLayout();
      });
      inpDzColor.addEventListener('change', function() {
        if (!dropZones.length) return;
        var targetDz = (activeObj && activeObj.type === 'dz' && dropZones.find(function(d) { return d.id === activeObj.id; })) || dropZones[0];
        targetDz.color = inpDzColor.value;
        pushLayoutToServer();
      });
    }

    function updateActiveBoxSize(pushServer) {
      if (!boxes.length) return;
      var targetBox = (activeObj && activeObj.type === 'box' && boxes.find(function(b) { return b.id === activeObj.id; })) || boxes[0];
      targetBox.widthMm = Math.max(10, Math.min(300, Number(inpBoxW ? inpBoxW.value : 40) || 40));
      targetBox.heightMm = Math.max(10, Math.min(300, Number(inpBoxH ? inpBoxH.value : 40) || 40));
      syncPickPlaceManagers();
      saveArenaLayout();
      if (pushServer) pushLayoutToServer();
    }
    if (inpBoxW) {
      inpBoxW.addEventListener('input', function() { updateActiveBoxSize(false); });
      inpBoxW.addEventListener('change', function() { updateActiveBoxSize(true); });
    }
    if (inpBoxH) {
      inpBoxH.addEventListener('input', function() { updateActiveBoxSize(false); });
      inpBoxH.addEventListener('change', function() { updateActiveBoxSize(true); });
    }
    if (inpDzR) {
      inpDzR.addEventListener('input', function() {
        if (!dropZones.length) return;
        var targetDz = (activeObj && activeObj.type === 'dz' && dropZones.find(function(d) { return d.id === activeObj.id; })) || dropZones[0];
        targetDz.radiusMm = Math.max(20, Math.min(500, Number(inpDzR.value) || 65));
        syncPickPlaceManagers();
        saveArenaLayout();
      });
      inpDzR.addEventListener('change', function() {
        if (!dropZones.length) return;
        var targetDz = (activeObj && activeObj.type === 'dz' && dropZones.find(function(d) { return d.id === activeObj.id; })) || dropZones[0];
        targetDz.radiusMm = Math.max(20, Math.min(500, Number(inpDzR.value) || 65));
        inpDzR.value = targetDz.radiusMm;
        syncPickPlaceManagers();
        pushLayoutToServer();
      });
    }

    var canvas = document.getElementById('arenaCanvas');
    function handleCanvasMove(clientX, clientY) {
      if (!trackManager || placementMode === 'pan') return;
      var pt = clientToMm(clientX, clientY);
      var x = Math.max(20, Math.min(trackManager.widthMm - 20, pt.xMm));
      var y = Math.max(20, Math.min(trackManager.heightMm - 20, pt.yMm));

      if (placementMode === 'start1') {
        startPose1 = { xMm: x, yMm: y, theta: (startPose1 && startPose1.theta) || 0 };
        resetWorld();
      } else if (placementMode === 'start2') {
        startPose2 = { xMm: x, yMm: y, theta: (startPose2 && startPose2.theta) || 0 };
        resetWorld();
      } else if (placementMode === 'finish') {
        var prevFinishR = (trackManager.finishPoint && trackManager.finishPoint.radiusMm) || 60;
        trackManager.setFinishPoint(x, y);
        if (trackManager.finishPoint) trackManager.finishPoint.radiusMm = prevFinishR;
      } else if (placementMode === 'cp' && checkpoints.length > 0) {
        var cp = (activeObj && activeObj.type === 'cp' && checkpoints.find(function(c) { return c.id === activeObj.id; })) || checkpoints[0];
        cp.xMm = x; cp.yMm = y;
      } else if (placementMode === 'box' && boxes.length > 0) {
        var b = (activeObj && activeObj.type === 'box' && boxes.find(function(c) { return c.id === activeObj.id; })) || boxes[0];
        b.xMm = x; b.yMm = y;
        syncPickPlaceManagers();
      } else if (placementMode === 'dz' && dropZones.length > 0) {
        var d = (activeObj && activeObj.type === 'dz' && dropZones.find(function(c) { return c.id === activeObj.id; })) || dropZones[0];
        d.xMm = x; d.yMm = y;
        syncPickPlaceManagers();
      }
    }

    var isPanning = false;
    var panStartX = 0;
    var panStartY = 0;
    var panScrollL = 0;
    var panScrollT = 0;

    canvas.addEventListener('mousedown', function(e) {
      if (simEngine1 && simEngine1.running) return;
      if (placementMode === 'calibrate_a') {
        scalePtA = clientToMm(e.clientX, e.clientY);
        scalePtB = null;
        document.getElementById('arenaScaleStatus').textContent = 'Langkah 2/2: Klik Titik B pada track...';
        document.getElementById('btnArenaApplyScale').disabled = true;
        setMode('calibrate_b');
        return;
      }
      if (placementMode === 'calibrate_b') {
        scalePtB = clientToMm(e.clientX, e.clientY);
        var distPx = Math.round(Math.hypot(scalePtB.xMm - scalePtA.xMm, scalePtB.yMm - scalePtA.yMm));
        document.getElementById('arenaScaleStatus').textContent = 'Jarak terukur: ' + distPx + ' mm -> Masukkan jarak asli & klik Terapkan';
        document.getElementById('btnArenaApplyScale').disabled = false;
        return;
      }
      if (placementMode === 'pan') {
        isPanning = true;
        panStartX = e.clientX;
        panStartY = e.clientY;
        var wrap = canvas.parentElement;
        panScrollL = wrap ? wrap.scrollLeft : 0;
        panScrollT = wrap ? wrap.scrollTop : 0;
        canvas.style.cursor = 'grabbing';
        return;
      }
      if (placementMode === 'cp' || placementMode === 'box' || placementMode === 'dz') {
        var ptPick = clientToMm(e.clientX, e.clientY);
        var arrPick = placementMode === 'cp' ? checkpoints : (placementMode === 'box' ? boxes : dropZones);
        var bestPick = null;
        var bestDist = 140;
        arrPick.forEach(function(item) {
          var d = Math.hypot(item.xMm - ptPick.xMm, item.yMm - ptPick.yMm);
          if (d <= bestDist) {
            bestDist = d;
            bestPick = item;
          }
        });
        if (bestPick) {
          selectArenaObject(placementMode, bestPick.id, false);
        }
      }
      isDragging = true;
      handleCanvasMove(e.clientX, e.clientY);
    });
    window.addEventListener('mousemove', function(e) {
      if (isPanning) {
        var wrap = canvas.parentElement;
        if (wrap) {
          wrap.scrollLeft = panScrollL - (e.clientX - panStartX);
          wrap.scrollTop = panScrollT - (e.clientY - panStartY);
        }
        return;
      }
      if (isDragging) handleCanvasMove(e.clientX, e.clientY);
    });
    window.addEventListener('mouseup', function() {
      if (isPanning) {
        isPanning = false;
        canvas.style.cursor = (placementMode === 'pan') ? 'grab' : 'crosshair';
      }
      if (isDragging) {
        isDragging = false;
        pushLayoutToServer();
      }
    });
    canvas.parentElement.addEventListener('wheel', function(e) {
      if (e.ctrlKey) {
        e.preventDefault();
        setCanvasZoom(canvasZoom + (e.deltaY < 0 ? 0.2 : -0.2));
      }
    }, { passive: false });
  }

  var adminCloudCache = [];
  var adminTokenCache = null;

  function escHtml(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function renderAdminProjectsForSlot(slot) {
    var selUser = document.getElementById('arenaP' + slot + 'UserSelect');
    var selProj = document.getElementById('arenaP' + slot + 'ProjSelect');
    if (!selUser || !selProj) return;
    var owner = selUser.value;
    if (!owner) {
      selProj.innerHTML = '<option value="">-- Pilih User Dulu --</option>';
      return;
    }
    var items = adminCloudCache.filter(function(p) { return p.owner === owner; });
    if (items.length === 0) {
      selProj.innerHTML = '<option value="">-- Tidak ada proyek --</option>';
      return;
    }
    var opts = '<option value="">-- Pilih Nama Proyek --</option>';
    items.forEach(function(item) {
      var val = (item.isAdmin ? 'admin:' : 'user:') + item.id;
      opts += '<option value="' + escHtml(val) + '">' + escHtml(item.name) + '</option>';
    });
    selProj.innerHTML = opts;
  }

  async function loadAdminCloudProjectIntoSlot(slot) {
    var selUser = document.getElementById('arenaP' + slot + 'UserSelect');
    var selProj = document.getElementById('arenaP' + slot + 'ProjSelect');
    var elStat = document.getElementById('arenaP' + slot + 'CloudStatus');
    var btn = document.getElementById('btnArenaP' + slot + 'LoadCloud');
    if (!selProj || !adminTokenCache) return;

    var val = selProj.value;
    if (!val) {
      if (elStat) elStat.textContent = 'Pilih proyek dulu';
      return;
    }
    var isAdm = val.indexOf('admin:') === 0;
    var projId = val.replace(/^(admin:|user:)/, '');
    var projName = selProj.options[selProj.selectedIndex] ? selProj.options[selProj.selectedIndex].textContent : 'Proyek';
    var ownerName = (selUser && selUser.value) || ('Pemain ' + slot);

    if (btn) btn.disabled = true;
    if (elStat) elStat.textContent = 'Mengambil...';
    try {
      var url = (isAdm ? '/api/admin/projects/' : '/api/projects/') + encodeURIComponent(projId);
      var res = await fetch(url, { headers: { 'Authorization': 'Bearer ' + adminTokenCache } });
      var data = await res.json();
      var proj = data && (data.project || data);
      var codeStr = proj && (proj.cppCode || proj.code || '');
      if (!codeStr) {
        if (elStat) elStat.textContent = 'Kode C++ kosong';
        return;
      }

      if (elStat) elStat.textContent = 'Mengkompilasi...';
      var fqbn = (proj.board === 'arduino_nano') ? 'arduino:avr:nano' : 'arduino:avr:uno';
      var resComp = await fetch('/compile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: codeStr, fqbn: fqbn })
      });
      var comp = await resComp.json();
      if (!comp.success) {
        if (elStat) elStat.textContent = 'Gagal kompilasi';
        return;
      }

      var parsedMeta = (root.ArduiBlokPinBridge && typeof root.ArduiBlokPinBridge.parseRobotMetaFromIno === 'function')
        ? root.ArduiBlokPinBridge.parseRobotMetaFromIno(codeStr)
        : null;
      var sensorCfg = parsedMeta ? {
        mode: parsedMeta.sensors.mode,
        count: parsedMeta.sensors.pins.length
      } : null;

      applyPlayerSubmission(slot, {
        playerName: ownerName + ' (' + projName + ')',
        hex: comp.hex,
        trailColor: (playersData[slot] && playersData[slot].trailColor) || (slot === 1 ? '#0ea5e9' : '#ef4444'),
        robotConfig: parsedMeta || null,
        sensorConfig: sensorCfg
      });
      if (elStat) elStat.textContent = 'Siap: ' + projName;
    } catch (err) {
      if (elStat) elStat.textContent = 'Gagal memuat';
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function initAdminCloudPicker() {
    if (typeof localStorage === 'undefined') return;
    var token = localStorage.getItem('arduiblok_token');
    if (!token) return;
    try {
      var resMe = await fetch('/api/auth/me', {
        headers: { 'Authorization': 'Bearer ' + token }
      });
      if (!resMe.ok) return;
      var meData = await resMe.json();
      if (!meData || !meData.user || !meData.user.isAdmin) return;

      adminTokenCache = token;
      var headers = { 'Authorization': 'Bearer ' + token };
      adminCloudCache = [];

      var resAdm = await fetch('/api/admin/projects', { headers: headers });
      if (resAdm.ok) {
        var dataAdm = await resAdm.json();
        if (dataAdm && Array.isArray(dataAdm.projects)) {
          dataAdm.projects.forEach(function(p) {
            adminCloudCache.push({
              id: p.id,
              name: p.name || p.title || 'Proyek Tanpa Nama',
              owner: p.ownerUsername || p.username || p.ownerEmail || 'Tanpa Nama',
              isAdmin: true
            });
          });
        }
      }

      var resOwn = await fetch('/api/projects', { headers: headers });
      if (resOwn.ok) {
        var dataOwn = await resOwn.json();
        if (dataOwn && Array.isArray(dataOwn.projects)) {
          var seen = {};
          adminCloudCache.forEach(function(x) { seen[String(x.id)] = true; });
          dataOwn.projects.forEach(function(p) {
            if (!seen[String(p.id)]) {
              adminCloudCache.push({
                id: p.id,
                name: p.name || p.title || 'Proyek Tanpa Nama',
                owner: meData.user.username || 'Admin',
                isAdmin: false
              });
            }
          });
        }
      }

      var ownersMap = {};
      adminCloudCache.forEach(function(item) { ownersMap[item.owner] = true; });
      var owners = Object.keys(ownersMap).sort(function(a, b) { return a.localeCompare(b); });
      var uOpts = '<option value="">-- Pilih Nama User --</option>';
      owners.forEach(function(o) {
        uOpts += '<option value="' + escHtml(o) + '">' + escHtml(o) + '</option>';
      });

      [1, 2].forEach(function(slot) {
        var box = document.getElementById('arenaP' + slot + 'AdminCloud');
        var selU = document.getElementById('arenaP' + slot + 'UserSelect');
        var btnL = document.getElementById('btnArenaP' + slot + 'LoadCloud');
        if (box) box.classList.remove('hidden');
        if (selU) {
          selU.innerHTML = uOpts;
          selU.addEventListener('change', function() { renderAdminProjectsForSlot(slot); });
        }
        if (btnL) {
          btnL.addEventListener('click', function() { loadAdminCloudProjectIntoSlot(slot); });
        }
        renderAdminProjectsForSlot(slot);
      });
    } catch (e) {}
  }

  document.addEventListener('DOMContentLoaded', function() {
    initEngines();
    bindEvents();
    renderPlayersSidebar();
    renderObjectsSidebar();
    restoreOrCreateRoom();
    initAdminCloudPicker();
    renderFrame();
  });
})(typeof window !== 'undefined' ? window : this);
