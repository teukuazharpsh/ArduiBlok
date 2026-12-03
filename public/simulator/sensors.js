/**
 * ArduiBlok — Line Follower Sensor Array Model (public/simulator/sensors.js)
 * Computes sensor world positions, samples average luminance over each circular spot,
 * applies optional Gaussian noise, and outputs 10-bit ADC (0..1023) or digital (0/1) with hysteresis.
 */

(function(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ArduiBlokSensors = factory();
  }
})(typeof window !== 'undefined' ? window : globalThis, function() {
  'use strict';

  var STORAGE_KEY = 'arduiblok_sim_sensor_config';

  function getDefaultConfig() {
    return {
      count: 5,
      spacingMm: 14,
      forwardOffsetMm: 75,
      heightMm: 4,
      spotRadiusMm: 3,
      enableNoise: false,
      noiseStd: 0.02,
      mode: 'analog',        // 'analog' | 'digital'
      threshold: 512,        // 0..1023
      hysteresis: 60,        // 0..400
      polarity: 'dark_line', // 'dark_line' | 'light_line'
      offTrackDelayMs: 500,
      useCustomOffsets: false,
      customOffsets: [] // [{ dxMm, dyMm }, ...] relatif terhadap titik tengah poros roda
    };
  }

  function cloneConfig(src) {
    var out = {};
    for (var k in src) {
      if (Object.prototype.hasOwnProperty.call(src, k)) {
        if (Array.isArray(src[k])) {
          out[k] = src[k].map(function(pt) {
            return { dxMm: Number(pt.dxMm) || 0, dyMm: Number(pt.dyMm) || 0 };
          });
        } else {
          out[k] = src[k];
        }
      }
    }
    return out;
  }

  function saveConfig(cfg) {
    if (typeof localStorage === 'undefined') return false;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
      return true;
    } catch (e) {
      return false;
    }
  }

  function loadConfig() {
    var base = getDefaultConfig();
    if (typeof localStorage === 'undefined') return base;
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return base;
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        for (var k in base) {
          if (Object.prototype.hasOwnProperty.call(parsed, k)) {
            if (Array.isArray(base[k]) && Array.isArray(parsed[k])) {
              base[k] = parsed[k].slice(0, 16).map(function(pt) {
                return { dxMm: Number(pt.dxMm) || 0, dyMm: Number(pt.dyMm) || 0 };
              });
            } else if (typeof base[k] === 'boolean') base[k] = Boolean(parsed[k]);
            else if (typeof base[k] === 'number') {
              var n = Number(parsed[k]);
              if (isFinite(n)) base[k] = n;
            } else if (!Array.isArray(base[k])) {
              base[k] = String(parsed[k]);
            }
          }
        }
      }
    } catch (e) {}
    return base;
  }

  /**
   * Generator derau Gaussian (Box-Muller transform) dengan mean 0 dan std tertentu.
   */
  function sampleGaussian(std) {
    if (!std || std <= 0) return 0;
    var u1 = Math.random();
    var u2 = Math.random();
    if (u1 < 1e-7) u1 = 1e-7;
    var z0 = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
    return z0 * std;
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function SensorArray(config) {
    this.config = config ? cloneConfig(config) : getDefaultConfig();
    this.digitalStates = new Array(this.config.count).fill(0);
    this.offLineDurationMs = 0;
    this.offTrack = false;
  }

  SensorArray.prototype.setConfig = function(newCfg, persist) {
    var base = cloneConfig(this.config);
    for (var k in newCfg) {
      if (Object.prototype.hasOwnProperty.call(newCfg, k) && Object.prototype.hasOwnProperty.call(base, k)) {
        if (Array.isArray(base[k]) && Array.isArray(newCfg[k])) {
          base[k] = newCfg[k].slice(0, 16).map(function(pt) {
            return { dxMm: Number(pt.dxMm) || 0, dyMm: Number(pt.dyMm) || 0 };
          });
        } else if (typeof base[k] === 'boolean') base[k] = Boolean(newCfg[k]);
        else if (typeof base[k] === 'number') {
          var n = Number(newCfg[k]);
          if (isFinite(n)) base[k] = n;
        } else if (!Array.isArray(base[k])) {
          base[k] = String(newCfg[k]);
        }
      }
    }
    base.count = Math.max(1, Math.min(16, Math.round(base.count)));
    this.config = base;
    if (this.digitalStates.length !== base.count) {
      this.digitalStates = new Array(base.count).fill(0);
    }
    if (persist) saveConfig(this.config);
  };

  SensorArray.prototype.reset = function() {
    this.digitalStates = new Array(this.config.count).fill(0);
    this.offLineDurationMs = 0;
    this.offTrack = false;
  };

  /**
   * Hitung posisi dunia (mm) tiap sensor ke-i (0 = paling kiri, count-1 = paling kanan).
   */
  SensorArray.prototype.getSensorPositions = function(xMm, yMm, theta) {
    var c = this.config;
    var cosT = Math.cos(theta);
    var sinT = Math.sin(theta);
    var positions = [];

    if (c.useCustomOffsets && Array.isArray(c.customOffsets) && c.customOffsets.length > 0) {
      for (var k = 0; k < c.customOffsets.length; k++) {
        var off = c.customOffsets[k];
        var dx = Number(off.dxMm) || 0;
        var dy = Number(off.dyMm) || 0;
        positions.push({
          index: k,
          xMm: xMm + dx * cosT - dy * sinT,
          yMm: yMm + dx * sinT + dy * cosT,
          latOffsetMm: dy
        });
      }
      return positions;
    }

    var half = (c.count - 1) * 0.5;
    for (var i = 0; i < c.count; i++) {
      var latOffset = (i - half) * c.spacingMm;
      var sx = xMm + c.forwardOffsetMm * cosT - latOffset * sinT;
      var sy = yMm + c.forwardOffsetMm * sinT + latOffset * cosT;
      positions.push({ index: i, xMm: sx, yMm: sy, latOffsetMm: latOffset });
    }
    return positions;
  };

  /**
   * Baca seluruh larik sensor pada pose (xMm, yMm, theta) terhadap TrackManager.
   */
  SensorArray.prototype.read = function(xMm, yMm, theta, trackManager, dtMs) {
    var c = this.config;
    var stepMs = (typeof dtMs === 'number' && dtMs >= 0) ? dtMs : 1;
    var effectiveRadius = Math.max(0.5, c.spotRadiusMm + Math.max(0, c.heightMm - 2) * 0.25);
    var positions = this.getSensorPositions(xMm, yMm, theta);

    var highThresh = clamp(c.threshold + c.hysteresis * 0.5, 0, 1023);
    var lowThresh = clamp(c.threshold - c.hysteresis * 0.5, 0, 1023);

    var adcValues = [];
    var digitalValues = [];
    var details = [];
    var onLineCount = 0;

    for (var i = 0; i < positions.length; i++) {
      var pos = positions[i];
      var lum = trackManager.sampleLuminanceAt(pos.xMm, pos.yMm, effectiveRadius);
      // Sinyal garis 0..1 (1 = tepat di atas garis sesuai polaritas)
      var rawSignal = (c.polarity === 'light_line') ? lum : (1 - lum);
      if (c.enableNoise && c.noiseStd > 0) {
        rawSignal = clamp(rawSignal + sampleGaussian(c.noiseStd), 0, 1);
      }

      var adcVal = Math.round(rawSignal * 1023);
      var prevDig = this.digitalStates[i] || 0;
      var digVal = prevDig;
      if (prevDig === 0 && adcVal >= highThresh) {
        digVal = 1;
      } else if (prevDig === 1 && adcVal <= lowThresh) {
        digVal = 0;
      }
      this.digitalStates[i] = digVal;
      if (digVal === 1) onLineCount++;

      adcValues.push(adcVal);
      digitalValues.push(digVal);
      details.push({
        index: i,
        xMm: pos.xMm,
        yMm: pos.yMm,
        luminance: lum,
        signal: rawSignal,
        adc: adcVal,
        digital: digVal
      });
    }

    if (onLineCount === 0) {
      this.offLineDurationMs += stepMs;
    } else {
      this.offLineDurationMs = 0;
    }
    this.offTrack = this.offLineDurationMs >= (c.offTrackDelayMs || 500);

    return {
      mode: c.mode,
      values: c.mode === 'digital' ? digitalValues : adcValues,
      adcValues: adcValues,
      digitalValues: digitalValues,
      sensors: details,
      onLineCount: onLineCount,
      offLineDurationMs: this.offLineDurationMs,
      offTrack: this.offTrack
    };
  };

  return {
    getDefaultConfig: getDefaultConfig,
    loadConfig: loadConfig,
    saveConfig: saveConfig,
    SensorArray: SensorArray
  };
});
