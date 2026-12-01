/**
 * ArduiBlok — Differential Drive & DC Motor Physics Engine (public/simulator/physics.js)
 * Standalone physics module (no dependency on avr8js) with dt = 1 ms (0.001 s).
 * Internal SI units: meters (m), kilograms (kg), seconds (s), radians (rad), Volts (V).
 * Exposes millimeter/degree helpers for UI & track integration.
 */

(function(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ArduiBlokPhysics = factory();
  }
})(typeof window !== 'undefined' ? window : globalThis, function() {
  'use strict';

  var DT = 0.001; // 1 ms fixed timestep
  var GRAVITY = 9.81;
  var STORAGE_KEY = 'arduiblok_sim_physics_params';

  // Preset parameter robot & motor DC
  var PRESETS = {
    tt_gearbox: {
      presetId: 'tt_gearbox',
      label: 'Motor TT Gearbox Kuning (1:48)',
      wheelDiameterMm: 65,
      trackWidthMm: 135,
      massKg: 0.45,
      cgOffsetMm: 0,
      batteryVoltage: 7.4,
      batteryInternalR: 0.25,
      enableBatterySag: true,
      idleCurrentA: 0.08,
      driverDropV: 1.4, // khas L298N
      motorR: 6.0,
      motorKt: 0.0055,
      motorKe: 0.0055,
      gearRatio: 48,
      gearEfficiency: 0.72,
      rotorInertia: 1.2e-6,
      wheelInertia: 2.5e-5,
      dryFrictionNm: 0.012,
      viscousFriction: 0.0018,
      tireFrictionCoeff: 0.75
    },
    n20_micro: {
      presetId: 'n20_micro',
      label: 'Motor N20 Micro Metal (1:50, 600 RPM)',
      wheelDiameterMm: 34,
      trackWidthMm: 105,
      massKg: 0.22,
      cgOffsetMm: 5,
      batteryVoltage: 7.4,
      batteryInternalR: 0.15,
      enableBatterySag: true,
      idleCurrentA: 0.06,
      driverDropV: 0.25, // khas TB6612 / DRV8833 MOSFET
      motorR: 4.5,
      motorKt: 0.0022,
      motorKe: 0.0022,
      gearRatio: 50,
      gearEfficiency: 0.85,
      rotorInertia: 4.0e-7,
      wheelInertia: 6.0e-6,
      dryFrictionNm: 0.004,
      viscousFriction: 0.0005,
      tireFrictionCoeff: 0.85
    },
    n20_fast: {
      presetId: 'n20_fast',
      label: 'Motor N20 High-Speed (1:30, 1000 RPM)',
      wheelDiameterMm: 32,
      trackWidthMm: 100,
      massKg: 0.18,
      cgOffsetMm: 8,
      batteryVoltage: 8.4,
      batteryInternalR: 0.12,
      enableBatterySag: true,
      idleCurrentA: 0.07,
      driverDropV: 0.2,
      motorR: 3.2,
      motorKt: 0.0018,
      motorKe: 0.0018,
      gearRatio: 30,
      gearEfficiency: 0.86,
      rotorInertia: 3.8e-7,
      wheelInertia: 5.0e-6,
      dryFrictionNm: 0.0035,
      viscousFriction: 0.0004,
      tireFrictionCoeff: 0.80
    }
  };

  function cloneParams(src) {
    var out = {};
    for (var k in src) {
      if (Object.prototype.hasOwnProperty.call(src, k)) {
        out[k] = src[k];
      }
    }
    return out;
  }

  function getPreset(presetId) {
    var p = PRESETS[presetId] || PRESETS.tt_gearbox;
    return cloneParams(p);
  }

  function getDefaultParams() {
    return getPreset('tt_gearbox');
  }

  function saveParams(params) {
    if (typeof localStorage === 'undefined') return false;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(params));
      return true;
    } catch (e) {
      return false;
    }
  }

  function loadParams() {
    var base = getDefaultParams();
    if (typeof localStorage === 'undefined') return base;
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return base;
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        for (var k in base) {
          if (Object.prototype.hasOwnProperty.call(parsed, k)) {
            if (typeof base[k] === 'boolean') {
              base[k] = Boolean(parsed[k]);
            } else if (typeof base[k] === 'number') {
              var num = Number(parsed[k]);
              if (isFinite(num)) base[k] = num;
            } else if (typeof base[k] === 'string') {
              base[k] = String(parsed[k]);
            }
          }
        }
      }
    } catch (e) {}
    return base;
  }

  function normalizeAngle(rad) {
    while (rad > Math.PI) rad -= 2 * Math.PI;
    while (rad < -Math.PI) rad += 2 * Math.PI;
    return rad;
  }

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  /**
   * Hitung satu motor DC dengan gearbox, inersia terpantul, gesekan kering & viskos.
   */
  function computeMotorCurrent(omegaWheel, cmd, battLoadedV, p) {
    var duty = clamp(Number(cmd.duty) || 0, 0, 1);
    var dir = cmd.dir === -1 ? -1 : (cmd.dir === 1 ? 1 : 0);
    var brake = Boolean(cmd.brake);

    var omegaMotor = p.gearRatio * omegaWheel;
    var backEmf = p.motorKe * omegaMotor;

    if (dir === 0) {
      if (brake) {
        // Short-circuit / active brake: terminal motor dihubung singkat
        return { vEff: 0, currentA: -backEmf / Math.max(0.05, p.motorR), coast: false };
      }
      // Coast: rangkaian terbuka
      return { vEff: 0, currentA: 0, coast: true };
    }

    var rawV = duty * battLoadedV;
    var magV = rawV > p.driverDropV ? (rawV - p.driverDropV) : 0;
    var vEff = dir * magV;
    var currentA = (vEff - backEmf) / Math.max(0.05, p.motorR);
    return { vEff: vEff, currentA: currentA, coast: false };
  }

  function integrateWheel(omegaWheel, currentA, p, dt) {
    var r = (p.wheelDiameterMm / 1000) * 0.5;
    // Inersia terpantul ke poros roda: roda + setengah massa translasi robot + rotor motor * N^2 * eta
    var jTrans = 0.5 * p.massKg * r * r;
    var jRotorReflected = p.rotorInertia * p.gearRatio * p.gearRatio * p.gearEfficiency;
    var jEff = Math.max(1e-6, p.wheelInertia + jTrans + jRotorReflected);

    var tauEm = p.gearRatio * p.gearEfficiency * p.motorKt * currentA;
    var tauVisc = p.viscousFriction * omegaWheel;

    var eps = 0.02; // rad/s ambang stiction
    var nextOmega = omegaWheel;

    if (Math.abs(omegaWheel) <= eps) {
      var netWithoutDry = tauEm - tauVisc;
      if (Math.abs(netWithoutDry) <= p.dryFrictionNm) {
        nextOmega = 0;
      } else {
        var signDrive = netWithoutDry > 0 ? 1 : -1;
        var alphaStatic = (netWithoutDry - signDrive * p.dryFrictionNm) / jEff;
        nextOmega = omegaWheel + alphaStatic * dt;
      }
    } else {
      var signVel = omegaWheel > 0 ? 1 : -1;
      var tauNet = tauEm - tauVisc - signVel * p.dryFrictionNm;
      var alpha = tauNet / jEff;
      nextOmega = omegaWheel + alpha * dt;
      // Jangan biarkan gesekan membalik arah putaran melewati nol dalam satu langkah
      if ((omegaWheel > 0 && nextOmega < 0) || (omegaWheel < 0 && nextOmega > 0)) {
        if (Math.abs(tauEm) <= p.dryFrictionNm) {
          nextOmega = 0;
        }
      }
    }

    return {
      omegaWheel: nextOmega,
      torqueNm: tauEm
    };
  }

  /**
   * Kelas Mesin Fisika Robot Line Follower.
   */
  function RobotPhysics(params) {
    this.params = params ? cloneParams(params) : getDefaultParams();
    this.reset(0, 0, 0);
  }

  RobotPhysics.prototype.setParams = function(newParams, persist) {
    var base = cloneParams(this.params);
    for (var k in newParams) {
      if (Object.prototype.hasOwnProperty.call(newParams, k) && Object.prototype.hasOwnProperty.call(base, k)) {
        if (typeof base[k] === 'boolean') {
          base[k] = Boolean(newParams[k]);
        } else if (typeof base[k] === 'number') {
          var num = Number(newParams[k]);
          if (isFinite(num)) base[k] = num;
        } else {
          base[k] = newParams[k];
        }
      }
    }
    this.params = base;
    if (persist) {
      saveParams(this.params);
    }
  };

  RobotPhysics.prototype.applyPreset = function(presetId, persist) {
    this.params = getPreset(presetId);
    if (persist) {
      saveParams(this.params);
    }
  };

  RobotPhysics.prototype.reset = function(xMeters, yMeters, thetaRad) {
    this.x = Number(xMeters) || 0;
    this.y = Number(yMeters) || 0;
    this.theta = normalizeAngle(Number(thetaRad) || 0);

    this.omegaL = 0; // kecepatan sudut roda kiri (rad/s)
    this.omegaR = 0; // kecepatan sudut roda kanan (rad/s)
    this.vL = 0;     // kecepatan linear roda kiri (m/s)
    this.vR = 0;     // kecepatan linear roda kanan (m/s)
    this.v = 0;      // kecepatan maju robot (m/s)
    this.omega = 0;  // kecepatan sudut robot (rad/s)
    this.vLat = 0;   // kecepatan selip lateral (m/s)

    this.loadedBatteryV = this.params.batteryVoltage;
    this.currentLA = 0;
    this.currentRA = 0;
    this.effectiveVL = 0;
    this.effectiveVR = 0;
    this.isSlipping = false;
    this.slipFactor = 1.0;
    this.timeS = 0;
  };

  /**
   * Set pose dalam milimeter dan radian (untuk integrasi lintasan).
   */
  RobotPhysics.prototype.resetMm = function(xMm, yMm, thetaRad) {
    this.reset((Number(xMm) || 0) / 1000, (Number(yMm) || 0) / 1000, thetaRad || 0);
  };

  /**
   * Jalankan 1 langkah fisika sebesar dt = 1 ms (0.001 s).
   * leftCmd / rightCmd: { duty: 0..1, dir: -1 | 0 | 1, brake?: boolean }
   */
  RobotPhysics.prototype.step = function(leftCmd, rightCmd, dt) {
    var stepDt = dt || DT;
    var p = this.params;
    var lCmd = leftCmd || { duty: 0, dir: 0 };
    var rCmd = rightCmd || { duty: 0, dir: 0 };

    // 1. Hitung tegangan baterai dengan sag opsional (iterasi 2-pass untuk akurasi arus)
    var battV = p.batteryVoltage;
    var resL = computeMotorCurrent(this.omegaL, lCmd, battV, p);
    var resR = computeMotorCurrent(this.omegaR, rCmd, battV, p);

    if (p.enableBatterySag && p.batteryInternalR > 0) {
      var totalCurrent = Math.abs(resL.currentA) + Math.abs(resR.currentA) + (p.idleCurrentA || 0);
      battV = Math.max(0, p.batteryVoltage - totalCurrent * p.batteryInternalR);
      resL = computeMotorCurrent(this.omegaL, lCmd, battV, p);
      resR = computeMotorCurrent(this.omegaR, rCmd, battV, p);
    }

    this.loadedBatteryV = battV;
    this.currentLA = resL.currentA;
    this.currentRA = resR.currentA;
    this.effectiveVL = resL.vEff;
    this.effectiveVR = resR.vEff;

    // 2. Integrasi dinamika motor & roda
    var intL = integrateWheel(this.omegaL, resL.currentA, p, stepDt);
    var intR = integrateWheel(this.omegaR, resR.currentA, p, stepDt);
    this.omegaL = intL.omegaWheel;
    this.omegaR = intR.omegaWheel;

    var r = (p.wheelDiameterMm / 1000) * 0.5;
    var W = Math.max(0.02, p.trackWidthMm / 1000);

    this.vL = this.omegaL * r;
    this.vR = this.omegaR * r;

    // 3. Kinematika diferensial
    var vIdeal = (this.vR + this.vL) * 0.5;
    var omegaIdeal = (this.vR - this.vL) / W;

    // 4. Batas gaya lateral ban (selip sederhana berdasarkan mu, massa, dan posisi CG)
    var cgFactor = clamp(1 - 0.5 * (Math.abs(p.cgOffsetMm || 0) / Math.max(20, p.trackWidthMm)), 0.5, 1.0);
    var maxLatForce = p.tireFrictionCoeff * p.massKg * GRAVITY * cgFactor;
    var reqLatForce = p.massKg * Math.abs(vIdeal * omegaIdeal);

    var omegaActual = omegaIdeal;
    var vLat = 0;
    this.isSlipping = false;
    this.slipFactor = 1.0;

    if (reqLatForce > maxLatForce && reqLatForce > 1e-6) {
      this.isSlipping = true;
      this.slipFactor = maxLatForce / reqLatForce;
      omegaActual = omegaIdeal * this.slipFactor;
      var yawSign = omegaIdeal >= 0 ? 1 : -1;
      vLat = yawSign * (1 - this.slipFactor) * Math.abs(vIdeal) * 0.35;
    }

    this.v = vIdeal;
    this.omega = omegaActual;
    this.vLat = vLat;

    // 5. Integrasi pose (midpoint heading)
    var thetaMid = this.theta + 0.5 * omegaActual * stepDt;
    this.x += (vIdeal * Math.cos(thetaMid) - vLat * Math.sin(thetaMid)) * stepDt;
    this.y += (vIdeal * Math.sin(thetaMid) + vLat * Math.cos(thetaMid)) * stepDt;
    this.theta = normalizeAngle(this.theta + omegaActual * stepDt);
    this.timeS += stepDt;

    return this.getState();
  };

  RobotPhysics.prototype.getState = function() {
    return {
      x: this.x,
      y: this.y,
      xMm: this.x * 1000,
      yMm: this.y * 1000,
      theta: this.theta,
      thetaDeg: (this.theta * 180) / Math.PI,
      v: this.v,
      vMmS: this.v * 1000,
      omega: this.omega,
      vL: this.vL,
      vR: this.vR,
      omegaL: this.omegaL,
      omegaR: this.omegaR,
      loadedBatteryV: this.loadedBatteryV,
      effectiveVL: this.effectiveVL,
      effectiveVR: this.effectiveVR,
      currentLA: this.currentLA,
      currentRA: this.currentRA,
      isSlipping: this.isSlipping,
      slipFactor: this.slipFactor,
      timeS: this.timeS
    };
  };

  return {
    DT: DT,
    PRESETS: PRESETS,
    getPreset: getPreset,
    getDefaultParams: getDefaultParams,
    loadParams: loadParams,
    saveParams: saveParams,
    RobotPhysics: RobotPhysics
  };
});
