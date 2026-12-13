/**
 * ArduiBlok — AVR ATmega328P Emulation Engine (public/simulator/sim_engine.js)
 * Wraps avr8js@0.21.1 for Arduino Uno & Nano (ATmega328P @ 16 MHz).
 * Executes fixed 1 ms simulation chunks (16,000 CPU cycles) without silently skipping cycles.
 */

(function(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('avr8js'));
  } else {
    root.ArduiBlokSimEngine = factory(root.AVR8JS);
  }
})(typeof window !== 'undefined' ? window : globalThis, function(avr8js) {
  'use strict';

  var F_CPU = 16000000;
  var CYCLES_PER_MS = 16000;
  var FLASH_BYTES = 32768; // 32 KB (ATmega328P)
  var FLASH_WORDS = FLASH_BYTES / 2;
  var ALLOWED_SPEEDS = [0.25, 0.5, 1, 2, 4];

  // Pemetaan pin Arduino Uno/Nano (0..19) ke Port (B/C/D) dan bit (0..7)
  var ARDUINO_PIN_MAP = {
    0:  { port: 'D', bit: 0 },
    1:  { port: 'D', bit: 1 },
    2:  { port: 'D', bit: 2 },
    3:  { port: 'D', bit: 3 },
    4:  { port: 'D', bit: 4 },
    5:  { port: 'D', bit: 5 },
    6:  { port: 'D', bit: 6 },
    7:  { port: 'D', bit: 7 },
    8:  { port: 'B', bit: 0 },
    9:  { port: 'B', bit: 1 },
    10: { port: 'B', bit: 2 },
    11: { port: 'B', bit: 3 },
    12: { port: 'B', bit: 4 },
    13: { port: 'B', bit: 5 },
    14: { port: 'C', bit: 0 }, // A0
    15: { port: 'C', bit: 1 }, // A1
    16: { port: 'C', bit: 2 }, // A2
    17: { port: 'C', bit: 3 }, // A3
    18: { port: 'C', bit: 4 }, // A4
    19: { port: 'C', bit: 5 }  // A5
  };

  /**
   * Decode string Base64 menjadi string teks ASCII/UTF-8 (adapter untuk respons /compile).
   */
  function decodeBase64ToText(base64Str) {
    if (typeof base64Str !== 'string') {
      throw new Error('Data Base64 tidak valid.');
    }
    if (typeof atob === 'function') {
      return atob(base64Str);
    }
    return Buffer.from(base64Str, 'base64').toString('utf8');
  }

  /**
   * Mengurai string Intel HEX ke Uint8Array memori program ATmega328P (32 KB).
   * Mendukung record type 00 (Data), 01 (EOF), 02 (Extended Segment), 04 (Extended Linear).
   */
  function parseIntelHex(hexText, targetSize) {
    if (typeof hexText !== 'string' || !hexText.trim()) {
      throw new Error('Konten Intel HEX kosong atau tidak valid.');
    }

    var flashSize = targetSize || FLASH_BYTES;
    var flash = new Uint8Array(flashSize);
    var lines = hexText.split(/\r?\n/);
    var segmentOffset = 0;
    var upperLinearOffset = 0;
    var maxAddress = 0;
    var hasEof = false;

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      if (line.charAt(0) !== ':') {
        throw new Error('Format Intel HEX salah pada baris ' + (i + 1) + ': harus diawali ":".');
      }
      if (line.length < 11 || (line.length - 1) % 2 !== 0) {
        throw new Error('Panjang record Intel HEX tidak valid pada baris ' + (i + 1) + '.');
      }

      var byteCount = parseInt(line.substr(1, 2), 16);
      var addr = parseInt(line.substr(3, 4), 16);
      var recordType = parseInt(line.substr(7, 2), 16);

      if (isNaN(byteCount) || isNaN(addr) || isNaN(recordType)) {
        throw new Error('Karakter heksadesimal tidak valid pada baris ' + (i + 1) + '.');
      }
      if (line.length !== 11 + byteCount * 2) {
        throw new Error('Jumlah byte data tidak sesuai pada baris ' + (i + 1) + '.');
      }

      var sum = byteCount + ((addr >> 8) & 0xff) + (addr & 0xff) + recordType;
      var dataBytes = new Uint8Array(byteCount);
      for (var b = 0; b < byteCount; b++) {
        var val = parseInt(line.substr(9 + b * 2, 2), 16);
        if (isNaN(val)) {
          throw new Error('Byte data tidak valid pada baris ' + (i + 1) + '.');
        }
        dataBytes[b] = val;
        sum += val;
      }

      var checksum = parseInt(line.substr(9 + byteCount * 2, 2), 16);
      if (isNaN(checksum) || ((sum + checksum) & 0xff) !== 0) {
        throw new Error('Checksum Intel HEX gagal pada baris ' + (i + 1) + '.');
      }

      if (recordType === 0x00) {
        var baseAddr = upperLinearOffset + segmentOffset + addr;
        for (var j = 0; j < byteCount; j++) {
          var targetAddr = baseAddr + j;
          if (targetAddr < flashSize) {
            flash[targetAddr] = dataBytes[j];
            if (targetAddr + 1 > maxAddress) {
              maxAddress = targetAddr + 1;
            }
          }
        }
      } else if (recordType === 0x01) {
        hasEof = true;
        break;
      } else if (recordType === 0x02) {
        if (byteCount === 2) {
          segmentOffset = ((dataBytes[0] << 8) | dataBytes[1]) << 4;
        }
      } else if (recordType === 0x04) {
        if (byteCount === 2) {
          upperLinearOffset = ((dataBytes[0] << 8) | dataBytes[1]) << 16;
        }
      }
    }

    if (!hasEof && maxAddress === 0) {
      throw new Error('Berkas Intel HEX tidak berisi data program yang valid.');
    }

    return {
      flash: flash,
      programSize: maxAddress
    };
  }

  /**
   * Kelas Simulator ATmega328P berbasis avr8js.
   */
  function SimEngine(options) {
    if (!avr8js) {
      throw new Error('Pustaka avr8js belum dimuat.');
    }
    this.options = options || {};
    this.progMem = new Uint16Array(FLASH_WORDS);
    this.lastFlashBytes = null;
    this.programSize = 0;

    this.cpu = null;
    this.ports = null;
    this.timers = null;
    this.adc = null;
    this.usart = null;

    this.running = false;
    this._loopSuspended = false;
    this.speedFactor = 1;
    this.actualSpeedFactor = 0;

    this.rxQueue = [];
    this.serialTxBuffer = '';
    this.serialFlushScheduled = false;

    this.pinListeners = [];
    this.serialListeners = [];
    this.chunkListeners = [];
    this.statusListeners = [];

    this._rafId = null;
    this._timerId = null;
    this._lastFrameTime = 0;
    this._simDebtMs = 0;
    this._perfWindowRealMs = 0;
    this._perfWindowSimMs = 0;

    this._initHardware();
  }

  SimEngine.prototype._initHardware = function() {
    var self = this;
    this.progMem.fill(0);
    if (this.lastFlashBytes) {
      var progBytes = new Uint8Array(this.progMem.buffer);
      progBytes.set(this.lastFlashBytes.subarray(0, FLASH_BYTES));
    }

    this.cpu = new avr8js.CPU(this.progMem);
    this.ports = {
      B: new avr8js.AVRIOPort(this.cpu, avr8js.portBConfig),
      C: new avr8js.AVRIOPort(this.cpu, avr8js.portCConfig),
      D: new avr8js.AVRIOPort(this.cpu, avr8js.portDConfig)
    };
    this.timers = {
      timer0: new avr8js.AVRTimer(this.cpu, avr8js.timer0Config),
      timer1: new avr8js.AVRTimer(this.cpu, avr8js.timer1Config),
      timer2: new avr8js.AVRTimer(this.cpu, avr8js.timer2Config)
    };
    this.adc = new avr8js.AVRADC(this.cpu, avr8js.adcConfig);
    this.usart = new avr8js.AVRUSART(this.cpu, avr8js.usart0Config, F_CPU);

    this.rxQueue = [];
    this.serialTxBuffer = '';

    // Dengarkan perubahan port GPIO untuk LED & pin bridge
    ['B', 'C', 'D'].forEach(function(portName) {
      self.ports[portName].addListener(function(value, oldValue) {
        if (self.pinListeners.length === 0) return;
        for (var i = 0; i < self.pinListeners.length; i++) {
          self.pinListeners[i](portName, value, oldValue, self.cpu.cycles);
        }
      });
    });

    // Alirkan keluaran USART TX
    this.usart.onByteTransmit = function(byte) {
      var ch = String.fromCharCode(byte);
      self.serialTxBuffer += ch;
      if (self.serialListeners.length > 0) {
        for (var i = 0; i < self.serialListeners.length; i++) {
          self.serialListeners[i](ch);
        }
      }
      if (typeof root !== 'undefined' && self.options.bridgeGlobalSerial !== false) {
        if (root.ArduiBlokSerial && typeof root.ArduiBlokSerial.appendTerminal === 'function') {
          root.ArduiBlokSerial.appendTerminal(ch);
        }
        if (root.ArduiBlokPlotter && typeof root.ArduiBlokPlotter.processChunk === 'function') {
          root.ArduiBlokPlotter.processChunk(ch);
        }
      }
    };

    this.usart.onRxComplete = function() {
      self._drainRxQueue();
    };
  };

  SimEngine.prototype._drainRxQueue = function() {
    while (this.rxQueue.length > 0 && this.usart && !this.usart.rxBusy) {
      var nextByte = this.rxQueue[0];
      var accepted = this.usart.writeByte(nextByte);
      if (accepted === false) {
        break;
      }
      this.rxQueue.shift();
    }
  };

  /**
   * Muat program Intel HEX (teks) ke memori flash ATmega328P dan reset CPU.
   */
  SimEngine.prototype.loadHex = function(hexText) {
    this.pause();
    var parsed = parseIntelHex(hexText, FLASH_BYTES);
    this.lastFlashBytes = parsed.flash;
    this.programSize = parsed.programSize;
    this._initHardware();
    this._notifyStatus('loaded');
    return {
      programSize: this.programSize
    };
  };

  /**
   * Muat program dari respons Base64 endpoint /compile.
   */
  SimEngine.prototype.loadBase64Hex = function(base64Str) {
    var hexText = decodeBase64ToText(base64Str);
    return this.loadHex(hexText);
  };

  /**
   * Jalankan tepat 1 potongan simulasi sebesar 1 ms (16.000 siklus CPU).
   * Tidak pernah melewatkan siklus.
   */
  SimEngine.prototype.step1ms = function() {
    this._drainRxQueue();
    var targetCycles = this.cpu.cycles + CYCLES_PER_MS;
    while (this.cpu.cycles < targetCycles) {
      avr8js.avrInstruction(this.cpu);
      this.cpu.tick();
    }
    this._drainRxQueue();
    if (this.chunkListeners.length > 0) {
      var simMs = this.getSimTimeMs();
      for (var i = 0; i < this.chunkListeners.length; i++) {
        this.chunkListeners[i](simMs, this.cpu.cycles);
      }
    }
  };

  /**
   * Jalankan sejumlah N ms simulasi secara sinkron (untuk step manual atau pengujian).
   */
  SimEngine.prototype.step = function(ms) {
    var count = Math.max(1, Math.floor(ms || 1));
    for (var i = 0; i < count; i++) {
      this.step1ms();
    }
    this._notifyStatus(this.running ? 'running' : 'paused');
    return this.getStats();
  };

  SimEngine.prototype.start = function() {
    if (this.running) return;
    if (!this.lastFlashBytes) {
      throw new Error('Belum ada program HEX yang dimuat ke simulator.');
    }
    this.running = true;
    this._lastFrameTime = (typeof performance !== 'undefined' && performance.now)
      ? performance.now()
      : Date.now();
    this._simDebtMs = 0;
    this._perfWindowRealMs = 0;
    this._perfWindowSimMs = 0;
    this.actualSpeedFactor = this.speedFactor;
    this._notifyStatus('running');
    this._scheduleLoop();
  };

  SimEngine.prototype.pause = function() {
    if (!this.running) return;
    this.running = false;
    this._loopSuspended = false;
    if (this._rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    if (this._timerId !== null) {
      clearTimeout(this._timerId);
      this._timerId = null;
    }
    this._notifyStatus('paused');
  };

  /**
   * Hentikan sementara loop emulasi tanpa mengubah status running/paused.
   * Dipakai saat panel ditutup dengan animasi agar main thread tidak dipakai
   * emulasi AVR dan animasi tetap mulus di Android.
   */
  SimEngine.prototype.suspendLoop = function() {
    if (this._loopSuspended) return;
    this._loopSuspended = true;
    if (this._rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    if (this._timerId !== null) {
      clearTimeout(this._timerId);
      this._timerId = null;
    }
  };

  SimEngine.prototype.resumeLoop = function() {
    if (!this._loopSuspended) return;
    this._loopSuspended = false;
    if (!this.running) return;
    // Jangan mengejar waktu yang hilang selama animasi panel.
    this._lastFrameTime = (typeof performance !== 'undefined' && performance.now)
      ? performance.now()
      : Date.now();
    this._simDebtMs = 0;
    this._scheduleLoop();
  };

  SimEngine.prototype.reset = function() {
    this.pause();
    this._simTimeOffsetMs = 0;
    this._simDebtMs = 0;
    this._perfWindowRealMs = 0;
    this._perfWindowSimMs = 0;
    this.actualSpeedFactor = 0;
    this._initHardware();
    this._notifyStatus('reset');
  };

  SimEngine.prototype.resetKeepClock = function() {
    this.pause();
    this._simTimeOffsetMs = this.getSimTimeMs();
    this._simDebtMs = 0;
    this._perfWindowRealMs = 0;
    this._perfWindowSimMs = 0;
    this.actualSpeedFactor = 0;
    this._initHardware();
    this._notifyStatus('pause');
  };

  SimEngine.prototype.setSpeed = function(factor) {
    var num = Number(factor);
    if (ALLOWED_SPEEDS.indexOf(num) === -1) {
      throw new Error('Kecepatan tidak didukung. Pilihan: ' + ALLOWED_SPEEDS.join(', '));
    }
    this.speedFactor = num;
    this._simDebtMs = 0;
    this._perfWindowRealMs = 0;
    this._perfWindowSimMs = 0;
    this._notifyStatus(this.running ? 'running' : 'paused');
  };

  SimEngine.prototype._scheduleLoop = function() {
    var self = this;
    if (!this.running || this._loopSuspended) return;

    var tickFrame = function() {
      if (!self.running || self._loopSuspended) return;
      var now = (typeof performance !== 'undefined' && performance.now)
        ? performance.now()
        : Date.now();
      var realDeltaMs = Math.max(0, now - self._lastFrameTime);
      self._lastFrameTime = now;

      // Batasi lonjakan frame (mis. saat tab browser sempat diminimize) agar tidak membekukan UI,
      // tanpa pernah melewatkan siklus instruksi CPU yang dieksekusi.
      var cappedRealMs = Math.min(realDeltaMs, 50);
      self._simDebtMs += cappedRealMs * self.speedFactor;

      var chunksWanted = Math.floor(self._simDebtMs);
      var chunksExecuted = 0;
      // Beri budget waktu lebih besar saat target kecepatan > 1x agar 2x/4x tidak terpotong di ~1x
      var frameBudgetMs = self.speedFactor > 1 ? Math.min(45, 14 * self.speedFactor) : 14;
      var execStart = (typeof performance !== 'undefined' && performance.now)
        ? performance.now()
        : Date.now();

      while (chunksExecuted < chunksWanted && self.running) {
        self.step1ms();
        chunksExecuted++;
        var elapsed = ((typeof performance !== 'undefined' && performance.now)
          ? performance.now()
          : Date.now()) - execStart;
        if (elapsed >= frameBudgetMs) {
          break;
        }
      }

      self._simDebtMs -= chunksExecuted;
      // Jika tidak sanggup mengejar target kecepatan, batasi akumulasi hutang agar tidak menumpuk terus
      if (chunksExecuted < chunksWanted && self._simDebtMs > 10) {
        self._simDebtMs = 0;
      }

      self._perfWindowRealMs += cappedRealMs;
      self._perfWindowSimMs += chunksExecuted;

      if (self._perfWindowRealMs >= 250) {
        self.actualSpeedFactor = Math.round((self._perfWindowSimMs / self._perfWindowRealMs) * 100) / 100;
        self._perfWindowRealMs = 0;
        self._perfWindowSimMs = 0;
        self._notifyStatus('running');
      }

      self._scheduleLoop();
    };

    if (typeof requestAnimationFrame === 'function') {
      this._rafId = requestAnimationFrame(tickFrame);
    } else {
      this._timerId = setTimeout(tickFrame, 16);
    }
  };

  /**
   * Kirim teks atau array byte ke USART RX emulator.
   */
  SimEngine.prototype.sendSerial = function(input) {
    if (typeof input === 'string') {
      for (var i = 0; i < input.length; i++) {
        this.rxQueue.push(input.charCodeAt(i) & 0xff);
      }
    } else if (input && typeof input.length === 'number') {
      for (var j = 0; j < input.length; j++) {
        this.rxQueue.push(input[j] & 0xff);
      }
    }
    this._drainRxQueue();
  };

  /**
   * Baca status pin Arduino (0..19, dengan D13 = LED bawaan).
   * Mengembalikan PinState (0 = Low, 1 = High, 2 = Input, 3 = InputPullUp).
   */
  SimEngine.prototype.getPinState = function(arduinoPin) {
    var mapping = ARDUINO_PIN_MAP[arduinoPin];
    if (!mapping || !this.ports[mapping.port]) return 0;
    return this.ports[mapping.port].pinState(mapping.bit);
  };

  /**
   * Cek apakah pin Arduino bernilai HIGH (output HIGH atau input pull-up).
   */
  SimEngine.prototype.isPinHigh = function(arduinoPin) {
    var state = this.getPinState(arduinoPin);
    return state === avr8js.PinState.High;
  };

  /**
   * Atur nilai masukan digital pada pin Arduino (0..19).
   */
  SimEngine.prototype.setDigitalPin = function(arduinoPin, isHigh) {
    var mapping = ARDUINO_PIN_MAP[arduinoPin];
    if (!mapping || !this.ports[mapping.port]) return;
    this.ports[mapping.port].setPin(mapping.bit, Boolean(isHigh));
  };

  /**
   * Atur tegangan masukan ADC (0..5V) pada kanal A0..A7 (0..7).
   */
  SimEngine.prototype.setAnalogVoltage = function(channel, volts) {
    if (!this.adc || channel < 0 || channel > 7) return;
    var clamped = Math.max(0, Math.min(5, Number(volts) || 0));
    this.adc.channelValues[channel] = clamped;
  };

  /**
   * Atur nilai ADC mentah (0..1023) pada kanal A0..A7 (0..7).
   */
  SimEngine.prototype.setAnalogValue = function(channel, adcValue) {
    var clamped = Math.max(0, Math.min(1023, Number(adcValue) || 0));
    this.setAnalogVoltage(channel, (clamped / 1023) * 5);
  };

  SimEngine.prototype.getSimTimeMs = function() {
    return (this._simTimeOffsetMs || 0) + (this.cpu ? (this.cpu.cycles / CYCLES_PER_MS) : 0);
  };

  SimEngine.prototype.getStats = function() {
    return {
      running: this.running,
      cycles: this.cpu ? this.cpu.cycles : 0,
      simTimeMs: this.getSimTimeMs(),
      speedFactor: this.speedFactor,
      actualSpeedFactor: this.actualSpeedFactor,
      programSize: this.programSize,
      led13: this.isPinHigh(13)
    };
  };

  SimEngine.prototype.onPinChange = function(cb) {
    if (typeof cb === 'function') this.pinListeners.push(cb);
  };

  SimEngine.prototype.onSerialData = function(cb) {
    if (typeof cb === 'function') this.serialListeners.push(cb);
  };

  SimEngine.prototype.onChunk = function(cb) {
    if (typeof cb === 'function') this.chunkListeners.push(cb);
  };

  SimEngine.prototype.onStatus = function(cb) {
    if (typeof cb === 'function') this.statusListeners.push(cb);
  };

  SimEngine.prototype._notifyStatus = function(event) {
    if (this.statusListeners.length === 0) return;
    var stats = this.getStats();
    for (var i = 0; i < this.statusListeners.length; i++) {
      this.statusListeners[i](event, stats);
    }
  };

  return {
    F_CPU: F_CPU,
    CYCLES_PER_MS: CYCLES_PER_MS,
    ALLOWED_SPEEDS: ALLOWED_SPEEDS,
    ARDUINO_PIN_MAP: ARDUINO_PIN_MAP,
    decodeBase64ToText: decodeBase64ToText,
    parseIntelHex: parseIntelHex,
    SimEngine: SimEngine
  };
});
