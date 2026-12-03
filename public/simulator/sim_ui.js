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

    resetSimulationWorld();

    // Setiap 1 ms (16.000 siklus AVR), sinkronkan sensor -> CPU -> motor -> fisika -> lap
    simEngine.onChunk(function(simMs, endCycle) {
      var st = physics.getState();
      lastReading = sensorArray.read(st.xMm, st.yMm, st.theta, trackManager, 1);
      pinBridge.writeSensorsToEmulator(lastReading);
      lastCmds = pinBridge.readMotorCommands(endCycle);
      var nextState = physics.step(lastCmds.left, lastCmds.right, 0.001);
      lastLapInfo = trackManager.updateLap(nextState.xMm, nextState.yMm, simMs);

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
    syncPoseInputs();
  }

  function syncPoseInputs() {
    if (!trackManager) return;
    var sp = trackManager.startPose;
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
    var hasHex = simEngine && simEngine.lastFlashBytes !== null;

    if (btnRun) btnRun.disabled = !hasHex || (stats && stats.running);
    if (btnPause) btnPause.disabled = !hasHex || !(stats && stats.running);
    if (btnStep) btnStep.disabled = !hasHex || (stats && stats.running);
    if (btnReset) btnReset.disabled = !hasHex;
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
      if (lastLapInfo && lastLapInfo.finished && lastLapInfo.finishTimeMs !== null) {
        elFinishBanner.textContent = '🏁 FINISH! Waktu: ' + formatTimeMs(lastLapInfo.finishTimeMs);
        elFinishBanner.classList.remove('hidden');
      } else {
        elFinishBanner.classList.add('hidden');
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
    if (canvasZoom <= 1.0) {
      if (parent.style.overflow !== 'hidden') parent.style.overflow = 'hidden';
      vw = Math.max(100, Math.floor(parent.clientWidth));
      vh = Math.max(100, Math.floor(parent.clientHeight));
      lastFitBox = { vw: vw, vh: vh };
      targetW = vw;
      targetH = vh;
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      if (canvas.style.width !== '100%' || canvas.style.height !== '100%') {
        canvas.style.width = '100%';
        canvas.style.height = '100%';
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

    var baseScale = Math.min(vw / trackManager.widthMm, vh / trackManager.heightMm) * 0.94;
    var scale = baseScale * canvasZoom;
    var offsetX = (cw - trackManager.widthMm * scale) * 0.5;
    var offsetY = (ch - trackManager.heightMm * scale) * 0.5;
    lastRenderTransform = { scale: scale, offsetX: offsetX, offsetY: offsetY };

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

    // 3. Gambar jejak lintasan robot
    if (trailPoints.length > 1) {
      ctx.save();
      ctx.strokeStyle = 'rgba(14, 165, 233, 0.55)';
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

    // 4. Gambar bodi robot (kustom PNG atau standar), roda, LED D13, dan larik sensor
    var st = physics.getState();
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
      ledPin: 13
    }, true);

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
              var info = trackManager.loadDxf(String(ev.target.result || ''));
              resetSimulationWorld();
              updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
              setStatusMessage('Lintasan DXF berhasil dimuat: ' + f.name + ' (' + info.entitiesCount + ' entitas, ' + info.widthMm + 'x' + info.heightMm + ' mm).', 'success');
            } catch (dxfErr) {
              setStatusMessage('Gagal membaca berkas DXF: ' + dxfErr.message, 'error');
            }
          };
          reader.readAsText(f);
        } else {
          var img = new Image();
          img.onload = function() {
            var info = trackManager.loadCustomImage(img);
            resetSimulationWorld();
            updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
            setStatusMessage('Gambar lintasan kustom berhasil dimuat: ' + f.name + ' (' + info.widthMm + 'x' + info.heightMm + ' mm, asli ' + info.naturalWidth + 'x' + info.naturalHeight + ' px). Geser robot di kanvas atau atur Posisi Start.', 'success');
          };
          img.src = URL.createObjectURL(f);
        }
      });
    }

    // Mode Penanda Start vs Finish & Kalibrasi Skala Track
    var btnModeStart = document.getElementById('btnSimModeStart');
    var btnModeFinish = document.getElementById('btnSimModeFinish');
    var btnCalibrateScale = document.getElementById('btnSimCalibrateScale');
    var elScaleBar = document.getElementById('simScaleBar');
    var elScaleStatus = document.getElementById('simScaleStatus');
    var btnApplyScale = document.getElementById('btnSimApplyScale');
    var btnCancelScale = document.getElementById('btnSimCancelScale');

    function setPlacementMode(mode) {
      placementMode = mode || 'start';
      if (btnModeStart) btnModeStart.classList.toggle('active', placementMode === 'start');
      if (btnModeFinish) btnModeFinish.classList.toggle('active', placementMode === 'finish');
      if (btnCalibrateScale) {
        btnCalibrateScale.classList.toggle('active', placementMode === 'calibrate_a' || placementMode === 'calibrate_b');
      }
      if (elScaleBar) {
        elScaleBar.classList.toggle('hidden', placementMode !== 'calibrate_a' && placementMode !== 'calibrate_b');
      }
    }
    if (btnModeStart) btnModeStart.addEventListener('click', function() { scalePtA = null; scalePtB = null; setPlacementMode('start'); });
    if (btnModeFinish) btnModeFinish.addEventListener('click', function() { scalePtA = null; scalePtB = null; setPlacementMode('finish'); });
    if (btnCalibrateScale) {
      btnCalibrateScale.addEventListener('click', function() {
        if (simEngine && simEngine.running) simEngine.pause();
        scalePtA = null;
        scalePtB = null;
        if (elScaleStatus) elScaleStatus.textContent = 'Langkah 1/2: Klik/tap Titik A pada track...';
        if (btnApplyScale) btnApplyScale.disabled = true;
        setPlacementMode('calibrate_a');
      });
    }
    if (btnCancelScale) {
      btnCancelScale.addEventListener('click', function() {
        scalePtA = null;
        scalePtB = null;
        setPlacementMode('start');
      });
    }
    if (btnApplyScale) {
      btnApplyScale.addEventListener('click', function() {
        if (!trackManager || !scalePtA || !scalePtB) return;
        var measuredMm = Math.hypot(scalePtB.xMm - scalePtA.xMm, scalePtB.yMm - scalePtA.yMm);
        if (measuredMm < 10) {
          setStatusMessage('Jarak titik A dan B terlalu dekat. Pilih 2 titik yang lebih berjauhan.', 'error');
          return;
        }
        var rawVal = parseFloat(document.getElementById('simScaleInput').value);
        var unit = document.getElementById('simScaleUnit').value || 'm';
        var mult = unit === 'm' ? 1000 : (unit === 'cm' ? 10 : 1);
        var realMm = rawVal * mult;
        if (!isFinite(realMm) || realMm <= 0) {
          setStatusMessage('Masukkan jarak asli yang valid (> 0).', 'error');
          return;
        }
        try {
          var ratio = realMm / measuredMm;
          var info = trackManager.rescaleTrack(ratio);
          scalePtA = null;
          scalePtB = null;
          setPlacementMode('start');
          resetSimulationWorld();
          updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
          setStatusMessage('Skala track berhasil disesuaikan menjadi ' + info.widthMm + '×' + info.heightMm + ' mm (ukuran fisik robot tetap konstan).', 'success');
        } catch (scaleErr) {
          setStatusMessage('Gagal mengubah skala track: ' + scaleErr.message, 'error');
        }
      });
    }

    // Atur Posisi Start Robot via input atau drag langsung di kanvas
    var btnApplyPose = document.getElementById('btnSimApplyPose');
    if (btnApplyPose) {
      btnApplyPose.addEventListener('click', function() {
        if (!trackManager || !physics) return;
        if (simEngine && simEngine.running) simEngine.pause();
        var xMm = parseFloat(document.getElementById('simStartX').value) || 0;
        var yMm = parseFloat(document.getElementById('simStartY').value) || 0;
        var deg = parseFloat(document.getElementById('simStartTheta').value) || 0;
        trackManager.setStartPose(xMm, yMm, (deg * Math.PI) / 180, false);
        resetSimulationWorld();
        updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
      });
    }

    function rotateRobotByDeg(deltaDeg) {
      if (!trackManager || !physics) return;
      if (simEngine && simEngine.running) simEngine.pause();
      var sp = trackManager.startPose || { xMm: 1100, yMm: 1120, theta: 0 };
      var curDeg = Math.round((sp.theta * 180) / Math.PI);
      var nextDeg = curDeg + deltaDeg;
      while (nextDeg > 180) nextDeg -= 360;
      while (nextDeg < -180) nextDeg += 360;
      trackManager.setStartPose(sp.xMm, sp.yMm, (nextDeg * Math.PI) / 180, false);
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
          if (elScaleStatus) elScaleStatus.textContent = 'Langkah 2/2: Klik/tap Titik B pada track...';
          if (btnApplyScale) btnApplyScale.disabled = true;
          setPlacementMode('calibrate_b');
          return true;
        }
        if (placementMode === 'calibrate_b') {
          scalePtB = { xMm: pt.xMm, yMm: pt.yMm };
          var distMm = Math.round(Math.hypot(scalePtB.xMm - scalePtA.xMm, scalePtB.yMm - scalePtA.yMm));
          if (elScaleStatus) elScaleStatus.textContent = 'Jarak A–B saat ini: ' + distMm + ' mm. Jarak asli:';
          if (btnApplyScale) btnApplyScale.disabled = false;
          return true;
        }
        return false;
      };
      var moveRobotToPointer = function(clientX, clientY) {
        if (!trackManager || !physics || (simEngine && simEngine.running)) return;
        if (placementMode === 'calibrate_a' || placementMode === 'calibrate_b') return;
        var pt = canvasClientToMm(clientX, clientY);
        if (placementMode === 'finish') {
          trackManager.setFinishPoint(pt.xMm, pt.yMm);
        } else {
          var curTheta = trackManager.startPose ? trackManager.startPose.theta : 0;
          trackManager.setStartPose(pt.xMm, pt.yMm, curTheta, false);
        }
        resetSimulationWorld();
        updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
      };
      var isNearActiveMarker = function(clientX, clientY) {
        if (!trackManager) return true;
        var pt = canvasClientToMm(clientX, clientY);
        var ref = (placementMode === 'finish' && trackManager.finishPoint)
          ? trackManager.finishPoint
          : (physics ? physics.getState() : trackManager.startPose);
        var dist = Math.hypot(pt.xMm - ref.xMm, pt.yMm - ref.yMm);
        return dist <= 150;
      };

      // Mouse drag (desktop)
      trackCanvas.addEventListener('mousedown', function(e) {
        if (simEngine && simEngine.running) return;
        if (handleCalibrationTap(e.clientX, e.clientY)) return;
        isDraggingRobot = true;
        moveRobotToPointer(e.clientX, e.clientY);
      });
      window.addEventListener('mousemove', function(e) {
        if (!isDraggingRobot) return;
        moveRobotToPointer(e.clientX, e.clientY);
      });
      window.addEventListener('mouseup', function() {
        isDraggingRobot = false;
      });

      // Touch drag (mobile): sentuh di dekat robot untuk geser robot, sentuh di area lain untuk scroll kanvas
      trackCanvas.addEventListener('touchstart', function(e) {
        if (simEngine && simEngine.running) return;
        if (!e.touches || e.touches.length !== 1) return;
        var t = e.touches[0];
        if (handleCalibrationTap(t.clientX, t.clientY)) {
          e.preventDefault();
          return;
        }
        if (canvasZoom <= 1.0 || placementMode === 'finish' || isNearActiveMarker(t.clientX, t.clientY)) {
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
    if (btnZoomFit) btnZoomFit.addEventListener('click', function() { setCanvasZoom(1.0); });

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
        if (sensorArray) {
          sensorArray.setConfig({
            count: payload.sensorCount,
            spacingMm: payload.sensorSpacingMm,
            useCustomOffsets: Boolean(payload.enabled),
            customOffsets: payload.sensorOffsets || []
          }, true);
        }
        syncConfigInputsFromState();
        resetSimulationWorld();
        updateTelemetryUI(simEngine ? simEngine.getStats() : { simTimeMs: 0 });
        setStatusMessage(payload.enabled
          ? 'Desain robot kustom diterapkan (Lebar roda: ' + payload.trackWidthMm + ' mm, Sensor: ' + payload.sensorCount + ').'
          : 'Desain robot dikembalikan ke bodi standar.', 'success');
      });
    }

    updateBoardButtonState();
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
