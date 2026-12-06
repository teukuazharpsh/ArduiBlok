/**
 * ArduiBlok — Line Follower Simulator UI Controller (public/simulator/sim_ui.js)
 * Connects SimEngine, RobotPhysics, TrackManager, SensorArray, and PinBridge
 * to the Simulator Modal UI, Canvas Renderer, Telemetry, Config Panels, and /compile.
 */

(function(root) {
  'use strict';

  var simEngine = null;
  var physics = null;
  var trackManager = null;
  var sensorArray = null;
  var pinBridge = null;
  var pickPlace = null;

  var robotMode = (typeof localStorage !== 'undefined' && localStorage.getItem('arduiblok_sim_robot_mode')) || 'line_only';
  var lastPickPlaceStatus = null;
  var TRACK_STORAGE_KEY = 'arduiblok_sim_track_state';
  var followRobotMode = false;
  var robotKeyboardSelected = false;
  var checkpoints = [];
  var activeCheckpointId = null;
  var lastReachedCheckpointId = null;
  var _nextCheckpointId = 1;
  var liveBroadcastChannel = (typeof BroadcastChannel !== 'undefined') ? new BroadcastChannel('arduiblok_sim_live') : null;
  var popoutHasConnected = false;

  // Mode Adu 2 Robot (1v1 Race)
  var raceMode = false;
  var simEngine2 = null;
  var physics2 = null;
  var sensorArray2 = null;
  var pinBridge2 = null;
  var trailPoints2 = [];
  var trailColor1 = '#0ea5e9';
  var trailColor2 = '#ef4444';
  var r2ProgramName = '';
  var r2Ready = false;
  var lastCmds2 = { left: { duty: 0, dir: 0 }, right: { duty: 0, dir: 0 } };
  var lastReading2 = null;
  var lapState2 = {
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
  var raceWinner = null;
  var startPose2 = null;

  function isConfiguringR2() {
    var sel = document.getElementById('simRaceTargetSelect');
    return Boolean(raceMode && sel && sel.value === 'r2');
  }

  function ensureStartPose2() {
    if (!trackManager) return { xMm: 1100, yMm: 1120, theta: 0 };
    if (!startPose2) {
      var sp = trackManager.startPose || { xMm: 1100, yMm: 1120, theta: 0 };
      var th = sp.theta || 0;
      var ox = sp.xMm - Math.cos(th) * 140;
      var oy = sp.yMm - Math.sin(th) * 140;
      if (ox < 40 || ox > trackManager.widthMm - 40 || oy < 40 || oy > trackManager.heightMm - 40) {
        ox = sp.xMm + Math.cos(th) * 140;
        oy = sp.yMm + Math.sin(th) * 140;
      }
      startPose2 = {
        xMm: Math.max(20, Math.min(trackManager.widthMm - 20, ox)),
        yMm: Math.max(20, Math.min(trackManager.heightMm - 20, oy)),
        theta: th
      };
    }
    return startPose2;
  }

  function createEmptyLapState() {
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

  function hexToRgba(hex, alpha) {
    var clean = String(hex || '#0ea5e9').replace('#', '').trim();
    if (clean.length === 3) {
      clean = clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2];
    }
    var r = parseInt(clean.slice(0, 2), 16);
    var g = parseInt(clean.slice(2, 4), 16);
    var b = parseInt(clean.slice(4, 6), 16);
    if (!isFinite(r) || !isFinite(g) || !isFinite(b)) {
      return 'rgba(14, 165, 233, ' + alpha + ')';
    }
    return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + alpha + ')';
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
        if (st.bestLapMs === null || st.finishTimeMs < st.bestLapMs) {
          st.bestLapMs = st.finishTimeMs;
        }
      }
    } else {
      var fl = tm.finishLine;
      if (fl) {
        var dx = xMm - fl.xMm;
        var dy = yMm - fl.yMm;
        var signedDist = dx * fl.nx + dy * fl.ny;
        var perpDist = Math.abs(-dx * fl.ny + dy * fl.nx);
        if (Math.abs(signedDist) > 120 && distToFinish > 120) {
          st._leftFinishArea = true;
        }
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
              if (st.bestLapMs === null || lapTime < st.bestLapMs) {
                st.bestLapMs = lapTime;
              }
            }
            st.currentLapStartMs = simTimeMs;
          }
        }
        st._prevSide = signedDist;
      }
    }
    return st;
  }

  function broadcastTrackSnapshot() {
    if (!liveBroadcastChannel || !popoutHasConnected || !trackManager || !trackManager.canvas) return;
    try {
      var dataUrl = trackManager.canvas.toDataURL('image/png');
      var customRobotImgUrl = null;
      if (customRobotData && customRobotData.enabled && customRobotData.imageDataUrl) {
        customRobotImgUrl = customRobotData.imageDataUrl;
      }
      liveBroadcastChannel.postMessage({
        type: 'track_snapshot',
        trackId: trackManager.trackId,
        widthMm: trackManager.widthMm,
        heightMm: trackManager.heightMm,
        dataUrl: dataUrl,
        customRobotImgUrl: customRobotImgUrl
      });
    } catch (e) {}
  }

  function openSimAssetDb(cb) {
    if (typeof indexedDB === 'undefined') { cb(null); return; }
    try {
      var req = indexedDB.open('arduiblok_sim_db', 1);
      req.onupgradeneeded = function(ev) {
        var db = ev.target.result;
        if (!db.objectStoreNames.contains('assets')) {
          db.createObjectStore('assets');
        }
      };
      req.onsuccess = function(ev) { cb(ev.target.result); };
      req.onerror = function() { cb(null); };
    } catch (e) {
      cb(null);
    }
  }

  function saveTrackAsset(key, value) {
    openSimAssetDb(function(db) {
      if (!db) return;
      try {
        var tx = db.transaction('assets', 'readwrite');
        tx.objectStore('assets').put(value, key);
      } catch (e) {}
    });
  }

  function loadTrackAsset(key, cb) {
    openSimAssetDb(function(db) {
      if (!db) { cb(null); return; }
      try {
        var tx = db.transaction('assets', 'readonly');
        var req = tx.objectStore('assets').get(key);
        req.onsuccess = function() { cb(req.result || null); };
        req.onerror = function() { cb(null); };
      } catch (e) {
        cb(null);
      }
    });
  }

  function savePersistedTrackState() {
    if (!trackManager || typeof localStorage === 'undefined') return;
    try {
      var payload = {
        trackId: trackManager.trackId || 'oval',
        widthMm: Math.round(trackManager.widthMm),
        heightMm: Math.round(trackManager.heightMm),
        lineWidthMm: trackManager.lineWidthMm || 20,
        startPose: trackManager.startPose ? {
          xMm: Math.round(trackManager.startPose.xMm),
          yMm: Math.round(trackManager.startPose.yMm),
          theta: trackManager.startPose.theta || 0
        } : null,
        finishPoint: trackManager.finishPoint ? {
          xMm: Math.round(trackManager.finishPoint.xMm),
          yMm: Math.round(trackManager.finishPoint.yMm),
          radiusMm: trackManager.finishPoint.radiusMm || 60
        } : null,
        checkpoints: checkpoints.map(function(cp) {
          return {
            id: cp.id,
            xMm: Math.round(cp.xMm),
            yMm: Math.round(cp.yMm),
            theta: cp.theta || 0
          };
        }),
        activeCheckpointId: activeCheckpointId
      };
      localStorage.setItem(TRACK_STORAGE_KEY, JSON.stringify(payload));
    } catch (e) {}
  }

  function applySavedPoseAndRefresh(saved) {
    if (!trackManager || !saved) return;
    if (saved.startPose) {
      trackManager.setStartPose(saved.startPose.xMm, saved.startPose.yMm, saved.startPose.theta || 0, false);
    }
    if (saved.finishPoint) {
      trackManager.setFinishPoint(saved.finishPoint.xMm, saved.finishPoint.yMm, saved.finishPoint.radiusMm);
    }
    if (Array.isArray(saved.checkpoints)) {
      checkpoints = saved.checkpoints.map(function(cp, idx) {
        var cid = Number(cp.id) || (idx + 1);
        if (cid >= _nextCheckpointId) _nextCheckpointId = cid + 1;
        return {
          id: cid,
          xMm: Number(cp.xMm) || 0,
          yMm: Number(cp.yMm) || 0,
          theta: Number(cp.theta) || 0
        };
      });
      activeCheckpointId = saved.activeCheckpointId || (checkpoints[0] ? checkpoints[0].id : null);
    }
    resetSimulationWorld();
    updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
  }

  function restorePersistedTrackState() {
    if (!trackManager || typeof localStorage === 'undefined') return;
    try {
      var raw = localStorage.getItem(TRACK_STORAGE_KEY);
      if (!raw) return;
      var saved = JSON.parse(raw);
      if (!saved || !saved.trackId) return;

      if (saved.trackId === 'custom') {
        loadTrackAsset('custom_track_image', function(dataUrl) {
          if (!dataUrl || !trackManager) return;
          var img = new Image();
          img.onload = function() {
            trackManager.loadCustomImage(img, saved.widthMm, saved.heightMm);
            applySavedPoseAndRefresh(saved);
          };
          img.src = dataUrl;
        });
      } else if (saved.trackId === 'custom_dxf') {
        loadTrackAsset('custom_track_dxf', function(dxfText) {
          if (!dxfText || !trackManager) return;
          try {
            trackManager.loadDxf(dxfText, saved.lineWidthMm);
            if (saved.widthMm && trackManager.widthMm > 0) {
              var ratio = saved.widthMm / trackManager.widthMm;
              if (Math.abs(ratio - 1) > 0.005) {
                trackManager.rescaleTrack(ratio);
              }
            }
            applySavedPoseAndRefresh(saved);
          } catch (e) {}
        });
      } else {
        trackManager.loadPreset(saved.trackId);
        var selTrack = document.getElementById('simTrackSelect');
        if (selTrack) selTrack.value = saved.trackId;
        if (saved.widthMm && trackManager.widthMm > 0) {
          var ratioP = saved.widthMm / trackManager.widthMm;
          if (Math.abs(ratioP - 1) > 0.005) {
            trackManager.rescaleTrack(ratioP);
          }
        }
        applySavedPoseAndRefresh(saved);
      }
    } catch (e) {}
  }

  var lastReading = null;
  var lastCmds = { left: { duty: 0, dir: 0 }, right: { duty: 0, dir: 0 } };
  var lastLapInfo = { lapCount: 0, currentLapMs: 0, lastLapMs: null, bestLapMs: null };
  var trailPoints = [];
  var MAX_TRAIL_POINTS = 1500;
  var isSimModalOpen = false;
  var renderRafId = null;
  var lastUiUpdateMs = 0;
  var lastRenderTransform = { scale: 1, offsetX: 0, offsetY: 0 };
  var isDraggingRobot = false;
  var canvasZoom = 1.0;
  var lastFitBox = null;
  var placementMode = 'start'; // 'start' | 'finish' | 'calibrate_a' | 'calibrate_b'
  var scalePtA = null;
  var scalePtB = null;

  function isBoardSupportedForSim(cfg) {
    if (!cfg) return false;
    var bType = (cfg.boardType || '').toLowerCase();
    if (bType === 'uno') return true;
    if (bType === 'nano') {
      return cfg.subOptionId === 'atmega328' || cfg.subOptionId === 'atmega328old' || cfg.mcu === 'ATmega328P';
    }
    return false;
  }

  /**
   * Terjemahkan log error GCC/arduino-cli ke Bahasa Indonesia beserta nomor baris.
   */
  function translateCompileErrors(rawLog) {
    if (!rawLog || typeof rawLog !== 'string') {
      return 'Kompilasi gagal. Periksa kembali kode program Anda.';
    }
    var lines = rawLog.split(/\r?\n/);
    var formatted = [];
    var pattern = /\.ino:(\d+):(\d+):\s*(error|warning|fatal error):\s*(.+)$/i;

    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].match(pattern);
      if (m) {
        var lineNum = m[1];
        var colNum = m[2];
        var kind = m[3].toLowerCase() === 'warning' ? 'Peringatan' : 'Galat';
        var msg = m[4].trim();
        var idMsg = msg;
        if (/was not declared in this scope/i.test(msg)) {
          idMsg = 'Variabel/fungsi belum dideklarasikan (' + msg.replace(/was not declared in this scope/i, '').trim() + ')';
        } else if (/expected ['"]?;['"]? before/i.test(msg)) {
          idMsg = 'Kemungkinan lupa tanda titik koma ";" (' + msg + ')';
        } else if (/expected ['"]?\)['"]? before/i.test(msg)) {
          idMsg = 'Kurung tutup ")" belum sesuai (' + msg + ')';
        } else if (/No such file or directory/i.test(msg)) {
          idMsg = 'Berkas library/header tidak ditemukan (' + msg + ')';
        }
        formatted.push(kind + ' pada Baris ' + lineNum + ', Kolom ' + colNum + ': ' + idMsg);
      }
    }

    if (formatted.length > 0) {
      return formatted.slice(0, 6).join('\n');
    }
    return 'Galat kompilasi:\n' + rawLog.slice(0, 500);
  }

  function formatTimeMs(ms) {
    if (ms === null || ms === undefined || !isFinite(ms)) return '--:--.--';
    var totalSec = ms / 1000;
    var mins = Math.floor(totalSec / 60);
    var secs = (totalSec % 60).toFixed(2);
    if (Number(secs) < 10) secs = '0' + secs;
    return (mins > 0 ? mins + ':' : '') + secs + ' dtk';
  }

  function getActiveArduinoCode() {
    var textContainer = document.getElementById('textEditorContainer');
    var isTextMode = textContainer && !textContainer.classList.contains('hidden');
    if (isTextMode && root.ArduiBlokEditor && typeof root.ArduiBlokEditor.getValue === 'function') {
      return { code: root.ArduiBlokEditor.getValue(), mode: 'text' };
    }
    if (root.workspace && typeof arduinoGenerator !== 'undefined') {
      return { code: arduinoGenerator.workspaceToCode(root.workspace), mode: 'block' };
    }
    return { code: '', mode: 'block' };
  }

  function initModules() {
    if (simEngine) return;
    if (!root.ArduiBlokSimEngine || !root.ArduiBlokPhysics || !root.ArduiBlokTrack || !root.ArduiBlokSensors || !root.ArduiBlokPinBridge) {
      console.warn('[Simulator] Modul simulator belum termuat lengkap.');
      return;
    }

    var physParams = root.ArduiBlokPhysics.loadParams();
    var sensorCfg = root.ArduiBlokSensors.loadConfig();
    var robotCfg = root.ArduiBlokPinBridge.loadRobotConfig();

    simEngine = new root.ArduiBlokSimEngine.SimEngine({ bridgeGlobalSerial: true });
    physics = new root.ArduiBlokPhysics.RobotPhysics(physParams);
    trackManager = new root.ArduiBlokTrack.TrackManager({
      trackId: 'oval',
      polarity: sensorCfg.polarity
    });
    sensorArray = new root.ArduiBlokSensors.SensorArray(sensorCfg);
    pinBridge = new root.ArduiBlokPinBridge.PinBridge(simEngine, robotCfg);

    simEngine2 = new root.ArduiBlokSimEngine.SimEngine({ bridgeGlobalSerial: false });
    physics2 = new root.ArduiBlokPhysics.RobotPhysics(physParams);
    sensorArray2 = new root.ArduiBlokSensors.SensorArray(sensorCfg);
    pinBridge2 = new root.ArduiBlokPinBridge.PinBridge(simEngine2, robotCfg);
    if (root.ArduiBlokPickPlace) {
      pickPlace = new root.ArduiBlokPickPlace.PickPlaceManager();
      pickPlace.loadState();
    }

    resetSimulationWorld();
    restorePersistedTrackState();

    // Setiap 1 ms (16.000 siklus AVR), sinkronkan sensor -> CPU -> motor -> fisika -> lap
    simEngine.onChunk(function(simMs, endCycle) {
      var st = physics.getState();
      lastReading = sensorArray.read(st.xMm, st.yMm, st.theta, trackManager, 1);
      pinBridge.writeSensorsToEmulator(lastReading);
      lastCmds = pinBridge.readMotorCommands(endCycle);
      var nextState = physics.step(lastCmds.left, lastCmds.right, 0.001);
      lastLapInfo = trackManager.updateLap(nextState.xMm, nextState.yMm, simMs);

      if (raceMode && simEngine2 && physics2 && sensorArray2 && pinBridge2 && simEngine2.lastFlashBytes) {
        var st2 = physics2.getState();
        lastReading2 = sensorArray2.read(st2.xMm, st2.yMm, st2.theta, trackManager, 1);
        pinBridge2.writeSensorsToEmulator(lastReading2);
        simEngine2.step1ms();
        var endCycle2 = simEngine2.cpu ? simEngine2.cpu.cycles : endCycle;
        lastCmds2 = pinBridge2.readMotorCommands(endCycle2);
        var nextState2 = physics2.step(lastCmds2.left, lastCmds2.right, 0.001);
        updateLapForState(trackManager, lapState2, nextState2.xMm, nextState2.yMm, simMs);

        if (trailPoints2.length === 0) {
          trailPoints2.push([nextState2.xMm, nextState2.yMm]);
        } else {
          var lastPt2 = trailPoints2[trailPoints2.length - 1];
          if (Math.hypot(nextState2.xMm - lastPt2[0], nextState2.yMm - lastPt2[1]) >= 8) {
            trailPoints2.push([nextState2.xMm, nextState2.yMm]);
            if (trailPoints2.length > 1500) trailPoints2.shift();
          }
        }

        if (raceWinner === null) {
          if (lastLapInfo.finished && !lapState2.finished) {
            raceWinner = 'R1';
          } else if (lapState2.finished && !lastLapInfo.finished) {
            raceWinner = 'R2';
          } else if (lastLapInfo.finished && lapState2.finished) {
            raceWinner = (lastLapInfo.finishTimeMs <= lapState2.finishTimeMs) ? 'R1' : 'R2';
          }
        }
      }

      if (robotMode === 'pick_place' && pickPlace) {
        var servoDeg = pinBridge.getServoGripperAngle();
        lastPickPlaceStatus = pickPlace.step(nextState.xMm, nextState.yMm, nextState.theta, servoDeg, 1);
        pinBridge.writeIrObjectPin(lastPickPlaceStatus.irDetected);
      }

      for (var cpCheckIdx = 0; cpCheckIdx < checkpoints.length; cpCheckIdx++) {
        var cpChk = checkpoints[cpCheckIdx];
        if (Math.hypot(nextState.xMm - cpChk.xMm, nextState.yMm - cpChk.yMm) <= 65) {
          lastReachedCheckpointId = cpChk.id;
          activeCheckpointId = cpChk.id;
        }
      }

      if (trailPoints.length === 0) {
        trailPoints.push([nextState.xMm, nextState.yMm]);
      } else {
        var lastPt = trailPoints[trailPoints.length - 1];
        var dSq = (nextState.xMm - lastPt[0]) * (nextState.xMm - lastPt[0]) +
                  (nextState.yMm - lastPt[1]) * (nextState.yMm - lastPt[1]);
        if (dSq >= 36) { // catat setiap ~6 mm
          trailPoints.push([nextState.xMm, nextState.yMm]);
          if (trailPoints.length > MAX_TRAIL_POINTS) {
            trailPoints.shift();
          }
        }
      }
    });

    simEngine.onStatus(function(event, stats) {
      updateControlButtons(stats);
      updateTelemetryUI(stats);
    });

    if (typeof simEngine.onSerialData === 'function') {
      simEngine.onSerialData(function(ch) {
        appendFsSerialChar(ch);
      });
    }
  }

  var fsSerialBuffer = '';
  var fsSerialPaused = false;
  var fsSerialFlushScheduled = false;
  var MAX_FS_SERIAL_CHARS = 8000;

  function flushFsSerialOutput() {
    fsSerialFlushScheduled = false;
    var elOut = document.getElementById('simFsSerialOutput');
    if (!elOut) return;
    elOut.textContent = fsSerialBuffer || 'Menunggu output Serial.print() dari program simulasi...';
    if (!fsSerialPaused) {
      elOut.scrollTop = elOut.scrollHeight;
    }
  }

  function appendFsSerialChar(ch) {
    if (fsSerialPaused) return;
    fsSerialBuffer += ch;
    if (fsSerialBuffer.length > MAX_FS_SERIAL_CHARS) {
      fsSerialBuffer = fsSerialBuffer.slice(-MAX_FS_SERIAL_CHARS);
    }
    var panel = document.getElementById('simFsSerialPanel');
    if (panel && !panel.classList.contains('hidden') && !fsSerialFlushScheduled) {
      fsSerialFlushScheduled = true;
      setTimeout(flushFsSerialOutput, 50);
    }
  }

  function resetSimulationWorld() {
    if (!physics || !trackManager || !sensorArray || !pinBridge) return;
    physics.resetMm(trackManager.startPose.xMm, trackManager.startPose.yMm, trackManager.startPose.theta);
    trackManager.resetLapState(0);
    sensorArray.reset();
    pinBridge.reset();
    trailPoints = [[trackManager.startPose.xMm, trackManager.startPose.yMm]];
    lastCmds = { left: { duty: 0, dir: 0 }, right: { duty: 0, dir: 0 } };
    lastLapInfo = { lapCount: 0, currentLapMs: 0, lastLapMs: null, bestLapMs: null };
    lastReading = sensorArray.read(trackManager.startPose.xMm, trackManager.startPose.yMm, trackManager.startPose.theta, trackManager, 0);
    lastReachedCheckpointId = null;

    if (simEngine2) simEngine2.reset();
    if (physics2 && sensorArray2 && pinBridge2) {
      var sp2 = ensureStartPose2();
      physics2.resetMm(sp2.xMm, sp2.yMm, sp2.theta);
      sensorArray2.reset();
      pinBridge2.reset();
      trailPoints2 = [[sp2.xMm, sp2.yMm]];
      lastCmds2 = { left: { duty: 0, dir: 0 }, right: { duty: 0, dir: 0 } };
      lastReading2 = sensorArray2.read(sp2.xMm, sp2.yMm, sp2.theta, trackManager, 0);
    }
    lapState2 = createEmptyLapState();
    raceWinner = null;
    if (pickPlace) {
      pickPlace.reset();
      if (robotMode === 'pick_place' && pinBridge) {
        lastPickPlaceStatus = pickPlace.step(trackManager.startPose.xMm, trackManager.startPose.yMm, trackManager.startPose.theta, 0, 1);
        pinBridge.writeIrObjectPin(lastPickPlaceStatus.irDetected);
      }
    }
    syncPoseInputs();
    broadcastTrackSnapshot();
  }

  function syncPoseInputs() {
    if (!trackManager) return;
    var sp = isConfiguringR2() ? ensureStartPose2() : trackManager.startPose;
    var fp = trackManager.finishPoint || trackManager.finishLine;
    var elX = document.getElementById('simStartX');
    var elY = document.getElementById('simStartY');
    var elT = document.getElementById('simStartTheta');
    var elFin = document.getElementById('simFinishCoordLabel');
    if (elX) elX.value = Math.round(sp.xMm);
    if (elY) elY.value = Math.round(sp.yMm);
    if (elT) elT.value = Math.round((sp.theta * 180) / Math.PI);
    if (elFin && fp) {
      elFin.textContent = 'Finish: (' + Math.round(fp.xMm) + ', ' + Math.round(fp.yMm) + ' mm)';
    }
  }

  function setStatusMessage(msg, type) {
    var el = document.getElementById('simCompileStatus');
    if (!el) return;
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    el.classList.remove('hidden', 'status-ok', 'status-err', 'status-info');
    el.classList.add(type === 'error' ? 'status-err' : (type === 'success' ? 'status-ok' : 'status-info'));
    el.textContent = msg;
  }

  function updateBoardButtonState() {
    var btn = document.getElementById('btnOpenSimulator');
    if (!btn) return;
    var cfg = root.currentBoardConfig || null;
    var supported = isBoardSupportedForSim(cfg);
    btn.disabled = !supported;
    if (supported) {
      btn.title = 'Buka Simulator Line Follower (' + (cfg ? cfg.displayName : 'ATmega328P') + ')';
      btn.classList.remove('sim-btn-disabled');
    } else {
      var name = cfg ? cfg.displayName : 'Papan ini';
      btn.title = 'Simulator hanya aktif untuk Arduino Uno & Nano (ATmega328P). ' + name + ' belum didukung.';
      btn.classList.add('sim-btn-disabled');
    }
  }

  async function compileAndLoad(autoStart) {
    initModules();
    var src = getActiveArduinoCode();
    if (!src.code || !src.code.trim()) {
      setStatusMessage('Kode program masih kosong. Susun blok atau tulis kode C++ terlebih dahulu.', 'error');
      return false;
    }

    // Jika mode blok (atau ada komentar penanda @ARDUIBLOK_ROBOT), isi konfigurasi pin otomatis
    var parsedMeta = root.ArduiBlokPinBridge.parseRobotMetaFromIno(src.code);
    if (parsedMeta) {
      pinBridge.setConfig(parsedMeta, true);
      sensorArray.setConfig({
        mode: parsedMeta.sensors.mode,
        count: parsedMeta.sensors.pins.length
      }, true);
      if (pinBridge2) pinBridge2.setConfig(parsedMeta, false);
      if (sensorArray2) {
        sensorArray2.setConfig({
          mode: parsedMeta.sensors.mode,
          count: parsedMeta.sensors.pins.length
        }, false);
      }
      syncConfigInputsFromState();
      setStatusMessage('Konfigurasi pin otomatis terdeteksi dari blok (@ARDUIBLOK_ROBOT). Mengkompilasi...', 'info');
    } else {
      setStatusMessage('Mengkompilasi program untuk ATmega328P via /compile...', 'info');
    }

    var btnLoad = document.getElementById('btnSimCompileLoad');
    if (btnLoad) btnLoad.disabled = true;

    try {
      var fqbn = (root.currentBoardConfig && root.currentBoardConfig.fqbn) || 'arduino:avr:uno';
      var res = await fetch('/compile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: src.code, fqbn: fqbn })
      });
      var result = await res.json();

      if (!result.success) {
        var errText = translateCompileErrors(result.log || result.error);
        setStatusMessage(errText, 'error');
        return false;
      }

      simEngine.loadBase64Hex(result.hex);
      resetSimulationWorld();

      var selSpeed = document.getElementById('simSpeedSelect');
      if (selSpeed) {
        simEngine.setSpeed(parseFloat(selSpeed.value) || 1);
      }

      if (root.ArduiBlokSerial && typeof root.ArduiBlokSerial.setVirtualHandler === 'function') {
        root.ArduiBlokSerial.setVirtualHandler(function(payload) {
          if (simEngine) simEngine.sendSerial(payload);
        });
      }

      setStatusMessage('Firmware berhasil dimuat (' + (result.binaryFilename || 'sketch.hex') + '). Siap disimulasikan.', 'success');
      updateControlButtons(simEngine.getStats());
      updateTelemetryUI(simEngine.getStats());

      if (autoStart) {
        simEngine.start();
      }
      return true;
    } catch (err) {
      setStatusMessage('Gagal menghubungi server compiler: ' + err.message, 'error');
      return false;
    } finally {
      if (btnLoad) btnLoad.disabled = false;
    }
  }

  function updateControlButtons(stats) {
    var btnRun = document.getElementById('btnSimRun');
    var btnPause = document.getElementById('btnSimPause');
    var btnStep = document.getElementById('btnSimStep');
    var btnReset = document.getElementById('btnSimReset');
    var btnRetryCp = document.getElementById('btnSimRetryCheckpoint');
    var btnFsRetryCp = document.getElementById('btnSimFsRetryCp');
    var hasHex = simEngine && simEngine.lastFlashBytes !== null;

    if (btnRun) btnRun.disabled = !hasHex || (stats && stats.running);
    if (btnPause) btnPause.disabled = !hasHex || !(stats && stats.running);
    if (btnStep) btnStep.disabled = !hasHex || (stats && stats.running);
    if (btnReset) btnReset.disabled = !hasHex;
    if (btnRetryCp) btnRetryCp.disabled = !hasHex || (stats && stats.running);
    if (btnFsRetryCp) btnFsRetryCp.disabled = !hasHex || (stats && stats.running);
  }

  function updateTelemetryUI(stats) {
    if (!physics || !trackManager || !sensorArray) return;
    var st = physics.getState();

    var elTime = document.getElementById('simTelTime');
    var elSpeed = document.getElementById('simTelSpeed');
    var elPose = document.getElementById('simTelPose');
    var elPwmL = document.getElementById('simTelPwmL');
    var elPwmR = document.getElementById('simTelPwmR');
    var elLap = document.getElementById('simTelLap');
    var elLapTime = document.getElementById('simTelLapTime');
    var elLed = document.getElementById('simTelLed13');
    var elOffTrack = document.getElementById('simOffTrackBanner');
    var elSensors = document.getElementById('simTelSensors');

    if (elTime) elTime.textContent = (stats.simTimeMs / 1000).toFixed(2) + ' dtk';
    if (elSpeed) {
      var actual = stats.actualSpeedFactor || 0;
      var target = stats.speedFactor || 1;
      elSpeed.textContent = actual.toFixed(2) + 'x / ' + target + 'x';
      if (stats.running && actual > 0 && actual < target * 0.85) {
        elSpeed.classList.add('tel-warn');
      } else {
        elSpeed.classList.remove('tel-warn');
      }
    }
    if (elPose) {
      elPose.textContent = 'X:' + Math.round(st.xMm) + ' Y:' + Math.round(st.yMm) + ' θ:' + Math.round(st.thetaDeg) + '°';
    }
    if (elPwmL) {
      var dirL = lastCmds.left.dir > 0 ? '▲' : (lastCmds.left.dir < 0 ? '▼' : '■');
      elPwmL.textContent = dirL + ' ' + Math.round((lastCmds.left.duty || 0) * 100) + '%';
    }
    if (elPwmR) {
      var dirR = lastCmds.right.dir > 0 ? '▲' : (lastCmds.right.dir < 0 ? '▼' : '■');
      elPwmR.textContent = dirR + ' ' + Math.round((lastCmds.right.duty || 0) * 100) + '%';
    }
    if (elLap) {
      elLap.textContent = String(lastLapInfo.lapCount || 0);
    }
    if (elLapTime) {
      var txt = '';
      if (lastLapInfo.finished && lastLapInfo.finishTimeMs !== null) {
        txt = '🏁 ' + formatTimeMs(lastLapInfo.finishTimeMs);
        if (lastLapInfo.bestLapMs !== null) {
          txt += ' (Terbaik: ' + formatTimeMs(lastLapInfo.bestLapMs) + ')';
        }
      } else {
        txt = formatTimeMs(lastLapInfo.currentLapMs);
        if (lastLapInfo.bestLapMs !== null) {
          txt += ' (Terbaik: ' + formatTimeMs(lastLapInfo.bestLapMs) + ')';
        }
      }
      elLapTime.textContent = txt;
    }
    var elFinishBanner = document.getElementById('simFinishBanner');
    if (elFinishBanner) {
      if (raceMode && raceWinner) {
        var winTime = raceWinner === 'R1' ? lastLapInfo.finishTimeMs : lapState2.finishTimeMs;
        elFinishBanner.textContent = '🏆 ROBOT ' + (raceWinner === 'R1' ? '1' : '2') + ' MENANG! (' + formatTimeMs(winTime) + ')';
        elFinishBanner.classList.remove('hidden');
      } else if (lastLapInfo && lastLapInfo.finished && lastLapInfo.finishTimeMs !== null) {
        elFinishBanner.textContent = '🏁 FINISH! Waktu: ' + formatTimeMs(lastLapInfo.finishTimeMs);
        elFinishBanner.classList.remove('hidden');
      } else {
        elFinishBanner.classList.add('hidden');
      }
    }
    var elRaceScore = document.getElementById('simRaceScoreLabel');
    if (elRaceScore) {
      if (!raceMode) {
        elRaceScore.textContent = '';
      } else {
        var r1Txt = (lastLapInfo && lastLapInfo.finished && lastLapInfo.finishTimeMs !== null)
          ? '🏁 ' + formatTimeMs(lastLapInfo.finishTimeMs)
          : formatTimeMs(lastLapInfo ? lastLapInfo.currentLapMs : 0);
        var r2Txt = !r2Ready
          ? 'Belum dimuat'
          : ((lapState2 && lapState2.finished && lapState2.finishTimeMs !== null)
            ? '🏁 ' + formatTimeMs(lapState2.finishTimeMs)
            : formatTimeMs((stats && stats.simTimeMs) || 0));
        var winBadge = raceWinner
          ? ' | 🏆 ROBOT ' + (raceWinner === 'R1' ? '1' : '2') + ' MENANG!'
          : '';
        elRaceScore.textContent = 'R1: ' + r1Txt + '  vs  R2: ' + r2Txt + winBadge;
      }
    }
    if (elLed) {
      var ledOn = pinBridge ? pinBridge.getLedState() : stats.led13;
      elLed.classList.toggle('led-on', Boolean(ledOn));
      elLed.textContent = ledOn ? 'D13 ON' : 'D13 OFF';
    }
    if (elOffTrack) {
      elOffTrack.classList.toggle('hidden', !(lastReading && lastReading.offTrack));
    }
    if (elSensors && lastReading) {
      var html = '';
      var vals = lastReading.values || [];
      var adcVals = lastReading.adcValues || [];
      for (var i = 0; i < vals.length; i++) {
        var pct = Math.round(((adcVals[i] || 0) / 1023) * 100);
        html += '<div class="sim-sensor-pill">' +
          '<span class="s-idx">S' + i + '</span>' +
          '<div class="s-bar"><div class="s-fill" style="height:' + pct + '%"></div></div>' +
          '<span class="s-val">' + vals[i] + '</span>' +
          '</div>';
      }
      elSensors.innerHTML = html;
    }

    if (robotMode === 'pick_place' && pickPlace) {
      var ppSt = lastPickPlaceStatus || pickPlace.getStatus();
      var elIr = document.getElementById('simTelIr');
      var elGrip = document.getElementById('simTelGripper');
      var elBox = document.getElementById('simTelBoxState');
      if (elIr) elIr.textContent = ppSt.irDetected ? 'OBJEK TERDETEKSI' : 'AMAN';
      if (elGrip) elGrip.textContent = ppSt.visualAngle + '°';
      if (elBox) elBox.textContent = ppSt.boxStatusText;
    }
  }

  function renderCanvasFrame() {
    if (!isSimModalOpen) return;
    renderRafId = requestAnimationFrame(renderCanvasFrame);

    var canvas = document.getElementById('simTrackCanvas');
    if (!canvas || !trackManager || !physics) return;
    var ctx = canvas.getContext('2d');
    var parent = canvas.parentElement;
    if (!parent) return;

    var targetW, targetH, vw, vh;
    var isFs = (typeof document !== 'undefined' && document.fullscreenElement === parent);
    if (followRobotMode || canvasZoom <= 1.0 || isFs) {
      if (parent.style.overflow !== 'hidden') parent.style.overflow = 'hidden';
      vw = Math.max(100, Math.floor(parent.clientWidth));
      vh = Math.max(100, Math.floor(parent.clientHeight));
      lastFitBox = { vw: vw, vh: vh };
      targetW = vw;
      targetH = vh;
      if (!followRobotMode && canvasZoom > 1.0) {
        if (parent.style.overflow !== 'auto') parent.style.overflow = 'auto';
        var fitScaleFs = Math.min(vw / trackManager.widthMm, vh / trackManager.heightMm) * 0.94;
        var zoomedScaleFs = fitScaleFs * canvasZoom;
        targetW = Math.max(vw, Math.ceil(trackManager.widthMm * zoomedScaleFs + 24));
        targetH = Math.max(vh, Math.ceil(trackManager.heightMm * zoomedScaleFs + 24));
      }
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      var sW = (!followRobotMode && canvasZoom > 1.0) ? (targetW + 'px') : '100%';
      var sH = (!followRobotMode && canvasZoom > 1.0) ? (targetH + 'px') : '100%';
      if (canvas.style.width !== sW || canvas.style.height !== sH) {
        canvas.style.width = sW;
        canvas.style.height = sH;
      }
    } else {
      if (parent.style.overflow !== 'auto') parent.style.overflow = 'auto';
      vw = (lastFitBox && lastFitBox.vw) || Math.max(100, Math.floor(parent.clientWidth));
      vh = (lastFitBox && lastFitBox.vh) || Math.max(100, Math.floor(parent.clientHeight));
      var fitScale = Math.min(vw / trackManager.widthMm, vh / trackManager.heightMm) * 0.94;
      var zoomedScale = fitScale * canvasZoom;
      targetW = Math.max(vw, Math.ceil(trackManager.widthMm * zoomedScale + 24));
      targetH = Math.max(vh, Math.ceil(trackManager.heightMm * zoomedScale + 24));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      var pxW = targetW + 'px';
      var pxH = targetH + 'px';
      if (canvas.style.width !== pxW || canvas.style.height !== pxH) {
        canvas.style.width = pxW;
        canvas.style.height = pxH;
      }
    }

    var cw = canvas.width;
    var ch = canvas.height;
    ctx.clearRect(0, 0, cw, ch);

    var curSt = physics.getState();
    var baseScale = Math.min(vw / trackManager.widthMm, vh / trackManager.heightMm) * 0.94;
    var scale = baseScale * canvasZoom;
    var offsetX = (cw - trackManager.widthMm * scale) * 0.5;
    var offsetY = (ch - trackManager.heightMm * scale) * 0.5;
    if (followRobotMode && curSt) {
      offsetX = cw * 0.5 - curSt.xMm * scale;
      offsetY = ch * 0.5 - curSt.yMm * scale;
    }
    lastRenderTransform = { scale: scale, offsetX: offsetX, offsetY: offsetY };

    if (isFs) {
      var fsTimeEl = document.getElementById('simFsTimeLabel');
      if (fsTimeEl && simEngine) {
        fsTimeEl.textContent = ((simEngine.getStats().simTimeMs || 0) / 1000).toFixed(2) + ' dtk';
      }
    }

    if (liveBroadcastChannel && popoutHasConnected && curSt) {
      try {
        liveBroadcastChannel.postMessage({
          type: 'frame',
          st: curSt,
          trailPoints: trailPoints,
          simTimeMs: simEngine ? simEngine.getStats().simTimeMs : 0,
          ppState: lastPickPlaceStatus || (pickPlace ? pickPlace.getStatus() : null),
          ppData: (robotMode === 'pick_place' && pickPlace) ? { boxes: pickPlace.boxes, dropZones: pickPlace.dropZones } : null,
          customRobotBox: (customRobotData && customRobotData.enabled) ? {
            widthMm: customRobotData.widthMm,
            heightMm: customRobotData.heightMm,
            anchorXMm: customRobotData.anchorXMm,
            anchorYMm: customRobotData.anchorYMm
          } : null
        });
      } catch (e) {}
    }

    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);

    // 1. Gambar kanvas lintasan luring
    if (trackManager.canvas) {
      ctx.drawImage(trackManager.canvas, 0, 0, trackManager.widthMm, trackManager.heightMm);
    }

    // 2. Gambar penanda Titik Start & Titik Finish
    var sp = trackManager.startPose;
    if (sp) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(sp.xMm, sp.yMm, 26, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(16, 185, 129, 0.22)';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#10b981';
      ctx.stroke();
      ctx.fillStyle = '#047857';
      ctx.font = 'bold 22px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('START', sp.xMm, sp.yMm - 34);
      ctx.restore();
    }

    var fp = trackManager.finishPoint;
    if (fp) {
      var fRad = fp.radiusMm || 60;
      ctx.save();
      ctx.beginPath();
      ctx.arc(fp.xMm, fp.yMm, fRad, 0, Math.PI * 2);
      ctx.fillStyle = lastLapInfo && lastLapInfo.finished ? 'rgba(34, 197, 94, 0.28)' : 'rgba(239, 68, 68, 0.16)';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.setLineDash([10, 6]);
      ctx.strokeStyle = lastLapInfo && lastLapInfo.finished ? '#16a34a' : '#ef4444';
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = lastLapInfo && lastLapInfo.finished ? '#15803d' : '#dc2626';
      ctx.font = 'bold 22px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('FINISH', fp.xMm, fp.yMm - fRad - 10);
      ctx.restore();
    }

    // 2.5. Gambar semua Checkpoint
    for (var cpIdx = 0; cpIdx < checkpoints.length; cpIdx++) {
      var cp = checkpoints[cpIdx];
      var isSelCp = cp.id === activeCheckpointId;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cp.xMm, cp.yMm, 24, 0, Math.PI * 2);
      ctx.fillStyle = isSelCp ? 'rgba(168, 85, 247, 0.24)' : 'rgba(168, 85, 247, 0.14)';
      ctx.fill();
      ctx.lineWidth = isSelCp ? 4 : 2.5;
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = isSelCp ? '#a855f7' : '#9333ea';
      ctx.stroke();
      ctx.setLineDash([]);
      // Panah arah hadap checkpoint
      var cpCos = Math.cos(cp.theta || 0);
      var cpSin = Math.sin(cp.theta || 0);
      ctx.beginPath();
      ctx.moveTo(cp.xMm, cp.yMm);
      ctx.lineTo(cp.xMm + cpCos * 26, cp.yMm + cpSin * 26);
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#c084fc';
      ctx.stroke();
      ctx.fillStyle = '#c084fc';
      ctx.font = 'bold 16px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('CP ' + (cpIdx + 1), cp.xMm, cp.yMm - 30);
      ctx.restore();
    }

    // 3. Gambar jejak lintasan robot
    if (trailPoints.length > 1) {
      ctx.save();
      ctx.strokeStyle = hexToRgba(trailColor1, 0.65);
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (var t = 0; t < trailPoints.length; t++) {
        if (t === 0) ctx.moveTo(trailPoints[t][0], trailPoints[t][1]);
        else ctx.lineTo(trailPoints[t][0], trailPoints[t][1]);
      }
      ctx.stroke();
      ctx.restore();
    }
    if (raceMode && trailPoints2.length > 1) {
      ctx.save();
      ctx.strokeStyle = hexToRgba(trailColor2, 0.7);
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (var t2 = 0; t2 < trailPoints2.length; t2++) {
        if (t2 === 0) ctx.moveTo(trailPoints2[t2][0], trailPoints2[t2][1]);
        else ctx.lineTo(trailPoints2[t2][0], trailPoints2[t2][1]);
      }
      ctx.stroke();
      ctx.restore();
    }

    // 3.5. Gambar Box & Drop Zone (Mode Pick & Place)
    if (robotMode === 'pick_place' && pickPlace) {
      pickPlace.drawWorld(ctx);
    }

    // 4. Gambar bodi robot (kustom PNG atau standar), roda, LED D13, dan larik sensor
    var st = physics.getState();
    if (robotKeyboardSelected && !(simEngine && simEngine.running)) {
      var selPose = isConfiguringR2() && physics2 ? physics2.getState() : st;
      ctx.save();
      ctx.beginPath();
      ctx.arc(selPose.xMm, selPose.yMm, 76, 0, Math.PI * 2);
      ctx.strokeStyle = isConfiguringR2() ? trailColor2 : '#38bdf8';
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 5]);
      ctx.stroke();
      ctx.restore();
    }
    var ledOn = pinBridge ? pinBridge.getLedState() : false;
    if (root.ArduiBlokRobotDesigner && root.ArduiBlokRobotDesigner.isEnabled()) {
      root.ArduiBlokRobotDesigner.drawCustomRobot(ctx, st.xMm, st.yMm, st.theta, ledOn);
    } else {
      var W = physics.params.trackWidthMm || 135;
      var wheelD = physics.params.wheelDiameterMm || 65;
      var fwdOff = sensorArray ? sensorArray.config.forwardOffsetMm : 75;

      ctx.save();
      ctx.translate(st.xMm, st.yMm);
      ctx.rotate(st.theta);

      // Roda kiri & kanan
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(-wheelD * 0.45, -W * 0.5 - 10, wheelD * 0.9, 12);
      ctx.fillRect(-wheelD * 0.45, W * 0.5 - 2, wheelD * 0.9, 12);

      // Bodi sasis
      ctx.fillStyle = st.isSlipping ? 'rgba(245, 158, 11, 0.9)' : 'rgba(0, 135, 138, 0.9)';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(-35, -W * 0.44, fwdOff + 30, W * 0.88, 14);
      ctx.fill();
      ctx.stroke();

      // Panah arah depan
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(fwdOff - 12, 0);
      ctx.lineTo(fwdOff - 32, -11);
      ctx.lineTo(fwdOff - 32, 11);
      ctx.closePath();
      ctx.fill();

      // LED D13 virtual pada sasis
      ctx.fillStyle = ledOn ? '#facc15' : '#475569';
      ctx.beginPath();
      ctx.arc(-10, 0, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 4.5. Gambar Sensor IR & Animasi Rahang Capit di depan robot (Mode Pick & Place)
    if (robotMode === 'pick_place' && pickPlace) {
      pickPlace.drawGripperOnRobot(ctx, st.xMm, st.yMm, st.theta);
    }

    // 5. Titik sensor di atas lintasan (koordinat dunia)
    if (lastReading && lastReading.sensors) {
      var sensList = lastReading.sensors;
      for (var s = 0; s < sensList.length; s++) {
        var sp = sensList[s];
        ctx.beginPath();
        ctx.arc(sp.xMm, sp.yMm, Math.max(4, sensorArray.config.spotRadiusMm + 1.5), 0, Math.PI * 2);
        ctx.fillStyle = sp.digital === 1 ? '#22c55e' : '#ef4444';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
      }
    }

    // 5.5. Gambar Robot 2 & sensornya saat Mode Adu 2 Robot aktif
    if (raceMode && physics2 && sensorArray2) {
      var st2 = physics2.getState();
      var W2 = physics2.params.trackWidthMm || 135;
      var wheelD2 = physics2.params.wheelDiameterMm || 65;
      var fwdOff2 = sensorArray2.config.forwardOffsetMm || 75;
      var led2On = pinBridge2 ? pinBridge2.getLedState() : false;
      var isOverlapping = Math.hypot(st2.xMm - st.xMm, st2.yMm - st.yMm) < 45;

      ctx.save();
      if (isOverlapping) {
        ctx.globalAlpha = 0.65;
      }
      ctx.translate(st2.xMm, st2.yMm);
      ctx.rotate(st2.theta);

      ctx.fillStyle = '#0f172a';
      ctx.fillRect(-wheelD2 * 0.45, -W2 * 0.5 - 10, wheelD2 * 0.9, 12);
      ctx.fillRect(-wheelD2 * 0.45, W2 * 0.5 - 2, wheelD2 * 0.9, 12);

      ctx.fillStyle = hexToRgba(trailColor2, 0.88);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      if (isOverlapping) {
        ctx.setLineDash([7, 4]);
      }
      ctx.beginPath();
      ctx.roundRect(-35, -W2 * 0.44, fwdOff2 + 30, W2 * 0.88, 14);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(fwdOff2 - 12, 0);
      ctx.lineTo(fwdOff2 - 32, -11);
      ctx.lineTo(fwdOff2 - 32, 11);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = led2On ? '#facc15' : '#475569';
      ctx.beginPath();
      ctx.arc(-10, 0, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      if (lastReading2 && lastReading2.sensors) {
        var sensList2 = lastReading2.sensors;
        for (var s2 = 0; s2 < sensList2.length; s2++) {
          var sp2 = sensList2[s2];
          ctx.beginPath();
          ctx.arc(sp2.xMm, sp2.yMm, Math.max(4, sensorArray2.config.spotRadiusMm + 1.5), 0, Math.PI * 2);
          ctx.fillStyle = sp2.digital === 1 ? '#22c55e' : '#ef4444';
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();
        }
      }

      // Label badge R1 dan R2 (digeser kiri/kanan saat berhimpit di Start agar keduanya terlihat jelas)
      var r1BadgeX = isOverlapping ? (st.xMm - 28) : st.xMm;
      var r2BadgeX = isOverlapping ? (st2.xMm + 28) : st2.xMm;
      ctx.save();
      ctx.font = 'bold 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      ctx.fillStyle = trailColor1;
      ctx.beginPath();
      ctx.roundRect(r1BadgeX - 15, st.yMm - 68, 30, 18, 6);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText('R1', r1BadgeX, st.yMm - 59);

      ctx.fillStyle = trailColor2;
      ctx.beginPath();
      ctx.roundRect(r2BadgeX - 15, st2.yMm - 68, 30, 18, 6);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText('R2', r2BadgeX, st2.yMm - 59);
      ctx.restore();
    }

    // 6. Penggaris Kalibrasi Skala Titik A -> Titik B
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

        var dMm = Math.round(Math.hypot(scalePtB.xMm - scalePtA.xMm, scalePtB.yMm - scalePtA.yMm));
        var midX = (scalePtA.xMm + scalePtB.xMm) * 0.5;
        var midY = (scalePtA.yMm + scalePtB.yMm) * 0.5;
        ctx.fillStyle = '#d97706';
        ctx.font = 'bold 22px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(dMm + ' mm', midX, midY - 12);
      }
      [
        { pt: scalePtA, label: 'A' },
        scalePtB ? { pt: scalePtB, label: 'B' } : null
      ].forEach(function(item) {
        if (!item) return;
        ctx.beginPath();
        ctx.arc(item.pt.xMm, item.pt.yMm, 14, 0, Math.PI * 2);
        ctx.fillStyle = '#f59e0b';
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 16px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(item.label, item.pt.xMm, item.pt.yMm);
      });
      ctx.restore();
    }

    ctx.restore();

    var now = performance.now();
    if (now - lastUiUpdateMs >= 80 && simEngine) {
      lastUiUpdateMs = now;
      updateTelemetryUI(simEngine.getStats());
    }
  }

  function syncConfigInputsFromState() {
    if (!pinBridge || !physics || !sensorArray) return;
    var r = pinBridge.config;
    var p = physics.params;
    var s = sensorArray.config;

    function setVal(id, val) {
      var el = document.getElementById(id);
      if (el) el.value = val;
    }
    function setChk(id, val) {
      var el = document.getElementById(id);
      if (el) el.checked = Boolean(val);
    }

    setVal('simCfgDriver', r.driver);
    setVal('simCfgLChannel', r.left.channel || 1);
    setVal('simCfgRChannel', r.right.channel || 2);
    setVal('simCfgLPwm', r.left.pwm);
    setVal('simCfgLIn1', r.left.in1);
    setVal('simCfgLIn2', r.left.in2);
    setVal('simCfgRPwm', r.right.pwm);
    setVal('simCfgRIn1', r.right.in1);
    setVal('simCfgRIn2', r.right.in2);
    setVal('simCfgStby', r.stby);
    setVal('simCfgSensorMode', r.sensors.mode);
    setVal('simCfgSensorPins', r.sensors.pins.join(','));

    setVal('simCfgPreset', p.presetId);
    setVal('simCfgWheelMm', p.wheelDiameterMm);
    setVal('simCfgTrackMm', p.trackWidthMm);
    setVal('simCfgMassKg', p.massKg);
    setVal('simCfgBattV', p.batteryVoltage);
    setVal('simCfgBattR', p.batteryInternalR);
    setChk('simCfgBattSag', p.enableBatterySag);
    setVal('simCfgDriverDrop', p.driverDropV);
    setVal('simCfgFriction', p.tireFrictionCoeff);

    setVal('simCfgSensorCount', s.count);
    setVal('simCfgSensorSpacing', s.spacingMm);
    setVal('simCfgSensorOffset', s.forwardOffsetMm);
    setVal('simCfgSensorRadius', s.spotRadiusMm);
    setVal('simCfgSensorPolarity', s.polarity);
    setVal('simCfgSensorThresh', s.threshold);
    setChk('simCfgSensorNoise', s.enableNoise);

    var ppCfg = r.pickPlace || { irPin: 19, irActiveLow: true, servoPin: 9 };
    setVal('simCfgIrPin', ppCfg.irPin === 19 ? 'A5' : ppCfg.irPin);
    setVal('simCfgIrActiveLow', ppCfg.irActiveLow ? 'true' : 'false');
    setVal('simCfgServoPin', ppCfg.servoPin);
    if (pickPlace) {
      setVal('simCfgIrRange', pickPlace.config.irRangeMm);
      setVal('simCfgGripOpen', pickPlace.config.openThresholdDeg);
      setVal('simCfgGripClose', pickPlace.config.closeThresholdDeg);
    }
  }

  function applyConfigFromInputs() {
    if (!pinBridge || !physics || !sensorArray) return;
    function getVal(id) { var el = document.getElementById(id); return el ? el.value : ''; }
    function getNum(id, fb) { var n = parseFloat(getVal(id)); return isFinite(n) ? n : fb; }
    function getChk(id) { var el = document.getElementById(id); return el ? el.checked : false; }

    var driver = getVal('simCfgDriver') || 'L298N';
    var pins = getVal('simCfgSensorPins').split(',').map(function(x) { return x.trim().toUpperCase(); }).filter(Boolean);
    if (pins.length === 0) pins = ['A0', 'A1', 'A2', 'A3', 'A4'];
    var sMode = getVal('simCfgSensorMode') || 'analog';

    pinBridge.setConfig({
      driver: driver,
      left:  { en: getNum('simCfgLPwm', 5), pwm: getNum('simCfgLPwm', 5), in1: getNum('simCfgLIn1', 7), in2: getNum('simCfgLIn2', 8), dir: getNum('simCfgLIn1', 7), channel: getNum('simCfgLChannel', 1) },
      right: { en: getNum('simCfgRPwm', 6), pwm: getNum('simCfgRPwm', 6), in1: getNum('simCfgRIn1', 9), in2: getNum('simCfgRIn2', 10), dir: getNum('simCfgRIn1', 9), channel: getNum('simCfgRChannel', 2) },
      stby: getNum('simCfgStby', 4),
      sensors: { mode: sMode, pins: pins },
      ledPin: 13,
      pickPlace: {
        irPin: root.ArduiBlokPinBridge.parsePinNumber(getVal('simCfgIrPin')) >= 0 ? root.ArduiBlokPinBridge.parsePinNumber(getVal('simCfgIrPin')) : 19,
        irActiveLow: getVal('simCfgIrActiveLow') !== 'false',
        servoPin: getNum('simCfgServoPin', 9)
      }
    }, true);

    if (pickPlace) {
      pickPlace.setConfig({
        irRangeMm: getNum('simCfgIrRange', 85),
        openThresholdDeg: getNum('simCfgGripOpen', 35),
        closeThresholdDeg: getNum('simCfgGripClose', 65)
      });
    }

    physics.setParams({
      wheelDiameterMm: getNum('simCfgWheelMm', 65),
      trackWidthMm: getNum('simCfgTrackMm', 135),
      massKg: getNum('simCfgMassKg', 0.45),
      batteryVoltage: getNum('simCfgBattV', 7.4),
      batteryInternalR: getNum('simCfgBattR', 0.25),
      enableBatterySag: getChk('simCfgBattSag'),
      driverDropV: getNum('simCfgDriverDrop', 1.4),
      tireFrictionCoeff: getNum('simCfgFriction', 0.75)
    }, true);

    var nextPolarity = getVal('simCfgSensorPolarity') || 'dark_line';
    sensorArray.setConfig({
      count: getNum('simCfgSensorCount', pins.length),
      spacingMm: getNum('simCfgSensorSpacing', 14),
      forwardOffsetMm: getNum('simCfgSensorOffset', 75),
      spotRadiusMm: getNum('simCfgSensorRadius', 3),
      mode: sMode,
      polarity: nextPolarity,
      threshold: getNum('simCfgSensorThresh', 512),
      enableNoise: getChk('simCfgSensorNoise')
    }, true);

    if (trackManager) {
      trackManager.setPolarity(nextPolarity);
    }
    if (pinBridge2) {
      pinBridge2.setConfig(pinBridge.config, false);
    }
    if (physics2) {
      physics2.setParams(physics.params, false);
    }
    if (sensorArray2) {
      sensorArray2.setConfig(sensorArray.config, false);
    }
    resetSimulationWorld();
    setStatusMessage('Konfigurasi robot, fisika, dan sensor berhasil disimpan.', 'success');
  }

  function openSimulatorModal() {
    if (!isBoardSupportedForSim(root.currentBoardConfig)) {
      alert('Simulator hanya aktif untuk papan Arduino Uno dan Arduino Nano (ATmega328P).');
      return;
    }
    initModules();
    syncConfigInputsFromState();
    var modal = document.getElementById('simulatorModal');
    if (modal) modal.classList.remove('hidden');
    isSimModalOpen = true;
    updateControlButtons(simEngine ? simEngine.getStats() : null);
    updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0, speedFactor: 1, actualSpeedFactor: 0 });
    renderCanvasFrame();
  }

  function closeSimulatorModal() {
    if (simEngine && simEngine.running) {
      simEngine.pause();
    }
    isSimModalOpen = false;
    if (renderRafId !== null) {
      cancelAnimationFrame(renderRafId);
      renderRafId = null;
    }
    var modal = document.getElementById('simulatorModal');
    if (modal) modal.classList.add('hidden');
  }

  function bindUIEvents() {
    var btnOpen = document.getElementById('btnOpenSimulator');
    var btnClose = document.getElementById('btnCloseSimulatorModal');
    var btnSaveBoard = document.getElementById('btnSaveBoardModal');
    var btnCompileLoad = document.getElementById('btnSimCompileLoad');
    var btnRun = document.getElementById('btnSimRun');
    var btnPause = document.getElementById('btnSimPause');
    var btnStep = document.getElementById('btnSimStep');
    var btnReset = document.getElementById('btnSimReset');
    var selSpeed = document.getElementById('simSpeedSelect');
    var selTrack = document.getElementById('simTrackSelect');
    var fileTrack = document.getElementById('simTrackUploadInput');
    var selPreset = document.getElementById('simCfgPreset');
    var btnApplyCfg = document.getElementById('btnSimApplyConfig');
    var btnOpenMon = document.getElementById('btnSimOpenSerialMonitor');
    var btnOpenPlot = document.getElementById('btnSimOpenSerialPlotter');

    if (btnOpen) btnOpen.addEventListener('click', openSimulatorModal);
    if (btnClose) btnClose.addEventListener('click', closeSimulatorModal);
    if (btnSaveBoard) {
      btnSaveBoard.addEventListener('click', function() {
        setTimeout(updateBoardButtonState, 30);
      });
    }

    if (btnCompileLoad) {
      btnCompileLoad.addEventListener('click', function() { compileAndLoad(true); });
    }
    if (btnRun) {
      btnRun.addEventListener('click', function() {
        if (simEngine && simEngine.lastFlashBytes) simEngine.start();
        else compileAndLoad(true);
      });
    }
    if (btnPause) {
      btnPause.addEventListener('click', function() { if (simEngine) simEngine.pause(); });
    }
    if (btnStep) {
      btnStep.addEventListener('click', function() {
        if (simEngine && simEngine.lastFlashBytes && !simEngine.running) {
          simEngine.step(10);
          updateTelemetryUI(simEngine.getStats());
        }
      });
    }
    if (btnReset) {
      btnReset.addEventListener('click', function() {
        if (simEngine) {
          simEngine.reset();
          resetSimulationWorld();
          updateTelemetryUI(simEngine.getStats());
        }
      });
    }
    if (selSpeed) {
      selSpeed.addEventListener('change', function() {
        if (simEngine) simEngine.setSpeed(parseFloat(selSpeed.value) || 1);
      });
    }
    if (selTrack) {
      selTrack.addEventListener('change', function() {
        if (trackManager) {
          trackManager.loadPreset(selTrack.value);
          savePersistedTrackState();
          resetSimulationWorld();
          updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
        }
      });
    }
    if (fileTrack) {
      fileTrack.addEventListener('change', function(e) {
        var f = e.target.files && e.target.files[0];
        if (!f || !trackManager) return;
        if (f.name.toLowerCase().endsWith('.dxf')) {
          var reader = new FileReader();
          reader.onload = function(ev) {
            try {
              var dxfStr = String(ev.target.result || '');
              var info = trackManager.loadDxf(dxfStr);
              saveTrackAsset('custom_track_dxf', dxfStr);
              savePersistedTrackState();
              resetSimulationWorld();
              updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
              setStatusMessage('Lintasan DXF berhasil dimuat: ' + f.name + ' (' + info.entitiesCount + ' entitas, ' + info.widthMm + 'x' + info.heightMm + ' mm).', 'success');
            } catch (dxfErr) {
              setStatusMessage('Gagal membaca berkas DXF: ' + dxfErr.message, 'error');
            }
          };
          reader.readAsText(f);
        } else {
          var imgReader = new FileReader();
          imgReader.onload = function(evImg) {
            var dataUrl = String(evImg.target.result || '');
            var img = new Image();
            img.onload = function() {
              var info = trackManager.loadCustomImage(img);
              saveTrackAsset('custom_track_image', dataUrl);
              savePersistedTrackState();
              resetSimulationWorld();
              updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
              setStatusMessage('Gambar lintasan kustom berhasil dimuat: ' + f.name + ' (' + info.widthMm + 'x' + info.heightMm + ' mm, asli ' + info.naturalWidth + 'x' + info.naturalHeight + ' px). Geser robot di kanvas atau atur Posisi Start.', 'success');
            };
            img.src = dataUrl;
          };
          imgReader.readAsDataURL(f);
        }
      });
    }

    // Mode Robot (Line Follower Murni vs Pick & Place)
    var selRobotMode = document.getElementById('simRobotModeSelect');
    var btnModeBox = document.getElementById('btnSimModeBox');
    var btnAddBox = document.getElementById('btnSimAddBox');
    var btnModeDropZone = document.getElementById('btnSimModeDropZone');
    var btnAddDropZone = document.getElementById('btnSimAddDropZone');
    var btnRemovePP = document.getElementById('btnSimRemovePP');
    var btnResetBoxes = document.getElementById('btnSimResetBoxes');

    function applyRobotMode(mode) {
      robotMode = (mode === 'pick_place') ? 'pick_place' : 'line_only';
      if (typeof localStorage !== 'undefined') {
        try { localStorage.setItem('arduiblok_sim_robot_mode', robotMode); } catch (e) {}
      }
      if (selRobotMode) selRobotMode.value = robotMode;
      document.querySelectorAll('.sim-pp-only').forEach(function(el) {
        el.classList.toggle('sim-pp-hidden', robotMode !== 'pick_place');
      });
      if (robotMode !== 'pick_place' && (placementMode === 'box' || placementMode === 'dropzone')) {
        setPlacementMode('start');
      }
      resetSimulationWorld();
      updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
    }
    if (selRobotMode) {
      selRobotMode.addEventListener('change', function() {
        applyRobotMode(selRobotMode.value);
      });
    }
    var undoStack = [];
    var redoStack = [];
    var MAX_SIM_HISTORY = 40;

    function captureSimLayoutSnapshot() {
      if (!trackManager) return null;
      return {
        widthMm: Math.round(trackManager.widthMm),
        heightMm: Math.round(trackManager.heightMm),
        startPose: trackManager.startPose ? {
          xMm: trackManager.startPose.xMm,
          yMm: trackManager.startPose.yMm,
          theta: trackManager.startPose.theta || 0
        } : null,
        finishPoint: trackManager.finishPoint ? {
          xMm: trackManager.finishPoint.xMm,
          yMm: trackManager.finishPoint.yMm,
          radiusMm: trackManager.finishPoint.radiusMm || 60
        } : null,
        pp: pickPlace ? {
          boxes: pickPlace.boxes.map(function(b) {
            return { id: b.id, homeXMm: b.homeXMm, homeYMm: b.homeYMm, sizeMm: b.sizeMm || 40 };
          }),
          dropZones: pickPlace.dropZones.map(function(dz) {
            return { id: dz.id, xMm: dz.xMm, yMm: dz.yMm, radiusMm: dz.radiusMm || 65 };
          }),
          activeBoxId: pickPlace.activeBoxId,
          activeDropZoneId: pickPlace.activeDropZoneId
        } : null
      };
    }

    function updateUndoRedoButtons() {
      var uDis = undoStack.length === 0;
      var rDis = redoStack.length === 0;
      ['btnSimUndo', 'btnSimFsUndo'].forEach(function(id) {
        var el = document.getElementById(id);
        if (el) el.disabled = uDis;
      });
      ['btnSimRedo', 'btnSimFsRedo'].forEach(function(id) {
        var el = document.getElementById(id);
        if (el) el.disabled = rDis;
      });
    }

    function pushSimHistorySnapshot() {
      var snap = captureSimLayoutSnapshot();
      if (!snap) return;
      var sig = JSON.stringify(snap);
      if (undoStack.length > 0 && undoStack[undoStack.length - 1]._sig === sig) return;
      snap._sig = sig;
      undoStack.push(snap);
      if (undoStack.length > MAX_SIM_HISTORY) undoStack.shift();
      redoStack = [];
      updateUndoRedoButtons();
    }

    function applySimLayoutSnapshot(snap) {
      if (!snap || !trackManager) return;
      if (simEngine && simEngine.running) simEngine.pause();
      if (snap.widthMm && trackManager.widthMm > 0 && Math.abs(snap.widthMm - trackManager.widthMm) > 1) {
        try {
          trackManager.rescaleTrack(snap.widthMm / trackManager.widthMm);
        } catch (e) {}
      }
      if (snap.startPose) {
        trackManager.setStartPose(snap.startPose.xMm, snap.startPose.yMm, snap.startPose.theta || 0, false);
      }
      if (snap.finishPoint) {
        trackManager.setFinishPoint(snap.finishPoint.xMm, snap.finishPoint.yMm, snap.finishPoint.radiusMm);
      }
      if (snap.pp && pickPlace) {
        pickPlace.boxes = snap.pp.boxes.map(function(b) {
          return {
            id: b.id,
            homeXMm: b.homeXMm,
            homeYMm: b.homeYMm,
            xMm: b.homeXMm,
            yMm: b.homeYMm,
            theta: 0,
            sizeMm: b.sizeMm || 40,
            state: 'idle'
          };
        });
        pickPlace.dropZones = snap.pp.dropZones.map(function(dz) {
          return {
            id: dz.id,
            xMm: dz.xMm,
            yMm: dz.yMm,
            radiusMm: dz.radiusMm || 65,
            occupiedCount: 0
          };
        });
        pickPlace.activeBoxId = snap.pp.activeBoxId;
        pickPlace.activeDropZoneId = snap.pp.activeDropZoneId;
        pickPlace.grippedBoxId = null;
        pickPlace.saveState();
      }
      savePersistedTrackState();
      resetSimulationWorld();
      updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
    }

    function undoSimLayout() {
      if (undoStack.length === 0) return;
      var cur = captureSimLayoutSnapshot();
      if (cur) {
        cur._sig = JSON.stringify(cur);
        redoStack.push(cur);
      }
      var prev = undoStack.pop();
      applySimLayoutSnapshot(prev);
      updateUndoRedoButtons();
    }

    function redoSimLayout() {
      if (redoStack.length === 0) return;
      var cur = captureSimLayoutSnapshot();
      if (cur) {
        cur._sig = JSON.stringify(cur);
        undoStack.push(cur);
      }
      var next = redoStack.pop();
      applySimLayoutSnapshot(next);
      updateUndoRedoButtons();
    }

    ['btnSimUndo', 'btnSimFsUndo'].forEach(function(id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('click', undoSimLayout);
    });
    ['btnSimRedo', 'btnSimFsRedo'].forEach(function(id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('click', redoSimLayout);
    });

    document.addEventListener('keydown', function(e) {
      if (!isSimModalOpen) return;
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      var tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      var k = (e.key || '').toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        if (undoStack.length > 0) {
          e.preventDefault();
          undoSimLayout();
        }
      } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
        if (redoStack.length > 0) {
          e.preventDefault();
          redoSimLayout();
        }
      }
    });

    function nudgeRobotByMm(dxMm, dyMm) {
      if (!trackManager || !physics || (simEngine && simEngine.running)) return;
      pushSimHistorySnapshot();
      var isMidRunPause = simEngine && simEngine.getSimTimeMs() > 0;
      if (isConfiguringR2() && physics2) {
        if (isMidRunPause) {
          var cur2 = physics2.getState();
          var nx2 = Math.max(20, Math.min(trackManager.widthMm - 20, cur2.xMm + dxMm));
          var ny2 = Math.max(20, Math.min(trackManager.heightMm - 20, cur2.yMm + dyMm));
          physics2.resetMm(nx2, ny2, cur2.theta);
          if (sensorArray2) sensorArray2.reset();
          lastReading2 = sensorArray2 ? sensorArray2.read(nx2, ny2, cur2.theta, trackManager, 0) : lastReading2;
          updateTelemetryUI(simEngine.getStats());
        } else {
          var sp2 = ensureStartPose2();
          sp2.xMm = Math.max(20, Math.min(trackManager.widthMm - 20, sp2.xMm + dxMm));
          sp2.yMm = Math.max(20, Math.min(trackManager.heightMm - 20, sp2.yMm + dyMm));
          resetSimulationWorld();
          updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
        }
        return;
      }
      if (isMidRunPause) {
        var cur = physics.getState();
        var nx = Math.max(20, Math.min(trackManager.widthMm - 20, cur.xMm + dxMm));
        var ny = Math.max(20, Math.min(trackManager.heightMm - 20, cur.yMm + dyMm));
        physics.resetMm(nx, ny, cur.theta);
        if (sensorArray) sensorArray.reset();
        lastReading = sensorArray ? sensorArray.read(nx, ny, cur.theta, trackManager, 0) : lastReading;
        updateTelemetryUI(simEngine.getStats());
      } else {
        var sp = trackManager.startPose || { xMm: 1100, yMm: 1120, theta: 0 };
        var sx = Math.max(20, Math.min(trackManager.widthMm - 20, sp.xMm + dxMm));
        var sy = Math.max(20, Math.min(trackManager.heightMm - 20, sp.yMm + dyMm));
        trackManager.setStartPose(sx, sy, sp.theta || 0, false);
        savePersistedTrackState();
        resetSimulationWorld();
        updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
      }
    }

    document.addEventListener('keydown', function(e) {
      if (!isSimModalOpen || !robotKeyboardSelected) return;
      if (simEngine && simEngine.running) return;
      var tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      var stepMm = e.shiftKey ? 25 : 10;
      var rotDeg = e.shiftKey ? 5 : 15;
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        nudgeRobotByMm(0, -stepMm);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        nudgeRobotByMm(0, stepMm);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        nudgeRobotByMm(-stepMm, 0);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        nudgeRobotByMm(stepMm, 0);
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        rotateRobotByDeg(rotDeg); // Searah jarum jam
      } else if (e.key === 'PageDown') {
        e.preventDefault();
        rotateRobotByDeg(-rotDeg); // Berlawanan arah jarum jam
      }
    });

    if (btnModeBox) btnModeBox.addEventListener('click', function() { scalePtA = null; scalePtB = null; setPlacementMode('box'); });
    if (btnAddBox) {
      btnAddBox.addEventListener('click', function() {
        if (!pickPlace) return;
        if (simEngine && simEngine.running) simEngine.pause();
        pushSimHistorySnapshot();
        scalePtA = null; scalePtB = null;
        var lastB = pickPlace.boxes.length > 0 ? pickPlace.boxes[pickPlace.boxes.length - 1] : null;
        var maxW = (trackManager && trackManager.widthMm) ? trackManager.widthMm - 40 : 2800;
        var maxH = (trackManager && trackManager.heightMm) ? trackManager.heightMm - 40 : 1800;
        var nx = Math.min(maxW, Math.max(40, lastB ? lastB.xMm + 70 : 1450));
        var ny = Math.min(maxH, Math.max(40, lastB ? lastB.yMm + 40 : 1120));
        pickPlace.addBox(nx, ny);
        pickPlace.saveState();
        setPlacementMode('box');
        resetSimulationWorld();
        updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
      });
    }
    if (btnModeDropZone) btnModeDropZone.addEventListener('click', function() { scalePtA = null; scalePtB = null; setPlacementMode('dropzone'); });
    if (btnAddDropZone) {
      btnAddDropZone.addEventListener('click', function() {
        if (!pickPlace) return;
        if (simEngine && simEngine.running) simEngine.pause();
        pushSimHistorySnapshot();
        scalePtA = null; scalePtB = null;
        var lastDz = pickPlace.dropZones.length > 0 ? pickPlace.dropZones[pickPlace.dropZones.length - 1] : null;
        var maxW = (trackManager && trackManager.widthMm) ? trackManager.widthMm - 70 : 2800;
        var maxH = (trackManager && trackManager.heightMm) ? trackManager.heightMm - 70 : 1800;
        var nx = Math.min(maxW, Math.max(70, lastDz ? lastDz.xMm + 110 : 1500));
        var ny = Math.min(maxH, Math.max(70, lastDz ? lastDz.yMm + 40 : 950));
        pickPlace.addDropZone(nx, ny, 65);
        pickPlace.saveState();
        setPlacementMode('dropzone');
        resetSimulationWorld();
        updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
      });
    }
    if (btnRemovePP) {
      btnRemovePP.addEventListener('click', function() {
        if (!pickPlace || (simEngine && simEngine.running)) return;
        pushSimHistorySnapshot();
        if (placementMode === 'dropzone') {
          pickPlace.removeDropZone(pickPlace.activeDropZoneId);
        } else {
          pickPlace.removeBox(pickPlace.activeBoxId);
        }
        pickPlace.saveState();
        resetSimulationWorld();
        updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
      });
    }
    if (btnResetBoxes) {
      btnResetBoxes.addEventListener('click', function() {
        if (pickPlace) {
          pickPlace.reset();
          updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
        }
      });
    }

    // Mode Penanda Start vs Finish & Kalibrasi Skala Track
    var btnModePan = document.getElementById('btnSimModePan');
    var btnModeStart = document.getElementById('btnSimModeStart');
    var btnModeFinish = document.getElementById('btnSimModeFinish');
    var btnModeCheckpoint = document.getElementById('btnSimModeCheckpoint');
    var btnAddCheckpoint = document.getElementById('btnSimAddCheckpoint');
    var btnRetryCheckpoint = document.getElementById('btnSimRetryCheckpoint');
    var btnCalibrateScale = document.getElementById('btnSimCalibrateScale');
    var elScaleBar = document.getElementById('simScaleBar');
    var elScaleStatus = document.getElementById('simScaleStatus');
    var btnApplyScale = document.getElementById('btnSimApplyScale');
    var btnCancelScale = document.getElementById('btnSimCancelScale');

    var btnFsModePan = document.getElementById('btnSimFsModePan');
    var btnFsModeStart = document.getElementById('btnSimFsModeStart');
    var btnFsModeFinish = document.getElementById('btnSimFsModeFinish');
    var btnFsModeCheckpoint = document.getElementById('btnSimFsModeCheckpoint');
    var btnFsAddCheckpoint = document.getElementById('btnSimFsAddCheckpoint');
    var btnFsRetryCp = document.getElementById('btnSimFsRetryCp');
    var btnFsModeBox = document.getElementById('btnSimFsModeBox');
    var btnFsModeDropZone = document.getElementById('btnSimFsModeDropZone');
    var btnFsScale = document.getElementById('btnSimFsScale');
    var elFsScaleBar = document.getElementById('simFsScaleBar');
    var elFsScaleStatus = document.getElementById('simFsScaleStatus');
    var btnFsApplyScale = document.getElementById('btnSimFsApplyScale');
    var btnFsCancelScale = document.getElementById('btnSimFsCancelScale');

    function setScaleUiState(msg, applyDisabled) {
      if (elScaleStatus) elScaleStatus.textContent = msg;
      if (elFsScaleStatus) elFsScaleStatus.textContent = msg;
      if (btnApplyScale) btnApplyScale.disabled = applyDisabled;
      if (btnFsApplyScale) btnFsApplyScale.disabled = applyDisabled;
    }

    function setPlacementMode(mode) {
      placementMode = mode || 'start';
      var isCalib = (placementMode === 'calibrate_a' || placementMode === 'calibrate_b');
      if (btnModePan) btnModePan.classList.toggle('active', placementMode === 'pan');
      if (btnModeStart) btnModeStart.classList.toggle('active', placementMode === 'start');
      if (btnModeFinish) btnModeFinish.classList.toggle('active', placementMode === 'finish');
      if (btnModeCheckpoint) btnModeCheckpoint.classList.toggle('active', placementMode === 'checkpoint');
      if (btnModeBox) btnModeBox.classList.toggle('active', placementMode === 'box');
      if (btnModeDropZone) btnModeDropZone.classList.toggle('active', placementMode === 'dropzone');
      if (btnCalibrateScale) btnCalibrateScale.classList.toggle('active', isCalib);
      if (elScaleBar) elScaleBar.classList.toggle('hidden', !isCalib);

      if (btnFsModePan) btnFsModePan.classList.toggle('active', placementMode === 'pan');
      if (btnFsModeStart) btnFsModeStart.classList.toggle('active', placementMode === 'start');
      if (btnFsModeFinish) btnFsModeFinish.classList.toggle('active', placementMode === 'finish');
      if (btnFsModeCheckpoint) btnFsModeCheckpoint.classList.toggle('active', placementMode === 'checkpoint');
      if (btnFsModeBox) btnFsModeBox.classList.toggle('active', placementMode === 'box');
      if (btnFsModeDropZone) btnFsModeDropZone.classList.toggle('active', placementMode === 'dropzone');
      if (btnFsScale) btnFsScale.classList.toggle('active', isCalib);
      if (elFsScaleBar) elFsScaleBar.classList.toggle('hidden', !isCalib);

      var tc = document.getElementById('simTrackCanvas');
      if (tc) tc.style.cursor = (placementMode === 'pan') ? 'grab' : '';
    }

    function startCalibrationFlow() {
      if (simEngine && simEngine.running) simEngine.pause();
      scalePtA = null;
      scalePtB = null;
      setScaleUiState('Langkah 1/2: Klik/tap Titik A pada track...', true);
      setPlacementMode('calibrate_a');
    }

    function cancelCalibrationFlow() {
      scalePtA = null;
      scalePtB = null;
      setPlacementMode('start');
    }

    function applyCalibrationScale(fromFs) {
      if (!trackManager || !scalePtA || !scalePtB) return;
      var measuredMm = Math.hypot(scalePtB.xMm - scalePtA.xMm, scalePtB.yMm - scalePtA.yMm);
      if (measuredMm < 10) {
        setStatusMessage('Jarak titik A dan B terlalu dekat. Pilih 2 titik yang lebih berjauhan.', 'error');
        return;
      }
      var inputEl = document.getElementById(fromFs ? 'simFsScaleInput' : 'simScaleInput');
      var unitEl = document.getElementById(fromFs ? 'simFsScaleUnit' : 'simScaleUnit');
      var rawVal = parseFloat(inputEl ? inputEl.value : 0);
      var unit = (unitEl && unitEl.value) || 'm';
      var mult = unit === 'm' ? 1000 : (unit === 'cm' ? 10 : 1);
      var realMm = rawVal * mult;
      if (!isFinite(realMm) || realMm <= 0) {
        setStatusMessage('Masukkan jarak asli yang valid (> 0).', 'error');
        return;
      }
      try {
        pushSimHistorySnapshot();
        var ratio = realMm / measuredMm;
        var info = trackManager.rescaleTrack(ratio);
        savePersistedTrackState();
        scalePtA = null;
        scalePtB = null;
        setPlacementMode('start');
        resetSimulationWorld();
        updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
        setStatusMessage('Skala track berhasil disesuaikan menjadi ' + info.widthMm + '×' + info.heightMm + ' mm (ukuran fisik robot tetap konstan).', 'success');
      } catch (scaleErr) {
        setStatusMessage('Gagal mengubah skala track: ' + scaleErr.message, 'error');
      }
    }

    function findNearestCheckpoint(xMm, yMm, maxDistMm) {
      var best = null;
      var bestD = maxDistMm || Infinity;
      for (var i = 0; i < checkpoints.length; i++) {
        var d = Math.hypot(checkpoints[i].xMm - xMm, checkpoints[i].yMm - yMm);
        if (d <= bestD) {
          bestD = d;
          best = checkpoints[i];
        }
      }
      return best;
    }

    function addCheckpointAt(xMm, yMm, thetaRad) {
      var cp = {
        id: _nextCheckpointId++,
        xMm: Number(xMm) || 1100,
        yMm: Number(yMm) || 1120,
        theta: Number(thetaRad) || 0
      };
      checkpoints.push(cp);
      activeCheckpointId = cp.id;
      savePersistedTrackState();
      return cp;
    }

    function retryAtCheckpoint() {
      if (!simEngine || !physics || !trackManager) return;
      if (simEngine.running) simEngine.pause();

      var cp = null;
      var cpLabel = 'Start';
      if (checkpoints.length > 0) {
        // Prioritas 1: Checkpoint paling terakhir yang sudah dilewati robot pada run ini
        var targetCpId = lastReachedCheckpointId || activeCheckpointId;
        if (targetCpId) {
          for (var i = 0; i < checkpoints.length; i++) {
            if (checkpoints[i].id === targetCpId) {
              cp = checkpoints[i];
              cpLabel = 'CP ' + (i + 1);
              break;
            }
          }
        }
        // Prioritas 2: Jika belum ada yang cocok, pilih Checkpoint terdekat
        if (!cp) {
          var stCur = physics.getState();
          cp = findNearestCheckpoint(stCur.xMm, stCur.yMm, Infinity);
          var idxFound = checkpoints.indexOf(cp);
          cpLabel = 'CP ' + (idxFound >= 0 ? (idxFound + 1) : 1);
        }
      } else if (trackManager.startPose) {
        cp = trackManager.startPose;
      }
      if (!cp) return;

      physics.resetMm(cp.xMm, cp.yMm, cp.theta || 0);
      if (sensorArray) sensorArray.reset();
      if (pinBridge) pinBridge.reset();
      if (typeof simEngine.resetKeepClock === 'function') {
        simEngine.resetKeepClock();
      }
      trailPoints.push([cp.xMm, cp.yMm]);
      lastCmds = { left: { duty: 0, dir: 0 }, right: { duty: 0, dir: 0 } };
      lastReading = sensorArray ? sensorArray.read(cp.xMm, cp.yMm, cp.theta || 0, trackManager, 0) : lastReading;
      if (robotMode === 'pick_place' && pickPlace && pinBridge) {
        lastPickPlaceStatus = pickPlace.step(cp.xMm, cp.yMm, cp.theta || 0, 0, 1);
        pinBridge.writeIrObjectPin(lastPickPlaceStatus.irDetected);
      }
      updateControlButtons(simEngine.getStats());
      updateTelemetryUI(simEngine.getStats());
      setPlacementMode('start');
      robotKeyboardSelected = true;
      if (document.activeElement && document.activeElement.tagName === 'BUTTON') {
        document.activeElement.blur();
      }
      setStatusMessage('Robot diposisikan ulang ke ' + cpLabel + ' (waktu & progres tetap terjaga). Gunakan Panah/PgUp/PgDn untuk atur posisi/sudut, lalu klik Jalankan.', 'info');
    }

    if (btnRetryCheckpoint) btnRetryCheckpoint.addEventListener('click', retryAtCheckpoint);
    if (btnFsRetryCp) btnFsRetryCp.addEventListener('click', retryAtCheckpoint);

    if (btnModePan) btnModePan.addEventListener('click', function() { scalePtA = null; scalePtB = null; setPlacementMode('pan'); });
    if (btnModeStart) btnModeStart.addEventListener('click', function() { scalePtA = null; scalePtB = null; setPlacementMode('start'); });
    if (btnModeFinish) btnModeFinish.addEventListener('click', function() { scalePtA = null; scalePtB = null; setPlacementMode('finish'); });
    if (btnModeCheckpoint) {
      btnModeCheckpoint.addEventListener('click', function() {
        scalePtA = null; scalePtB = null;
        if (checkpoints.length === 0 && trackManager && trackManager.startPose) {
          addCheckpointAt(trackManager.startPose.xMm + 120, trackManager.startPose.yMm, trackManager.startPose.theta);
        }
        setPlacementMode('checkpoint');
      });
    }
    if (btnAddCheckpoint) {
      btnAddCheckpoint.addEventListener('click', function() {
        if (simEngine && simEngine.running) simEngine.pause();
        pushSimHistorySnapshot();
        var ref = checkpoints.length > 0 ? checkpoints[checkpoints.length - 1] : (physics ? physics.getState() : trackManager.startPose);
        var maxW = (trackManager && trackManager.widthMm) ? trackManager.widthMm - 40 : 2800;
        var maxH = (trackManager && trackManager.heightMm) ? trackManager.heightMm - 40 : 1800;
        var nx = Math.min(maxW, Math.max(40, (ref ? ref.xMm : 1100) + 120));
        var ny = Math.min(maxH, Math.max(40, (ref ? ref.yMm : 1120)));
        addCheckpointAt(nx, ny, ref ? (ref.theta || 0) : 0);
        setPlacementMode('checkpoint');
        updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
      });
    }
    if (btnFsModeCheckpoint && btnModeCheckpoint) btnFsModeCheckpoint.addEventListener('click', function() { btnModeCheckpoint.click(); });
    if (btnFsAddCheckpoint && btnAddCheckpoint) btnFsAddCheckpoint.addEventListener('click', function() { btnAddCheckpoint.click(); });
    if (btnCalibrateScale) btnCalibrateScale.addEventListener('click', startCalibrationFlow);
    if (btnCancelScale) btnCancelScale.addEventListener('click', cancelCalibrationFlow);
    if (btnApplyScale) btnApplyScale.addEventListener('click', function() { applyCalibrationScale(false); });
    if (btnFsModePan) btnFsModePan.addEventListener('click', function() { scalePtA = null; scalePtB = null; setPlacementMode('pan'); });
    if (btnFsModeStart) btnFsModeStart.addEventListener('click', function() { scalePtA = null; scalePtB = null; setPlacementMode('start'); });
    if (btnFsModeFinish) btnFsModeFinish.addEventListener('click', function() { scalePtA = null; scalePtB = null; setPlacementMode('finish'); });
    if (btnFsModeBox) btnFsModeBox.addEventListener('click', function() { scalePtA = null; scalePtB = null; setPlacementMode('box'); });
    if (btnFsModeDropZone) btnFsModeDropZone.addEventListener('click', function() { scalePtA = null; scalePtB = null; setPlacementMode('dropzone'); });
    if (btnFsScale) btnFsScale.addEventListener('click', startCalibrationFlow);
    if (btnFsCancelScale) btnFsCancelScale.addEventListener('click', cancelCalibrationFlow);
    if (btnFsApplyScale) btnFsApplyScale.addEventListener('click', function() { applyCalibrationScale(true); });

    // Atur Posisi Start Robot via input atau drag langsung di kanvas
    var btnApplyPose = document.getElementById('btnSimApplyPose');
    if (btnApplyPose) {
      btnApplyPose.addEventListener('click', function() {
        if (!trackManager || !physics) return;
        if (simEngine && simEngine.running) simEngine.pause();
        pushSimHistorySnapshot();
        var xMm = parseFloat(document.getElementById('simStartX').value) || 0;
        var yMm = parseFloat(document.getElementById('simStartY').value) || 0;
        var deg = parseFloat(document.getElementById('simStartTheta').value) || 0;
        if (isConfiguringR2()) {
          startPose2 = {
            xMm: Math.max(20, Math.min(trackManager.widthMm - 20, xMm)),
            yMm: Math.max(20, Math.min(trackManager.heightMm - 20, yMm)),
            theta: (deg * Math.PI) / 180
          };
        } else {
          trackManager.setStartPose(xMm, yMm, (deg * Math.PI) / 180, false);
          savePersistedTrackState();
        }
        resetSimulationWorld();
        updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
      });
    }

    function rotateRobotByDeg(deltaDeg) {
      if (!trackManager || !physics) return;
      if (simEngine && simEngine.running) simEngine.pause();
      pushSimHistorySnapshot();
      var isMidRunPause = simEngine && simEngine.getSimTimeMs() > 0;
      var isFsNormalNow = (typeof document !== 'undefined' && document.fullscreenElement === canvasWrapEl && !fsLayoutActive);
      if (isMidRunPause || isFsNormalNow) {
        var curSt = physics.getState();
        var nextLiveDeg = Math.round(curSt.thetaDeg) + deltaDeg;
        while (nextLiveDeg > 180) nextLiveDeg -= 360;
        while (nextLiveDeg < -180) nextLiveDeg += 360;
        var nextLiveRad = (nextLiveDeg * Math.PI) / 180;
        physics.resetMm(curSt.xMm, curSt.yMm, nextLiveRad);
        if (!isMidRunPause && trackManager.startPose) {
          trackManager.setStartPose(curSt.xMm, curSt.yMm, nextLiveRad, false);
          savePersistedTrackState();
        }
        if (sensorArray) sensorArray.reset();
        lastReading = sensorArray ? sensorArray.read(curSt.xMm, curSt.yMm, nextLiveRad, trackManager, 0) : lastReading;
        updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
        return;
      }
      if (placementMode === 'checkpoint' && checkpoints.length > 0) {
        var cpTarget = checkpoints.find(function(c) { return c.id === activeCheckpointId; }) || checkpoints[0];
        var cpDeg = Math.round(((cpTarget.theta || 0) * 180) / Math.PI) + deltaDeg;
        while (cpDeg > 180) cpDeg -= 360;
        while (cpDeg < -180) cpDeg += 360;
        cpTarget.theta = (cpDeg * Math.PI) / 180;
        savePersistedTrackState();
        updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
        return;
      }
      if (isConfiguringR2()) {
        var sp2Rot = ensureStartPose2();
        var curDeg2 = Math.round((sp2Rot.theta * 180) / Math.PI);
        var nextDeg2 = curDeg2 + deltaDeg;
        while (nextDeg2 > 180) nextDeg2 -= 360;
        while (nextDeg2 < -180) nextDeg2 += 360;
        sp2Rot.theta = (nextDeg2 * Math.PI) / 180;
        resetSimulationWorld();
        updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
        return;
      }
      var sp = trackManager.startPose || { xMm: 1100, yMm: 1120, theta: 0 };
      var curDeg = Math.round((sp.theta * 180) / Math.PI);
      var nextDeg = curDeg + deltaDeg;
      while (nextDeg > 180) nextDeg -= 360;
      while (nextDeg < -180) nextDeg += 360;
      trackManager.setStartPose(sp.xMm, sp.yMm, (nextDeg * Math.PI) / 180, false);
      savePersistedTrackState();
      resetSimulationWorld();
      updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
    }
    var btnRotLeft = document.getElementById('btnSimRotateLeft');
    var btnRotRight = document.getElementById('btnSimRotateRight');
    if (btnRotLeft) btnRotLeft.addEventListener('click', function() { rotateRobotByDeg(-15); });
    if (btnRotRight) btnRotRight.addEventListener('click', function() { rotateRobotByDeg(15); });

    var trackCanvas = document.getElementById('simTrackCanvas');
    if (trackCanvas) {
      var canvasClientToMm = function(clientX, clientY) {
        var rect = trackCanvas.getBoundingClientRect();
        var cx = clientX - rect.left;
        var cy = clientY - rect.top;
        return {
          xMm: (cx - lastRenderTransform.offsetX) / (lastRenderTransform.scale || 1),
          yMm: (cy - lastRenderTransform.offsetY) / (lastRenderTransform.scale || 1)
        };
      };
      var handleCalibrationTap = function(clientX, clientY) {
        var pt = canvasClientToMm(clientX, clientY);
        if (placementMode === 'calibrate_a') {
          scalePtA = { xMm: pt.xMm, yMm: pt.yMm };
          scalePtB = null;
          setScaleUiState('Langkah 2/2: Klik/tap Titik B pada track...', true);
          setPlacementMode('calibrate_b');
          return true;
        }
        if (placementMode === 'calibrate_b') {
          scalePtB = { xMm: pt.xMm, yMm: pt.yMm };
          var distMm = Math.round(Math.hypot(scalePtB.xMm - scalePtA.xMm, scalePtB.yMm - scalePtA.yMm));
          setScaleUiState('Jarak A–B saat ini: ' + distMm + ' mm. Jarak asli:', false);
          return true;
        }
        return false;
      };
      var moveRobotToPointer = function(clientX, clientY) {
        if (!trackManager || !physics || (simEngine && simEngine.running)) return;
        if (placementMode === 'calibrate_a' || placementMode === 'calibrate_b') return;
        var pt = canvasClientToMm(clientX, clientY);
        var isMidRunPause = simEngine && simEngine.getSimTimeMs() > 0;
        if (placementMode === 'finish') {
          trackManager.setFinishPoint(pt.xMm, pt.yMm);
          savePersistedTrackState();
        } else if (placementMode === 'checkpoint') {
          var cpEdit = checkpoints.find(function(c) { return c.id === activeCheckpointId; });
          if (!cpEdit) {
            cpEdit = addCheckpointAt(pt.xMm, pt.yMm, 0);
          } else {
            cpEdit.xMm = Math.max(20, Math.min(trackManager.widthMm - 20, pt.xMm));
            cpEdit.yMm = Math.max(20, Math.min(trackManager.heightMm - 20, pt.yMm));
            savePersistedTrackState();
          }
          updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
          return;
        } else if (placementMode === 'box' && pickPlace) {
          pickPlace.setPrimaryBoxPos(pt.xMm, pt.yMm);
          pickPlace.saveState();
        } else if (placementMode === 'dropzone' && pickPlace) {
          pickPlace.setDropZone(pt.xMm, pt.yMm);
          pickPlace.saveState();
        } else if (isMidRunPause) {
          if (isConfiguringR2() && physics2) {
            var curLive2 = physics2.getState();
            var clampedX2 = Math.max(20, Math.min(trackManager.widthMm - 20, pt.xMm));
            var clampedY2 = Math.max(20, Math.min(trackManager.heightMm - 20, pt.yMm));
            physics2.resetMm(clampedX2, clampedY2, curLive2.theta);
            if (sensorArray2) sensorArray2.reset();
            lastReading2 = sensorArray2 ? sensorArray2.read(clampedX2, clampedY2, curLive2.theta, trackManager, 0) : lastReading2;
            updateTelemetryUI(simEngine.getStats());
            return;
          }
          // Saat simulasi dijeda di tengah jalan: geser posisi robot langsung tanpa mereset waktu & progres!
          var curLive = physics.getState();
          var clampedX = Math.max(20, Math.min(trackManager.widthMm - 20, pt.xMm));
          var clampedY = Math.max(20, Math.min(trackManager.heightMm - 20, pt.yMm));
          physics.resetMm(clampedX, clampedY, curLive.theta);
          if (sensorArray) sensorArray.reset();
          lastReading = sensorArray ? sensorArray.read(clampedX, clampedY, curLive.theta, trackManager, 0) : lastReading;
          updateTelemetryUI(simEngine.getStats());
          return;
        } else if (isConfiguringR2()) {
          var sp2Drag = ensureStartPose2();
          sp2Drag.xMm = Math.max(20, Math.min(trackManager.widthMm - 20, pt.xMm));
          sp2Drag.yMm = Math.max(20, Math.min(trackManager.heightMm - 20, pt.yMm));
        } else {
          var curTheta = trackManager.startPose ? trackManager.startPose.theta : 0;
          trackManager.setStartPose(pt.xMm, pt.yMm, curTheta, false);
          savePersistedTrackState();
        }
        resetSimulationWorld();
        updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
      };
      var selectNearestPickPlaceItem = function(clientX, clientY) {
        var pt = canvasClientToMm(clientX, clientY);
        if (placementMode === 'checkpoint') {
          var ncp = findNearestCheckpoint(pt.xMm, pt.yMm, 55);
          if (ncp) activeCheckpointId = ncp.id;
          return;
        }
        if (!pickPlace) return;
        if (placementMode === 'box') {
          var nb = pickPlace.findNearestBox(pt.xMm, pt.yMm, 55);
          if (nb) pickPlace.activeBoxId = nb.id;
        } else if (placementMode === 'dropzone') {
          var ndz = pickPlace.findNearestDropZone(pt.xMm, pt.yMm, 25);
          if (ndz) pickPlace.activeDropZoneId = ndz.id;
        }
      };
      var isNearActiveMarker = function(clientX, clientY) {
        if (!trackManager) return true;
        var pt = canvasClientToMm(clientX, clientY);
        if (placementMode === 'box' && pickPlace) {
          return !!pickPlace.findNearestBox(pt.xMm, pt.yMm, 120);
        }
        if (placementMode === 'dropzone' && pickPlace) {
          return !!pickPlace.findNearestDropZone(pt.xMm, pt.yMm, 80);
        }
        var ref = (placementMode === 'finish' && trackManager.finishPoint)
          ? trackManager.finishPoint
          : (physics ? physics.getState() : trackManager.startPose);
        var dist = Math.hypot(pt.xMm - ref.xMm, pt.yMm - ref.yMm);
        return dist <= 150;
      };

      var isPanningCanvas = false;
      var panStartX = 0;
      var panStartY = 0;
      var panScrollLeft = 0;
      var panScrollTop = 0;

      // Mouse drag (desktop)
      trackCanvas.addEventListener('mousedown', function(e) {
        if (simEngine && simEngine.running) return;
        var isFsNormal = (typeof document !== 'undefined' && document.fullscreenElement === canvasWrapEl && !fsLayoutActive);
        var ptClick = canvasClientToMm(e.clientX, e.clientY);
        var stNow = physics ? physics.getState() : null;
        var nearRobot = stNow ? (Math.hypot(ptClick.xMm - stNow.xMm, ptClick.yMm - stNow.yMm) <= 110) : false;

        if (isFsNormal) {
          // Di mode Fullscreen normal: kunci tata letak (CP, Box, Drop Zone, Finish tidak bisa digeser),
          // cukup klik robot untuk memilih kontrol keyboard (Panah / PgUp / PgDn)
          robotKeyboardSelected = nearRobot;
          return;
        }

        if (placementMode === 'pan') {
          robotKeyboardSelected = nearRobot;
          isPanningCanvas = true;
          panStartX = e.clientX;
          panStartY = e.clientY;
          var wrap = trackCanvas.parentElement;
          panScrollLeft = wrap ? wrap.scrollLeft : 0;
          panScrollTop = wrap ? wrap.scrollTop : 0;
          trackCanvas.style.cursor = 'grabbing';
          return;
        }

        if (handleCalibrationTap(e.clientX, e.clientY)) return;
        robotKeyboardSelected = (placementMode === 'start' || nearRobot);
        pushSimHistorySnapshot();
        selectNearestPickPlaceItem(e.clientX, e.clientY);
        isDraggingRobot = true;
        moveRobotToPointer(e.clientX, e.clientY);
      });
      window.addEventListener('mousemove', function(e) {
        if (isPanningCanvas) {
          var wrap = trackCanvas.parentElement;
          if (wrap) {
            wrap.scrollLeft = panScrollLeft - (e.clientX - panStartX);
            wrap.scrollTop = panScrollTop - (e.clientY - panStartY);
          }
          return;
        }
        if (!isDraggingRobot) return;
        moveRobotToPointer(e.clientX, e.clientY);
      });
      window.addEventListener('mouseup', function() {
        if (isPanningCanvas) {
          isPanningCanvas = false;
          trackCanvas.style.cursor = (placementMode === 'pan') ? 'grab' : '';
        }
        isDraggingRobot = false;
      });

      // Touch drag (mobile): sentuh di dekat robot untuk geser robot, sentuh di area lain untuk scroll kanvas
      trackCanvas.addEventListener('touchstart', function(e) {
        if (simEngine && simEngine.running) return;
        var isFsNormalT = (typeof document !== 'undefined' && document.fullscreenElement === canvasWrapEl && !fsLayoutActive);
        if (isFsNormalT) return;
        if (placementMode === 'pan') return;
        if (!e.touches || e.touches.length !== 1) return;
        var t = e.touches[0];
        if (handleCalibrationTap(t.clientX, t.clientY)) {
          e.preventDefault();
          return;
        }
        if (canvasZoom <= 1.0 || placementMode === 'finish' || isNearActiveMarker(t.clientX, t.clientY)) {
          pushSimHistorySnapshot();
          selectNearestPickPlaceItem(t.clientX, t.clientY);
          isDraggingRobot = true;
          e.preventDefault();
          moveRobotToPointer(t.clientX, t.clientY);
        }
      }, { passive: false });
      trackCanvas.addEventListener('touchmove', function(e) {
        if (!isDraggingRobot || !e.touches || e.touches.length !== 1) return;
        e.preventDefault();
        moveRobotToPointer(e.touches[0].clientX, e.touches[0].clientY);
      }, { passive: false });
      window.addEventListener('touchend', function() {
        isDraggingRobot = false;
      });
      window.addEventListener('touchcancel', function() {
        isDraggingRobot = false;
      });
    }

    // Kontrol Zoom Kanvas (In / Out / Fit) + Ctrl+Wheel
    function setCanvasZoom(nextZoom) {
      canvasZoom = Math.max(0.5, Math.min(4.0, Math.round(nextZoom * 100) / 100));
      var lbl = document.getElementById('simZoomLabel');
      if (lbl) lbl.textContent = Math.round(canvasZoom * 100) + '%';
    }
    var btnZoomIn = document.getElementById('btnSimZoomIn');
    var btnZoomOut = document.getElementById('btnSimZoomOut');
    var btnZoomFit = document.getElementById('btnSimZoomFit');
    if (btnZoomIn) btnZoomIn.addEventListener('click', function() { setCanvasZoom(canvasZoom + 0.25); });
    if (btnZoomOut) btnZoomOut.addEventListener('click', function() { setCanvasZoom(canvasZoom - 0.25); });
    if (btnZoomFit) btnZoomFit.addEventListener('click', function() {
      followRobotMode = false;
      updateFollowButtons();
      setCanvasZoom(1.0);
    });

    function updateFollowButtons() {
      var b1 = document.getElementById('btnSimFollowRobot');
      var b2 = document.getElementById('btnSimFsFollow');
      if (b1) b1.classList.toggle('active', followRobotMode);
      if (b2) b2.classList.toggle('active', followRobotMode);
    }
    function toggleFollowRobot() {
      followRobotMode = !followRobotMode;
      if (followRobotMode && canvasZoom <= 1.25) {
        setCanvasZoom(2.5);
      }
      updateFollowButtons();
    }

    var btnFollow = document.getElementById('btnSimFollowRobot');
    var btnFullscreen = document.getElementById('btnSimFullscreen');
    var btnFsLayout = document.getElementById('btnSimFsLayout');
    var btnFsToggleLayout = document.getElementById('btnSimFsToggleLayout');
    var fsLayoutBarEl = document.getElementById('simFsLayoutBar');
    var btnPopout = document.getElementById('btnSimPopout');
    var canvasWrapEl = document.getElementById('simCanvasWrap');
    var fsHudEl = document.getElementById('simFullscreenHud');
    var fsDragHandleEl = document.getElementById('simFsDragHandle');
    var fsLayoutActive = false;

    // Buat floating menu fullscreen dapat digeser-geser (mouse & touch)
    if (fsHudEl) {
      var hudDragging = false;
      var hudStartX = 0, hudStartY = 0, hudOrigLeft = 0, hudOrigTop = 0;

      var startHudDrag = function(clientX, clientY) {
        var rect = fsHudEl.getBoundingClientRect();
        fsHudEl.style.transform = 'none';
        fsHudEl.style.left = rect.left + 'px';
        fsHudEl.style.top = rect.top + 'px';
        hudStartX = clientX;
        hudStartY = clientY;
        hudOrigLeft = rect.left;
        hudOrigTop = rect.top;
        hudDragging = true;
        fsHudEl.classList.add('dragging');
      };
      var moveHudDrag = function(clientX, clientY) {
        if (!hudDragging) return;
        var dx = clientX - hudStartX;
        var dy = clientY - hudStartY;
        var maxL = Math.max(8, window.innerWidth - fsHudEl.offsetWidth - 8);
        var maxT = Math.max(8, window.innerHeight - fsHudEl.offsetHeight - 8);
        var nextL = Math.max(8, Math.min(maxL, hudOrigLeft + dx));
        var nextT = Math.max(8, Math.min(maxT, hudOrigTop + dy));
        fsHudEl.style.left = nextL + 'px';
        fsHudEl.style.top = nextT + 'px';
      };
      var endHudDrag = function() {
        if (!hudDragging) return;
        hudDragging = false;
        fsHudEl.classList.remove('dragging');
      };

      fsHudEl.addEventListener('mousedown', function(e) {
        e.stopPropagation();
        var isInteractive = e.target && e.target.closest('button, input, select, a');
        if (isInteractive && e.target !== fsDragHandleEl) return;
        startHudDrag(e.clientX, e.clientY);
      });
      window.addEventListener('mousemove', function(e) {
        if (hudDragging) moveHudDrag(e.clientX, e.clientY);
      });
      window.addEventListener('mouseup', endHudDrag);

      fsHudEl.addEventListener('touchstart', function(e) {
        e.stopPropagation();
        if (!e.touches || e.touches.length !== 1) return;
        var isInteractive = e.target && e.target.closest('button, input, select, a');
        if (isInteractive && e.target !== fsDragHandleEl) return;
        e.preventDefault();
        startHudDrag(e.touches[0].clientX, e.touches[0].clientY);
      }, { passive: false });
      window.addEventListener('touchmove', function(e) {
        if (!hudDragging || !e.touches || e.touches.length !== 1) return;
        moveHudDrag(e.touches[0].clientX, e.touches[0].clientY);
      }, { passive: false });
      window.addEventListener('touchend', endHudDrag);
      window.addEventListener('touchcancel', endHudDrag);
    }

    function setFsLayoutActive(enabled) {
      fsLayoutActive = Boolean(enabled);
      if (fsLayoutActive && followRobotMode) {
        followRobotMode = false;
        updateFollowButtons();
        setCanvasZoom(1.0);
      }
      if (fsLayoutBarEl) fsLayoutBarEl.classList.toggle('hidden', !fsLayoutActive);
      if (btnFsToggleLayout) btnFsToggleLayout.classList.toggle('active', fsLayoutActive);
      if (btnFsLayout) btnFsLayout.classList.toggle('active', fsLayoutActive && document.fullscreenElement === canvasWrapEl);
      var btnFsFollowEl = document.getElementById('btnSimFsFollow');
      if (btnFsFollowEl) btnFsFollowEl.classList.toggle('hidden', fsLayoutActive);
    }

    if (btnFollow) btnFollow.addEventListener('click', toggleFollowRobot);
    if (btnFullscreen && canvasWrapEl) {
      btnFullscreen.addEventListener('click', function() {
        setFsLayoutActive(false);
        if (placementMode !== 'calibrate_a' && placementMode !== 'calibrate_b') {
          setPlacementMode('start');
        }
        if (!document.fullscreenElement) {
          canvasWrapEl.requestFullscreen && canvasWrapEl.requestFullscreen();
        } else {
          document.exitFullscreen && document.exitFullscreen();
        }
      });
    }
    if (btnFsLayout && canvasWrapEl) {
      btnFsLayout.addEventListener('click', function() {
        if (simEngine && simEngine.running) simEngine.pause();
        setFsLayoutActive(true);
        if (!document.fullscreenElement) {
          canvasWrapEl.requestFullscreen && canvasWrapEl.requestFullscreen();
        }
      });
    }
    if (btnFsToggleLayout) {
      btnFsToggleLayout.addEventListener('click', function() {
        if (!fsLayoutActive && simEngine && simEngine.running) simEngine.pause();
        setFsLayoutActive(!fsLayoutActive);
      });
    }
    if (btnPopout) {
      btnPopout.addEventListener('click', function() {
        popoutHasConnected = true;
        window.open('/sim-view.html', 'arduiblok_sim_live_view', 'width=1200,height=800');
        setTimeout(broadcastTrackSnapshot, 400);
      });
    }

    document.addEventListener('fullscreenchange', function() {
      var isFsNow = (document.fullscreenElement === canvasWrapEl);
      if (fsHudEl) fsHudEl.classList.toggle('hidden', !isFsNow);
      var fsSerialPanelEl = document.getElementById('simFsSerialPanel');
      var btnFsSerialEl = document.getElementById('btnSimFsSerial');
      if (!isFsNow && fsSerialPanelEl) {
        fsSerialPanelEl.classList.add('hidden');
        if (btnFsSerialEl) btnFsSerialEl.classList.remove('active');
      }
      if (btnFullscreen) btnFullscreen.classList.toggle('active', isFsNow && !fsLayoutActive);
      if (btnFsLayout) btnFsLayout.classList.toggle('active', isFsNow && fsLayoutActive);
      lastFitBox = null;
    });

    // Floating Serial Monitor Simulasi di Fullscreen
    var btnFsSerial = document.getElementById('btnSimFsSerial');
    var fsSerialPanel = document.getElementById('simFsSerialPanel');
    var fsSerialHeader = document.getElementById('simFsSerialHeader');
    var btnFsSerialPause = document.getElementById('btnSimFsSerialPause');
    var btnFsSerialClear = document.getElementById('btnSimFsSerialClear');
    var btnFsSerialClose = document.getElementById('btnSimFsSerialClose');
    var fsSerialInput = document.getElementById('simFsSerialInput');
    var btnFsSerialSend = document.getElementById('btnSimFsSerialSend');

    function toggleFsSerialPanel(forceShow) {
      if (!fsSerialPanel) return;
      var show = (typeof forceShow === 'boolean') ? forceShow : fsSerialPanel.classList.contains('hidden');
      fsSerialPanel.classList.toggle('hidden', !show);
      if (btnFsSerial) btnFsSerial.classList.toggle('active', show);
      if (show) flushFsSerialOutput();
    }
    if (btnFsSerial) btnFsSerial.addEventListener('click', function() { toggleFsSerialPanel(); });
    if (btnFsSerialClose) btnFsSerialClose.addEventListener('click', function() { toggleFsSerialPanel(false); });
    if (btnFsSerialClear) {
      btnFsSerialClear.addEventListener('click', function() {
        fsSerialBuffer = '';
        flushFsSerialOutput();
      });
    }
    if (btnFsSerialPause) {
      btnFsSerialPause.addEventListener('click', function() {
        fsSerialPaused = !fsSerialPaused;
        btnFsSerialPause.textContent = fsSerialPaused ? '▶ Lanjut' : '⏸ Jeda Log';
        btnFsSerialPause.classList.toggle('active', fsSerialPaused);
        if (!fsSerialPaused) flushFsSerialOutput();
      });
    }
    function sendFsSerialText() {
      if (!fsSerialInput || !simEngine || typeof simEngine.sendSerial !== 'function') return;
      var txt = fsSerialInput.value;
      if (!txt) return;
      simEngine.sendSerial(txt + '\n');
      fsSerialInput.value = '';
    }
    if (btnFsSerialSend) btnFsSerialSend.addEventListener('click', sendFsSerialText);
    if (fsSerialInput) {
      fsSerialInput.addEventListener('keydown', function(e) {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          sendFsSerialText();
        }
      });
    }

    if (fsSerialPanel && fsSerialHeader) {
      var serDragging = false, serStartX = 0, serStartY = 0, serOrigL = 0, serOrigT = 0;
      var startSerDrag = function(cx, cy) {
        var r = fsSerialPanel.getBoundingClientRect();
        fsSerialPanel.style.right = 'auto';
        fsSerialPanel.style.bottom = 'auto';
        fsSerialPanel.style.left = r.left + 'px';
        fsSerialPanel.style.top = r.top + 'px';
        serStartX = cx; serStartY = cy; serOrigL = r.left; serOrigT = r.top;
        serDragging = true;
      };
      var moveSerDrag = function(cx, cy) {
        if (!serDragging) return;
        var maxL = Math.max(8, window.innerWidth - fsSerialPanel.offsetWidth - 8);
        var maxT = Math.max(8, window.innerHeight - fsSerialPanel.offsetHeight - 8);
        fsSerialPanel.style.left = Math.max(8, Math.min(maxL, serOrigL + (cx - serStartX))) + 'px';
        fsSerialPanel.style.top = Math.max(8, Math.min(maxT, serOrigT + (cy - serStartY))) + 'px';
      };
      fsSerialPanel.addEventListener('mousedown', function(e) { e.stopPropagation(); });
      fsSerialPanel.addEventListener('touchstart', function(e) { e.stopPropagation(); }, { passive: true });
      fsSerialHeader.addEventListener('mousedown', function(e) {
        if (e.target && e.target.closest('button')) return;
        e.stopPropagation();
        startSerDrag(e.clientX, e.clientY);
      });
      window.addEventListener('mousemove', function(e) { if (serDragging) moveSerDrag(e.clientX, e.clientY); });
      window.addEventListener('mouseup', function() { serDragging = false; });
      fsSerialHeader.addEventListener('touchstart', function(e) {
        if (e.target && e.target.closest('button')) return;
        if (!e.touches || e.touches.length !== 1) return;
        e.stopPropagation();
        e.preventDefault();
        startSerDrag(e.touches[0].clientX, e.touches[0].clientY);
      }, { passive: false });
      window.addEventListener('touchmove', function(e) {
        if (serDragging && e.touches && e.touches.length === 1) {
          moveSerDrag(e.touches[0].clientX, e.touches[0].clientY);
        }
      }, { passive: false });
      window.addEventListener('touchend', function() { serDragging = false; });
    }

    var btnFsRotLeft = document.getElementById('btnSimFsRotLeft');
    var btnFsRotRight = document.getElementById('btnSimFsRotRight');
    var btnFsMainRotLeft = document.getElementById('btnSimFsMainRotLeft');
    var btnFsMainRotRight = document.getElementById('btnSimFsMainRotRight');
    var btnFsAddBox = document.getElementById('btnSimFsAddBox');
    var btnFsAddDropZone = document.getElementById('btnSimFsAddDropZone');
    var btnFsRemovePP = document.getElementById('btnSimFsRemovePP');
    var btnFsResetBoxes = document.getElementById('btnSimFsResetBoxes');
    if (btnFsRotLeft) btnFsRotLeft.addEventListener('click', function() { rotateRobotByDeg(-15); });
    if (btnFsRotRight) btnFsRotRight.addEventListener('click', function() { rotateRobotByDeg(15); });
    if (btnFsMainRotLeft) btnFsMainRotLeft.addEventListener('click', function() { rotateRobotByDeg(-15); });
    if (btnFsMainRotRight) btnFsMainRotRight.addEventListener('click', function() { rotateRobotByDeg(15); });
    if (btnFsAddBox && btnAddBox) btnFsAddBox.addEventListener('click', function() { btnAddBox.click(); });
    if (btnFsAddDropZone && btnAddDropZone) btnFsAddDropZone.addEventListener('click', function() { btnAddDropZone.click(); });
    if (btnFsRemovePP && btnRemovePP) btnFsRemovePP.addEventListener('click', function() { btnRemovePP.click(); });
    if (btnFsResetBoxes && btnResetBoxes) btnFsResetBoxes.addEventListener('click', function() { btnResetBoxes.click(); });

    var btnFsRun = document.getElementById('btnSimFsRun');
    var btnFsPause = document.getElementById('btnSimFsPause');
    var btnFsReset = document.getElementById('btnSimFsReset');
    var btnFsFollow = document.getElementById('btnSimFsFollow');
    var btnFsZoomIn = document.getElementById('btnSimFsZoomIn');
    var btnFsZoomOut = document.getElementById('btnSimFsZoomOut');
    var btnFsZoomFit = document.getElementById('btnSimFsZoomFit');
    var btnFsExit = document.getElementById('btnSimFsExit');

    if (btnFsRun) btnFsRun.addEventListener('click', function() { if (simEngine && simEngine.lastFlashBytes) simEngine.start(); else compileAndLoad(true); });
    if (btnFsPause) btnFsPause.addEventListener('click', function() { if (simEngine) simEngine.pause(); });
    if (btnFsReset) btnFsReset.addEventListener('click', function() { if (simEngine) { simEngine.reset(); resetSimulationWorld(); updateTelemetryUI(simEngine.getStats()); } });
    if (btnFsFollow) btnFsFollow.addEventListener('click', toggleFollowRobot);
    if (btnFsZoomIn) btnFsZoomIn.addEventListener('click', function() { setCanvasZoom(canvasZoom + 0.25); });
    if (btnFsZoomOut) btnFsZoomOut.addEventListener('click', function() { setCanvasZoom(canvasZoom - 0.25); });
    if (btnFsZoomFit) btnFsZoomFit.addEventListener('click', function() { followRobotMode = false; updateFollowButtons(); setCanvasZoom(1.0); });
    if (btnFsExit) btnFsExit.addEventListener('click', function() { if (document.fullscreenElement) document.exitFullscreen(); });

    if (liveBroadcastChannel) {
      liveBroadcastChannel.onmessage = function(ev) {
        var msg = ev.data || {};
        if (msg.type === 'hello') {
          popoutHasConnected = true;
          broadcastTrackSnapshot();
        } else if (msg.type === 'cmd') {
          if (msg.action === 'run') {
            if (simEngine && simEngine.lastFlashBytes) simEngine.start();
            else compileAndLoad(true);
          } else if (msg.action === 'pause') {
            if (simEngine) simEngine.pause();
          } else if (msg.action === 'reset') {
            if (simEngine) {
              simEngine.reset();
              resetSimulationWorld();
              updateTelemetryUI(simEngine.getStats());
            }
          }
        }
      };
    }

    if (trackCanvas && trackCanvas.parentElement) {
      trackCanvas.parentElement.addEventListener('wheel', function(e) {
        if (e.ctrlKey) {
          e.preventDefault();
          setCanvasZoom(canvasZoom + (e.deltaY < 0 ? 0.2 : -0.2));
        }
      }, { passive: false });
    }

    // Modal Bantuan (? Bantuan)
    var btnHelp = document.getElementById('btnSimHelp');
    var btnCloseHelp = document.getElementById('btnCloseSimHelpModal');
    var helpModal = document.getElementById('simHelpModal');
    if (btnHelp && helpModal) {
      btnHelp.addEventListener('click', function() {
        helpModal.classList.remove('hidden');
      });
    }
    if (btnCloseHelp && helpModal) {
      btnCloseHelp.addEventListener('click', function() {
        helpModal.classList.add('hidden');
      });
    }

    // Toggle Panel Konfigurasi (Drawer Mengambang di Mobile / Side Panel di Desktop)
    var btnToggleCfg = document.getElementById('btnSimToggleConfig');
    var btnCloseCfg = document.getElementById('btnSimCloseConfig');
    var cfgPanel = document.getElementById('simCfgPanel');
    if (btnToggleCfg && cfgPanel) {
      btnToggleCfg.addEventListener('click', function() {
        cfgPanel.classList.toggle('sim-cfg-open');
        cfgPanel.classList.toggle('sim-cfg-collapsed');
      });
    }
    if (btnCloseCfg && cfgPanel) {
      btnCloseCfg.addEventListener('click', function() {
        cfgPanel.classList.remove('sim-cfg-open');
        cfgPanel.classList.add('sim-cfg-collapsed');
      });
    }
    if (selPreset) {
      selPreset.addEventListener('change', function() {
        if (physics) {
          physics.applyPreset(selPreset.value, true);
          if (pickPlace && payload.gripperOffsetMm) {
          pickPlace.setConfig({
            gripperOffsetMm: payload.gripperOffsetMm,
            irOffsetMm: payload.irOffsetMm
          });
        }
        syncConfigInputsFromState();
        }
      });
    }
    if (btnApplyCfg) {
      btnApplyCfg.addEventListener('click', applyConfigFromInputs);
    }
    if (btnOpenMon) {
      btnOpenMon.addEventListener('click', function() {
        var modal = document.getElementById('serialMonitorModal');
        if (modal) modal.classList.remove('hidden');
      });
    }
    if (btnOpenPlot) {
      btnOpenPlot.addEventListener('click', function() {
        if (root.ArduiBlokPlotter && root.ArduiBlokPlotter.openModal) {
          root.ArduiBlokPlotter.openModal();
        }
      });
    }

    // Tab switching di panel konfigurasi
    var tabBtns = document.querySelectorAll('.sim-cfg-tab-btn');
    tabBtns.forEach(function(tb) {
      tb.addEventListener('click', function() {
        var targetId = tb.getAttribute('data-sim-tab');
        tabBtns.forEach(function(b) { b.classList.remove('active'); });
        tb.classList.add('active');
        document.querySelectorAll('.sim-cfg-pane').forEach(function(pane) {
          pane.classList.toggle('hidden', pane.id !== targetId);
        });
      });
    });

    if (root.ArduiBlokRobotDesigner && typeof root.ArduiBlokRobotDesigner.setOnApply === 'function') {
      root.ArduiBlokRobotDesigner.setOnApply(function(payload) {
        initModules();
        if (physics && payload.trackWidthMm) {
          physics.setParams({ trackWidthMm: payload.trackWidthMm }, true);
        }
        if (physics2 && payload.trackWidthMm) {
          physics2.setParams({ trackWidthMm: payload.trackWidthMm }, false);
        }
        if (sensorArray) {
          sensorArray.setConfig({
            count: payload.sensorCount,
            spacingMm: payload.sensorSpacingMm,
            useCustomOffsets: Boolean(payload.enabled),
            customOffsets: payload.sensorOffsets || []
          }, true);
        }
        if (sensorArray2) {
          sensorArray2.setConfig({
            count: payload.sensorCount,
            spacingMm: payload.sensorSpacingMm,
            useCustomOffsets: Boolean(payload.enabled),
            customOffsets: payload.sensorOffsets || []
          }, false);
        }
        if (pickPlace && payload.gripperOffsetMm) {
          pickPlace.setConfig({
            gripperOffsetMm: payload.gripperOffsetMm,
            irOffsetMm: payload.irOffsetMm
          });
        }
        syncConfigInputsFromState();
        resetSimulationWorld();
        updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
        setStatusMessage(payload.enabled
          ? 'Desain robot kustom diterapkan (Lebar roda: ' + payload.trackWidthMm + ' mm, Sensor: ' + payload.sensorCount + ').'
          : 'Desain robot dikembalikan ke bodi standar.', 'success');
      });
    }

    applyRobotMode(robotMode);
    updateBoardButtonState();

    // Mode Adu 2 Robot (1v1 Race)
    var btnRaceMode = document.getElementById('btnSimRaceMode');
    var raceBar = document.getElementById('simRaceBar');
    var selRaceTarget = document.getElementById('simRaceTargetSelect');
    var elR1Info = document.getElementById('simRaceR1Info');
    var elR2Controls = document.getElementById('simRaceR2Controls');
    var selR2User = document.getElementById('simRaceUserSelect');
    var selR2Cloud = document.getElementById('simRaceCloudSelect');
    var btnR2Refresh = document.getElementById('btnSimRaceRefreshCloud');
    var inpR2Ino = document.getElementById('simRaceUploadIno');
    var inpRaceTrailColor = document.getElementById('simRaceTrailColor');
    var elR2Status = document.getElementById('simRaceR2Status');
    var r2CloudCache = [];

    function escHtml(s) {
      return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    function setR2Status(msg, isError) {
      if (!elR2Status) return;
      elR2Status.textContent = msg;
      elR2Status.classList.toggle('status-err', Boolean(isError));
    }

    function syncRaceTargetUI() {
      var target = selRaceTarget ? selRaceTarget.value : 'r2';
      if (elR1Info) elR1Info.classList.toggle('hidden', target !== 'r1');
      if (elR2Controls) elR2Controls.classList.toggle('hidden', target !== 'r2');
      if (inpRaceTrailColor) {
        inpRaceTrailColor.value = (target === 'r1') ? trailColor1 : trailColor2;
      }
      syncPoseInputs();
    }

    function renderR2ProjectOptions(filterOwner) {
      if (!selR2Cloud) return;
      var isUserMode = selR2User && !selR2User.classList.contains('hidden');
      if (isUserMode && !filterOwner) {
        selR2Cloud.innerHTML = '<option value="">-- Pilih User Dulu --</option>';
        return;
      }
      var items = isUserMode
        ? r2CloudCache.filter(function(item) { return item.owner === filterOwner; })
        : r2CloudCache;

      if (items.length === 0) {
        selR2Cloud.innerHTML = '<option value="">-- Belum ada proyek --</option>';
        return;
      }
      var opts = '<option value="">-- Pilih Nama Proyek --</option>';
      items.forEach(function(item) {
        var val = (item.isAdmin ? 'admin:' : 'user:') + item.id;
        opts += '<option value="' + escHtml(val) + '">' + escHtml(item.name) + '</option>';
      });
      selR2Cloud.innerHTML = opts;
    }

    async function compileAndLoadR2Code(codeStr, label) {
      initModules();
      if (!codeStr || !String(codeStr).trim()) {
        setR2Status('Kode R2 kosong', true);
        return false;
      }
      setR2Status('Mengkompilasi ' + label + '...', false);
      try {
        var fqbn = (root.currentBoardConfig && root.currentBoardConfig.fqbn) || 'arduino:avr:uno';
        var res = await fetch('/compile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: String(codeStr), fqbn: fqbn })
        });
        var result = await res.json();
        if (!result.success) {
          setR2Status('Gagal kompilasi R2', true);
          setStatusMessage('Kompilasi Robot 2 gagal: ' + translateCompileErrors(result.log || result.error), 'error');
          return false;
        }
        simEngine2.loadBase64Hex(result.hex);
        r2ProgramName = label;
        r2Ready = true;
        setR2Status('Siap: ' + label, false);
        resetSimulationWorld();
        updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
        setStatusMessage('Program Robot 2 (' + label + ') siap untuk adu 1v1!', 'success');
        return true;
      } catch (err) {
        setR2Status('Gagal memuat R2', true);
        setStatusMessage('Gagal kompilasi Robot 2: ' + err.message, 'error');
        return false;
      }
    }

    async function loadR2CloudProjects() {
      if (!selR2Cloud) return;
      var token = (root.ArduiBlokAuth && typeof root.ArduiBlokAuth.getToken === 'function')
        ? root.ArduiBlokAuth.getToken()
        : null;
      if (!token) {
        if (selR2User) selR2User.classList.add('hidden');
        selR2Cloud.innerHTML = '<option value="">-- Login untuk proyek Cloud --</option>';
        return;
      }

      var user = (root.ArduiBlokAuth && typeof root.ArduiBlokAuth.getUser === 'function')
        ? root.ArduiBlokAuth.getUser()
        : null;
      var isAdminUser = Boolean(user && (user.isAdmin || user.role === 'superadmin' || user.role === 'admin'));
      selR2Cloud.innerHTML = '<option value="">Memuat proyek...</option>';

      try {
        var headers = { 'Authorization': 'Bearer ' + token };
        r2CloudCache = [];

        if (isAdminUser) {
          var prevOwner = selR2User ? selR2User.value : '';
          var resAdm = await fetch('/api/admin/projects', { headers: headers });
          if (resAdm.ok) {
            var dataAdm = await resAdm.json();
            if (dataAdm && Array.isArray(dataAdm.projects)) {
              dataAdm.projects.forEach(function(p) {
                var ownerName = p.ownerUsername || p.username || p.ownerEmail || 'Tanpa Nama';
                r2CloudCache.push({
                  id: p.id,
                  name: p.name || p.title || 'Proyek Tanpa Nama',
                  owner: ownerName,
                  isAdmin: true
                });
              });
            }
          }
          // Pastikan proyek milik admin sendiri juga tetap ada jika belum masuk
          var resOwn = await fetch('/api/projects', { headers: headers });
          if (resOwn.ok) {
            var dataOwn = await resOwn.json();
            if (dataOwn && Array.isArray(dataOwn.projects)) {
              var seenIds = {};
              r2CloudCache.forEach(function(x) { seenIds[String(x.id)] = true; });
              dataOwn.projects.forEach(function(p) {
                if (!seenIds[String(p.id)]) {
                  r2CloudCache.push({
                    id: p.id,
                    name: p.name || p.title || 'Proyek Tanpa Nama',
                    owner: (user && user.username) || 'Saya',
                    isAdmin: false
                  });
                }
              });
            }
          }

          if (selR2User) {
            var ownersMap = {};
            r2CloudCache.forEach(function(item) { ownersMap[item.owner] = true; });
            var owners = Object.keys(ownersMap).sort(function(a, b) { return a.localeCompare(b); });
            var uOpts = '<option value="">-- Pilih Nama User --</option>';
            owners.forEach(function(o) {
              uOpts += '<option value="' + escHtml(o) + '">' + escHtml(o) + '</option>';
            });
            selR2User.innerHTML = uOpts;
            selR2User.classList.remove('hidden');
            if (prevOwner && ownersMap[prevOwner]) {
              selR2User.value = prevOwner;
            }
            renderR2ProjectOptions(selR2User.value);
          }
        } else {
          if (selR2User) selR2User.classList.add('hidden');
          var res = await fetch('/api/projects', { headers: headers });
          var data = await res.json();
          if (data && Array.isArray(data.projects)) {
            r2CloudCache = data.projects.map(function(p) {
              return {
                id: p.id,
                name: p.name || p.title || 'Proyek Tanpa Nama',
                owner: (user && user.username) || '',
                isAdmin: false
              };
            });
          }
          renderR2ProjectOptions('');
        }
      } catch (err) {
        selR2Cloud.innerHTML = '<option value="">-- Gagal memuat Cloud --</option>';
      }
    }

    if (btnRaceMode && raceBar) {
      btnRaceMode.addEventListener('click', function() {
        raceMode = !raceMode;
        btnRaceMode.classList.toggle('active', raceMode);
        raceBar.classList.toggle('hidden', !raceMode);
        syncRaceTargetUI();
        if (raceMode) {
          loadR2CloudProjects();
        }
        resetSimulationWorld();
        updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
      });
    }
    if (selRaceTarget) {
      selRaceTarget.addEventListener('change', syncRaceTargetUI);
    }
    if (inpRaceTrailColor) {
      inpRaceTrailColor.addEventListener('input', function() {
        var target = selRaceTarget ? selRaceTarget.value : 'r2';
        if (target === 'r1') {
          trailColor1 = inpRaceTrailColor.value || '#0ea5e9';
        } else {
          trailColor2 = inpRaceTrailColor.value || '#ef4444';
        }
      });
    }
    if (selR2User) {
      selR2User.addEventListener('change', function() {
        renderR2ProjectOptions(selR2User.value);
      });
    }
    if (btnR2Refresh) {
      btnR2Refresh.addEventListener('click', loadR2CloudProjects);
    }
    if (selR2Cloud) {
      selR2Cloud.addEventListener('change', async function() {
        var val = selR2Cloud.value;
        if (!val) return;
        var token = (root.ArduiBlokAuth && typeof root.ArduiBlokAuth.getToken === 'function')
          ? root.ArduiBlokAuth.getToken()
          : null;
        if (!token) {
          setR2Status('Login dibutuhkan', true);
          return;
        }
        var isAdmin = val.indexOf('admin:') === 0;
        var projId = val.replace(/^(admin:|user:)/, '');
        var url = (isAdmin ? '/api/admin/projects/' : '/api/projects/') + encodeURIComponent(projId);
        var label = selR2Cloud.options[selR2Cloud.selectedIndex] ? selR2Cloud.options[selR2Cloud.selectedIndex].textContent : 'Proyek Cloud';
        setR2Status('Mengambil ' + label + '...', false);
        try {
          var res = await fetch(url, { headers: { 'Authorization': 'Bearer ' + token } });
          var data = await res.json();
          var proj = data && (data.project || data);
          var codeStr = proj && (proj.cppCode || proj.code || '');
          if (!codeStr) {
            setR2Status('Proyek tidak memiliki kode C++', true);
            return;
          }
          await compileAndLoadR2Code(codeStr, label);
        } catch (err) {
          setR2Status('Gagal ambil proyek', true);
        }
      });
    }
    if (inpR2Ino) {
      inpR2Ino.addEventListener('change', function(e) {
        var f = e.target.files && e.target.files[0];
        if (!f) return;
        var reader = new FileReader();
        reader.onload = function(ev) {
          compileAndLoadR2Code(String(ev.target.result || ''), f.name);
        };
        reader.readAsText(f);
        inpR2Ino.value = '';
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindUIEvents);
  } else {
    bindUIEvents();
  }

  root.ArduiBlokSimulatorUI = {
    openModal: openSimulatorModal,
    closeModal: closeSimulatorModal,
    compileAndLoad: compileAndLoad,
    updateBoardButtonState: updateBoardButtonState,
    translateCompileErrors: translateCompileErrors,
    isBoardSupportedForSim: isBoardSupportedForSim
  };

})(typeof window !== 'undefined' ? window : this);
