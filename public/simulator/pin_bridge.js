/**
 * ArduiBlok — Pin Bridge & PWM Edge-Timing Decoder (public/simulator/pin_bridge.js)
 * Bridges avr8js GPIO/ADC pins with RobotPhysics, SensorArray, and Motor Drivers
 * (L298N, TB6612, DRV8833, PWM+DIR).
 *
 * PWM Measurement Choice:
 * Uses CPU-cycle-accurate rising/falling edge timing over a 4 ms rolling window
 * (64,000 cycles @ 16 MHz). This works uniformly for hardware Timer0/1/2 PWM,
 * DRV8833 dual-PWM, software PWM, and digital HIGH/LOW without hardcoding timer registers.
 */

(function(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./sim_engine.js'));
  } else {
    root.ArduiBlokPinBridge = factory(root.ArduiBlokSimEngine);
  }
})(typeof window !== 'undefined' ? window : globalThis, function(simEngineMod) {
  'use strict';

  var STORAGE_KEY = 'arduiblok_sim_robot_config';
  var CYCLES_PER_MS = 16000;
  var PWM_WINDOW_MS = 4; // 4 ms rolling window (~4 periods @ 976 Hz, ~2 periods @ 490 Hz)

  function parsePinNumber(pinSpec) {
    if (typeof pinSpec === 'number' && isFinite(pinSpec)) {
      return Math.round(pinSpec);
    }
    if (typeof pinSpec === 'string') {
      var s = pinSpec.trim().toUpperCase();
      if (s.charAt(0) === 'A') {
        var idx = parseInt(s.slice(1), 10);
        if (!isNaN(idx) && idx >= 0 && idx <= 5) return 14 + idx;
      }
      if (s.charAt(0) === 'D') {
        var dIdx = parseInt(s.slice(1), 10);
        if (!isNaN(dIdx)) return dIdx;
      }
      var num = parseInt(s, 10);
      if (!isNaN(num)) return num;
    }
    return -1;
  }

  function pinToAdcChannel(pinSpec) {
    if (typeof pinSpec === 'string') {
      var s = pinSpec.trim().toUpperCase();
      if (s.charAt(0) === 'A') {
        var idx = parseInt(s.slice(1), 10);
        if (!isNaN(idx) && idx >= 0 && idx <= 7) return idx;
      }
    }
    var num = parsePinNumber(pinSpec);
    if (num >= 14 && num <= 19) return num - 14;
    return -1;
  }

  function getDefaultRobotConfig() {
    return {
      driver: 'L298N', // 'L298N' | 'TB6612' | 'DRV8833' | 'PWM_DIR' | 'AFMOTOR_SHIELD'
      left:  { en: 5, pwm: 5, in1: 7, in2: 8, dir: 7, channel: 1 },
      right: { en: 6, pwm: 6, in1: 9, in2: 10, dir: 8, channel: 2 },
      stby: 4, // khusus TB6612 (-1 jika langsung ke VCC)
      sensors: {
        mode: 'analog',
        pins: ['A0', 'A1', 'A2', 'A3', 'A4']
      },
      ledPin: 13,
      pickPlace: {
        irPin: 19, // A5
        irActiveLow: true,
        servoPin: 9
      }
    };
  }

  function cloneConfig(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function normalizeRobotConfig(cfg) {
    var base = getDefaultRobotConfig();
    if (!cfg || typeof cfg !== 'object') return base;

    var validDrivers = ['L298N', 'TB6612', 'DRV8833', 'PWM_DIR', 'AFMOTOR_SHIELD'];
    if (typeof cfg.driver === 'string' && validDrivers.indexOf(cfg.driver.toUpperCase()) !== -1) {
      base.driver = cfg.driver.toUpperCase();
    }

    ['left', 'right'].forEach(function(side) {
      if (cfg[side] && typeof cfg[side] === 'object') {
        ['en', 'pwm', 'in1', 'in2', 'dir'].forEach(function(k) {
          if (cfg[side][k] !== undefined) {
            var p = parsePinNumber(cfg[side][k]);
            if (p >= 0 && p <= 19) base[side][k] = p;
          }
        });
        if (cfg[side].channel !== undefined) {
          var ch = parseInt(cfg[side].channel, 10);
          if (ch >= 1 && ch <= 4) base[side].channel = ch;
        }
      }
    });

    if (cfg.stby !== undefined) {
      var stbyPin = parsePinNumber(cfg.stby);
      base.stby = stbyPin >= 0 ? stbyPin : -1;
    }

    if (cfg.sensors && typeof cfg.sensors === 'object') {
      if (cfg.sensors.mode === 'digital' || cfg.sensors.mode === 'analog') {
        base.sensors.mode = cfg.sensors.mode;
      }
      if (Array.isArray(cfg.sensors.pins) && cfg.sensors.pins.length > 0) {
        base.sensors.pins = cfg.sensors.pins.slice(0, 16).map(function(p) {
          return String(p).trim().toUpperCase();
        });
      }
    }

    if (cfg.ledPin !== undefined) {
      var lp = parsePinNumber(cfg.ledPin);
      if (lp >= 0 && lp <= 19) base.ledPin = lp;
    }

    if (cfg.pickPlace && typeof cfg.pickPlace === 'object') {
      if (cfg.pickPlace.irPin !== undefined) {
        var ip = parsePinNumber(cfg.pickPlace.irPin);
        if (ip >= 0 && ip <= 19) base.pickPlace.irPin = ip;
      }
      if (cfg.pickPlace.irActiveLow !== undefined) {
        base.pickPlace.irActiveLow = Boolean(cfg.pickPlace.irActiveLow);
      }
      if (cfg.pickPlace.servoPin !== undefined) {
        var sp = parsePinNumber(cfg.pickPlace.servoPin);
        if (sp >= 0 && sp <= 19) base.pickPlace.servoPin = sp;
      }
    }

    return base;
  }

  function saveRobotConfig(cfg) {
    if (typeof localStorage === 'undefined') return false;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizeRobotConfig(cfg)));
      return true;
    } catch (e) {
      return false;
    }
  }

  function loadRobotConfig() {
    if (typeof localStorage === 'undefined') return getDefaultRobotConfig();
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return getDefaultRobotConfig();
      return normalizeRobotConfig(JSON.parse(raw));
    } catch (e) {
      return getDefaultRobotConfig();
    }
  }

  /**
   * Ekstrak komentar penanda `// @ARDUIBLOK_ROBOT {...}` dari awal kode .ino.
   */
  function parseRobotMetaFromIno(inoCode) {
    if (typeof inoCode !== 'string') return null;
    var lines = inoCode.split(/\r?\n/).slice(0, 40);
    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].match(/^\s*\/\/\s*@ARDUIBLOK_ROBOT\s+(\{.*\})\s*$/);
      if (m && m[1]) {
        try {
          var parsed = JSON.parse(m[1]);
          return normalizeRobotConfig(parsed);
        } catch (e) {
          return null;
        }
      }
    }
    return null;
  }

  /**
   * Pelacak PWM berbasis waktu tepi naik/turun dalam siklus CPU.
   */
  function PwmTracker(simEngine) {
    this.simEngine = simEngine;
    this.pinMap = (simEngineMod && simEngineMod.ARDUINO_PIN_MAP) || {};
    this.pins = {}; // pinNum -> state
    this._chunkStartCycle = 0;
    this._bindEngine();
  }

  PwmTracker.prototype._bindEngine = function() {
    var self = this;
    this._chunkStartCycle = this.simEngine.cpu ? this.simEngine.cpu.cycles : 0;

    this.simEngine.onPinChange(function(portName, value, oldValue, cycles) {
      var changed = value ^ oldValue;
      if (!changed) return;

      for (var pinStr in self.pins) {
        if (!Object.prototype.hasOwnProperty.call(self.pins, pinStr)) continue;
        var pState = self.pins[pinStr];
        if (pState.port !== portName) continue;
        var mask = 1 << pState.bit;
        if (!(changed & mask)) continue;

        var isHigh = self.simEngine.isPinHigh(pState.pin);
        if (isHigh !== pState.currentHigh) {
          if (pState.currentHigh && cycles > pState.lastCycle) {
            pState.chunkHighCycles += (cycles - pState.lastCycle);
          }
          pState.currentHigh = isHigh;
          pState.lastCycle = cycles;
        }
      }
    });
  };

  PwmTracker.prototype.trackPin = function(pinNum) {
    if (pinNum < 0 || pinNum > 19 || this.pins[pinNum]) return;
    var mapping = this.pinMap[pinNum];
    if (!mapping) return;
    var nowCycle = this.simEngine.cpu ? this.simEngine.cpu.cycles : 0;
    this.pins[pinNum] = {
      pin: pinNum,
      port: mapping.port,
      bit: mapping.bit,
      currentHigh: this.simEngine.isPinHigh(pinNum),
      lastCycle: nowCycle,
      chunkHighCycles: 0,
      history: [] // array of highCycles per 1ms chunk
    };
  };

  PwmTracker.prototype.reset = function() {
    var nowCycle = this.simEngine.cpu ? this.simEngine.cpu.cycles : 0;
    this._chunkStartCycle = nowCycle;
    for (var pinStr in this.pins) {
      if (!Object.prototype.hasOwnProperty.call(this.pins, pinStr)) continue;
      var pState = this.pins[pinStr];
      pState.currentHigh = this.simEngine.isPinHigh(pState.pin);
      pState.lastCycle = nowCycle;
      pState.chunkHighCycles = 0;
      pState.history = [];
    }
  };

  /**
   * Panggil di akhir setiap potongan simulasi 1 ms untuk menutup jendela siklus PWM.
   */
  PwmTracker.prototype.finalizeChunk1ms = function(endCycle) {
    var totalChunkCycles = Math.max(1, endCycle - this._chunkStartCycle);
    this._chunkStartCycle = endCycle;

    for (var pinStr in this.pins) {
      if (!Object.prototype.hasOwnProperty.call(this.pins, pinStr)) continue;
      var pState = this.pins[pinStr];
      if (pState.currentHigh && endCycle > pState.lastCycle) {
        pState.chunkHighCycles += (endCycle - pState.lastCycle);
      }
      pState.lastCycle = endCycle;

      var ratio = Math.max(0, Math.min(1, pState.chunkHighCycles / totalChunkCycles));
      pState.history.push(ratio);
      if (pState.history.length > PWM_WINDOW_MS) {
        pState.history.shift();
      }
      pState.chunkHighCycles = 0;
    }
  };

  PwmTracker.prototype.getDuty = function(pinNum) {
    var pState = this.pins[pinNum];
    if (!pState) {
      return this.simEngine.isPinHigh(pinNum) ? 1.0 : 0.0;
    }
    if (pState.history.length === 0) {
      return pState.currentHigh ? 1.0 : 0.0;
    }
    var sum = 0;
    for (var i = 0; i < pState.history.length; i++) {
      sum += pState.history[i];
    }
    return sum / pState.history.length;
  };

  var AFMOTOR_CHANNELS = {
    1: { pwmPin: 11, bitA: 2, bitB: 3 },
    2: { pwmPin: 3,  bitA: 1, bitB: 4 },
    3: { pwmPin: 6,  bitA: 5, bitB: 7 },
    4: { pwmPin: 5,  bitA: 0, bitB: 6 }
  };

  /**
   * Dekoder shift register 74HC595 untuk Adafruit Motor Shield v1 (AFMotor.h / MotorDriver.h).
   * Pin: LATCH=D12 (PB4), CLK=D4 (PD4), ENABLE=D7 (PD7), DATA=D8 (PB0).
   */
  function ShiftRegister74HC595(simEngine) {
    this.simEngine = simEngine;
    this.shiftReg = 0;
    this.latchedByte = 0;
    this.prevClk = false;
    this.prevLatch = false;
    var self = this;

    simEngine.onPinChange(function(portName, value, oldValue) {
      if (portName !== 'B' && portName !== 'D') return;
      var clk = self.simEngine.isPinHigh(4);
      var latch = self.simEngine.isPinHigh(12);
      var data = self.simEngine.isPinHigh(8);

      if (clk && !self.prevClk) {
        self.shiftReg = ((self.shiftReg << 1) | (data ? 1 : 0)) & 0xff;
      }
      if (latch && !self.prevLatch) {
        self.latchedByte = self.shiftReg;
      }
      self.prevClk = clk;
      self.prevLatch = latch;
    });
  }

  ShiftRegister74HC595.prototype.reset = function() {
    this.shiftReg = 0;
    this.latchedByte = 0;
    this.prevClk = false;
    this.prevLatch = false;
  };

  /**
   * Pelacak lebar pulsa Servo (544..2400 us -> 0..180 derajat) berbasis siklus CPU.
   */
  function ServoPulseTracker(simEngine) {
    this.simEngine = simEngine;
    this.pinMap = (simEngineMod && simEngineMod.ARDUINO_PIN_MAP) || {};
    this.tracked = {}; // pinNum -> { port, bit, prevHigh, riseCycle, lastPulseUs, angle }
    var self = this;

    simEngine.onPinChange(function(portName, value, oldValue, cycles) {
      var changed = value ^ oldValue;
      if (!changed) return;
      for (var pinStr in self.tracked) {
        if (!Object.prototype.hasOwnProperty.call(self.tracked, pinStr)) continue;
        var st = self.tracked[pinStr];
        if (st.port !== portName) continue;
        if (!(changed & (1 << st.bit))) continue;

        var isHigh = self.simEngine.isPinHigh(st.pin);
        if (isHigh && !st.prevHigh) {
          st.riseCycle = cycles;
        } else if (!isHigh && st.prevHigh && st.riseCycle > 0) {
          var pulseUs = (cycles - st.riseCycle) / 16; // 16 siklus = 1 us @ 16 MHz
          if (pulseUs >= 400 && pulseUs <= 2600) {
            st.lastPulseUs = pulseUs;
            var deg = ((pulseUs - 544) / (2400 - 544)) * 180;
            st.angle = Math.max(0, Math.min(180, Math.round(deg)));
          }
        }
        st.prevHigh = isHigh;
      }
    });
  }

  ServoPulseTracker.prototype.trackPin = function(pinNum) {
    if (pinNum < 0 || pinNum > 19 || this.tracked[pinNum]) return;
    var m = this.pinMap[pinNum];
    if (!m) return;
    this.tracked[pinNum] = {
      pin: pinNum,
      port: m.port,
      bit: m.bit,
      prevHigh: false,
      riseCycle: 0,
      lastPulseUs: 0,
      angle: 0
    };
  };

  ServoPulseTracker.prototype.reset = function() {
    for (var pinStr in this.tracked) {
      if (!Object.prototype.hasOwnProperty.call(this.tracked, pinStr)) continue;
      var st = this.tracked[pinStr];
      st.prevHigh = false;
      st.riseCycle = 0;
      st.lastPulseUs = 0;
      st.angle = 0;
    }
  };

  ServoPulseTracker.prototype.getAngle = function(pinNum) {
    var st = this.tracked[pinNum];
    return st ? st.angle : 0;
  };

  /**
   * Jembatan antara SimEngine, SensorArray, TrackManager, dan RobotPhysics.
   */
  function PinBridge(simEngine, robotConfig) {
    this.simEngine = simEngine;
    this.config = normalizeRobotConfig(robotConfig || getDefaultRobotConfig());
    this.pwmTracker = new PwmTracker(simEngine);
    this.shiftReg74HC595 = new ShiftRegister74HC595(simEngine);
    this.servoTracker = new ServoPulseTracker(simEngine);
    this.lastMotorCmd = {
      left: { duty: 0, dir: 0, brake: false },
      right: { duty: 0, dir: 0, brake: false }
    };
    this._registerTrackedPins();
  }

  PinBridge.prototype.setConfig = function(newCfg, persist) {
    this.config = normalizeRobotConfig(newCfg);
    this._registerTrackedPins();
    if (persist) saveRobotConfig(this.config);
  };

  PinBridge.prototype._registerTrackedPins = function() {
    var c = this.config;
    [c.left, c.right].forEach(function(m) {
      this.pwmTracker.trackPin(m.en);
      this.pwmTracker.trackPin(m.pwm);
      this.pwmTracker.trackPin(m.in1);
      this.pwmTracker.trackPin(m.in2);
      this.pwmTracker.trackPin(m.dir);
    }, this);
    // Daftarkan pin PWM bawaan AFMotor / MotorDriver Shield (M1..M4)
    [11, 3, 6, 5].forEach(function(p) {
      this.pwmTracker.trackPin(p);
    }, this);
    if (this.servoTracker && c.pickPlace && c.pickPlace.servoPin >= 0) {
      this.servoTracker.trackPin(c.pickPlace.servoPin);
    }
  };

  PinBridge.prototype.reset = function() {
    this.pwmTracker.reset();
    if (this.shiftReg74HC595) this.shiftReg74HC595.reset();
    if (this.servoTracker) this.servoTracker.reset();
    this.lastMotorCmd = {
      left: { duty: 0, dir: 0, brake: false },
      right: { duty: 0, dir: 0, brake: false }
    };
  };

  PinBridge.prototype.writeIrObjectPin = function(detected) {
    var pp = this.config.pickPlace || { irPin: 19, irActiveLow: true };
    if (pp.irPin < 0) return;
    var level = pp.irActiveLow ? !detected : Boolean(detected);
    this.simEngine.setDigitalPin(pp.irPin, level);
  };

  PinBridge.prototype.getServoGripperAngle = function() {
    var pp = this.config.pickPlace || { servoPin: 9 };
    if (!this.servoTracker || pp.servoPin < 0) return 0;
    return this.servoTracker.getAngle(pp.servoPin);
  };

  /**
   * Tulis hasil pembacaan SensorArray ke kanal ADC / pin digital emulator.
   */
  PinBridge.prototype.writeSensorsToEmulator = function(sensorReading) {
    if (!sensorReading) return;
    var sCfg = this.config.sensors;
    var pins = sCfg.pins || [];

    for (var i = 0; i < pins.length; i++) {
      var pinSpec = pins[i];
      var adcVal = (sensorReading.adcValues && i < sensorReading.adcValues.length)
        ? sensorReading.adcValues[i]
        : 0;
      var digVal = (sensorReading.digitalValues && i < sensorReading.digitalValues.length)
        ? sensorReading.digitalValues[i]
        : 0;

      var adcCh = pinToAdcChannel(pinSpec);
      if (sCfg.mode === 'analog' && adcCh >= 0) {
        this.simEngine.setAnalogValue(adcCh, adcVal);
      } else {
        var pinNum = parsePinNumber(pinSpec);
        if (pinNum >= 0) {
          this.simEngine.setDigitalPin(pinNum, digVal === 1);
        }
      }
    }
  };

  PinBridge.prototype._decodeSide = function(m) {
    var driver = this.config.driver;

    if (driver === 'L298N' || driver === 'TB6612') {
      if (driver === 'TB6612' && this.config.stby >= 0 && !this.simEngine.isPinHigh(this.config.stby)) {
        return { duty: 0, dir: 0, brake: false };
      }
      var pwmPin = driver === 'L298N' ? m.en : m.pwm;
      var duty = this.pwmTracker.getDuty(pwmPin);
      var in1 = this.simEngine.isPinHigh(m.in1);
      var in2 = this.simEngine.isPinHigh(m.in2);

      if (in1 && !in2) return { duty: duty, dir: 1, brake: false };
      if (!in1 && in2) return { duty: duty, dir: -1, brake: false };
      if (in1 && in2) return { duty: 0, dir: 0, brake: true };
      return { duty: 0, dir: 0, brake: false };
    }

    if (driver === 'DRV8833') {
      var d1 = this.pwmTracker.getDuty(m.in1);
      var d2 = this.pwmTracker.getDuty(m.in2);
      if (d1 > 0.02 && d2 > 0.02 && Math.abs(d1 - d2) < 0.02) {
        return { duty: 0, dir: 0, brake: true };
      }
      var diff = d1 - d2;
      if (Math.abs(diff) <= 0.005) {
        return { duty: 0, dir: 0, brake: false };
      }
      return {
        duty: Math.min(1, Math.abs(diff)),
        dir: diff > 0 ? 1 : -1,
        brake: false
      };
    }

    if (driver === 'PWM_DIR') {
      var pDuty = this.pwmTracker.getDuty(m.pwm);
      if (pDuty <= 0.005) return { duty: 0, dir: 0, brake: false };
      var isFwd = this.simEngine.isPinHigh(m.dir);
      return { duty: pDuty, dir: isFwd ? 1 : -1, brake: false };
    }

    if (driver === 'AFMOTOR_SHIELD') {
      // MOTORENABLE (pin 7) aktif LOW; jika HIGH maka seluruh output disabled
      if (this.simEngine.isPinHigh(7)) {
        return { duty: 0, dir: 0, brake: false };
      }
      var chNum = (m.channel >= 1 && m.channel <= 4) ? m.channel : 1;
      var chInfo = AFMOTOR_CHANNELS[chNum];
      var sByte = this.shiftReg74HC595.latchedByte;
      var bitA = (sByte >> chInfo.bitA) & 1;
      var bitB = (sByte >> chInfo.bitB) & 1;
      var sDuty = this.pwmTracker.getDuty(chInfo.pwmPin);
      if (bitA && !bitB) return { duty: sDuty, dir: 1, brake: false };
      if (!bitA && bitB) return { duty: sDuty, dir: -1, brake: false };
      if (bitA && bitB) return { duty: 0, dir: 0, brake: true };
      return { duty: 0, dir: 0, brake: false };
    }

    return { duty: 0, dir: 0, brake: false };
  };

  /**
   * Panggil di akhir setiap potongan 1 ms untuk membaca perintah motor dari pin AVR.
   */
  PinBridge.prototype.readMotorCommands = function(endCycle) {
    this.pwmTracker.finalizeChunk1ms(endCycle);
    this.lastMotorCmd = {
      left: this._decodeSide(this.config.left),
      right: this._decodeSide(this.config.right)
    };
    return this.lastMotorCmd;
  };

  PinBridge.prototype.getLedState = function() {
    return this.simEngine.isPinHigh(this.config.ledPin);
  };

  return {
    PWM_WINDOW_MS: PWM_WINDOW_MS,
    parsePinNumber: parsePinNumber,
    pinToAdcChannel: pinToAdcChannel,
    getDefaultRobotConfig: getDefaultRobotConfig,
    normalizeRobotConfig: normalizeRobotConfig,
    loadRobotConfig: loadRobotConfig,
    saveRobotConfig: saveRobotConfig,
    parseRobotMetaFromIno: parseRobotMetaFromIno,
    PwmTracker: PwmTracker,
    PinBridge: PinBridge
  };
});
