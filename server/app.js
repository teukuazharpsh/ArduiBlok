require('dotenv').config();
const dns = require('dns');

// Prioritaskan IPv4 daripada IPv6 di seluruh proses (mengatasi ENETUNREACH di lingkungan cloud/Railway)
if (dns && dns.setDefaultResultOrder) {
  dns.setDefaultResultOrder('ipv4first');
}

const express = require('express');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');
const { execFile, execSync } = require('child_process');
const https = require('https');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { router: authRouter, requireAuth } = require('./auth');
const { router: adminRouter } = require('./admin');
const { router: projectsRouter } = require('./projects');
const { router: arenaRouter } = require('./arena');
const { createUserAttendanceRouter } = require('./attendance');
const gdriveBackup = require('./gdrive_backup');

const app = express();
const PORT = process.env.PORT || 3000;

// ── Middleware ──────────────────────────────────────────────
app.use(cors());                        // Izinkan request dari origin manapun (WebView Android)
app.use(express.json({ limit: '50mb' })); // Parse JSON body, max 50MB (mendukung upload file .ZIP library)

// ── Auth, Admin & Cloud Projects API Routers ─────────────────
app.use('/api/auth', authRouter);
app.use('/api/admin', adminRouter);
app.use('/api/projects', projectsRouter);
app.use('/api/arena', arenaRouter);
app.use('/api/attendance', createUserAttendanceRouter(requireAuth));

app.use(express.static(path.join(__dirname, '..', 'public'), {
  etag: false,
  maxAge: 0,
  setHeaders: function(res) {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
})); // Serve frontend statis tanpa cache basi

// Path ke folder temp dan libraries (relative ke project root)
const TEMP_DIR = path.join(__dirname, '..', 'temp');
const LIBRARIES_DIR = path.join(__dirname, '..', 'libraries');

// Pastikan folder temp ada
if (!fs.existsSync(TEMP_DIR)) {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
}

// ── Popular Library Registry (Fast Index) ────────────────────
const POPULAR_LIBRARIES = [
  {
    name: 'LiquidCrystal I2C',
    author: 'Frank de Brabander',
    version: '1.1.2',
    sentence: 'Driver untuk LCD 16x2 / 20x4 berbasis modul PCF8574 I2C (Pin A4 SDA, Pin A5 SCL).',
    category: 'Display',
    header: 'LiquidCrystal_I2C.h',
    exampleInclude: '#include <Wire.h>\n#include <LiquidCrystal_I2C.h>\nLiquidCrystal_I2C lcd(0x27, 16, 2);'
  },
  {
    name: 'Adafruit NeoPixel',
    author: 'Adafruit',
    version: '1.12.0',
    sentence: 'Library pengontrol strip/ring LED RGB & RGBW beralamat berbasis chip WS2812, WS2811, dan SK6812.',
    category: 'Display',
    header: 'Adafruit_NeoPixel.h',
    exampleInclude: '#include <Adafruit_NeoPixel.h>\n#define PIN_LED 6\n#define NUM_LEDS 8\nAdafruit_NeoPixel strip(NUM_LEDS, PIN_LED, NEO_GRB + NEO_KHZ800);'
  },
  {
    name: 'DHT sensor library',
    author: 'Adafruit',
    version: '1.4.6',
    sentence: 'Membaca data suhu dan kelembaban udara dari sensor DHT11, DHT22, dan AM2302.',
    category: 'Sensors',
    header: 'DHT.h',
    exampleInclude: '#include <DHT.h>\n#define DHTPIN 2\n#define DHTTYPE DHT11\nDHT dht(DHTPIN, DHTTYPE);'
  },
  {
    name: 'Servo',
    author: 'Michael Margolis, Arduino',
    version: '1.2.1',
    sentence: 'Library standar untuk mengendalikan sudut servo motor (0 - 180 derajat).',
    category: 'Device Control',
    header: 'Servo.h',
    exampleInclude: '#include <Servo.h>\nServo myServo;'
  },
  {
    name: 'MFRC522',
    author: 'GithubCommunity',
    version: '1.4.10',
    sentence: 'Membaca dan menulis kartu/tag RFID 13.56MHz berbasis modul RC522 SPI.',
    category: 'Communication',
    header: 'MFRC522.h',
    exampleInclude: '#include <SPI.h>\n#include <MFRC522.h>\n#define RST_PIN 9\n#define SS_PIN 10\nMFRC522 rfid(SS_PIN, RST_PIN);'
  },
  {
    name: 'Adafruit SSD1306',
    author: 'Adafruit',
    version: '2.5.9',
    sentence: 'Driver layar OLED grafis monokrom 128x64 / 128x32 I2C dan SPI.',
    category: 'Display',
    header: 'Adafruit_SSD1306.h',
    exampleInclude: '#include <Wire.h>\n#include <Adafruit_GFX.h>\n#include <Adafruit_SSD1306.h>\nAdafruit_SSD1306 display(128, 64, &Wire, -1);'
  },
  {
    name: 'Adafruit GFX Library',
    author: 'Adafruit',
    version: '1.11.9',
    sentence: 'Library grafis inti untuk menggambar garis, lingkaran, teks, dan bitmap pada berbagai layar.',
    category: 'Display',
    header: 'Adafruit_GFX.h',
    exampleInclude: '#include <Adafruit_GFX.h>'
  },
  {
    name: 'RTClib',
    author: 'Adafruit',
    version: '2.1.3',
    sentence: 'Membaca waktu presisi (Jam, Menit, Detik, Tanggal) dari modul Real Time Clock DS1307, DS3231, PCF8523.',
    category: 'Timing',
    header: 'RTClib.h',
    exampleInclude: '#include <Wire.h>\n#include "RTClib.h"\nRTC_DS3231 rtc;'
  },
  {
    name: 'ArduinoJson',
    author: 'Benoit Blanchon',
    version: '7.0.4',
    sentence: 'Parser dan serializer JSON tercepat dan efisien memori untuk mikrokontroler.',
    category: 'Data Processing',
    header: 'ArduinoJson.h',
    exampleInclude: '#include <ArduinoJson.h>'
  },
  {
    name: 'Keypad',
    author: 'Mark Stanley, Alexander Brevig',
    version: '3.1.1',
    sentence: 'Membaca input matriks keypad tombol (3x4, 4x4) pada Arduino.',
    category: 'Input',
    header: 'Keypad.h',
    exampleInclude: '#include <Keypad.h>'
  },
  {
    name: 'MPU6050_tockn',
    author: 'Tockn',
    version: '1.5.2',
    sentence: 'Membaca sudut kemiringan Roll, Pitch, Yaw dan percepatan Gyroscope 6-Axis MPU6050.',
    category: 'Sensors',
    header: 'MPU6050_tockn.h',
    exampleInclude: '#include <Wire.h>\n#include <MPU6050_tockn.h>\nMPU6050 mpu6050(Wire);'
  },
  {
    name: 'DFRobotDFPlayerMini',
    author: 'DFRobot',
    version: '1.0.6',
    sentence: 'Memutar file audio MP3 dari kartu MicroSD menggunakan modul DFPlayer Mini.',
    category: 'Audio',
    header: 'DFRobotDFPlayerMini.h',
    exampleInclude: '#include <SoftwareSerial.h>\n#include <DFRobotDFPlayerMini.h>\nSoftwareSerial mySerial(10, 11);\nDFRobotDFPlayerMini myDFPlayer;'
  },
  {
    name: 'FastLED',
    author: 'Daniel Garcia',
    version: '3.6.0',
    sentence: 'Library animasi LED beralamat berkecepatan tinggi dengan berbagai efek warna matematis.',
    category: 'Display',
    header: 'FastLED.h',
    exampleInclude: '#include <FastLED.h>'
  },
  {
    name: 'PubSubClient',
    author: 'Nick O\'Leary',
    version: '2.8.0',
    sentence: 'Client protokol MQTT untuk komunikasi IoT, dashboard, dan cloud broker.',
    category: 'Communication',
    header: 'PubSubClient.h',
    exampleInclude: '#include <PubSubClient.h>'
  },
  {
    name: 'OneWire',
    author: 'Paul Stoffregen',
    version: '2.3.8',
    sentence: 'Protokol komunikasi 1-Wire untuk sensor suhu digital waterproof Dallas DS18B20.',
    category: 'Sensors',
    header: 'OneWire.h',
    exampleInclude: '#include <OneWire.h>'
  },
  {
    name: 'DallasTemperature',
    author: 'Miles Burton',
    version: '3.9.0',
    sentence: 'Driver sensor suhu digital presisi Dallas DS18B20 berbasis protokol OneWire.',
    category: 'Sensors',
    header: 'DallasTemperature.h',
    exampleInclude: '#include <OneWire.h>\n#include <DallasTemperature.h>'
  }
];

// Helper: Ambil daftar folder library yang sudah terpasang
function isValidLibraryFolder(folderPath) {
  try {
    if (!fs.existsSync(folderPath)) return false;
    if (fs.existsSync(path.join(folderPath, 'library.properties'))) return true;
    if (fs.existsSync(path.join(folderPath, 'src'))) return true;
    const entries = fs.readdirSync(folderPath);
    return entries.some((name) => /\.(h|hpp|cpp|c)$/i.test(name));
  } catch (e) {
    return false;
  }
}

function getInstalledLibraries() {
  const installed = new Set(['Servo', 'Wire', 'SPI', 'SoftwareSerial', 'EEPROM', 'HID']);
  
  const possiblePaths = [
    LIBRARIES_DIR,
    path.join(process.env.USERPROFILE || '', 'Documents', 'Arduino', 'libraries'),
    path.join(process.env.USERPROFILE || '', 'OneDrive', 'Documents', 'Arduino', 'libraries'),
    path.join(process.env.HOME || '', 'Arduino', 'libraries'),
    path.join(process.env.HOME || '', 'sketchbook', 'libraries'),
    '/root/Arduino/libraries'
  ];

  possiblePaths.forEach(dirPath => {
    if (dirPath && fs.existsSync(dirPath)) {
      try {
        const dirs = fs.readdirSync(dirPath, { withFileTypes: true });
        dirs.forEach(d => {
          if (d.isDirectory() && !d.name.startsWith('.') && isValidLibraryFolder(path.join(dirPath, d.name))) {
            installed.add(d.name);
            installed.add(d.name.replace(/_/g, ' '));
            installed.add(d.name.replace(/-/g, ' '));
          }
        });
      } catch (e) {}
    }
  });

  return Array.from(installed);
}

// Pastikan konfigurasi arduino-cli mengizinkan instalasi library .zip / git-url
try {
  execSync('arduino-cli config set library.enable_unsafe_install true', { stdio: 'ignore' });
} catch (cfgErr) {
  console.warn('[config] Note enable_unsafe_install:', cfgErr.message);
}

// Sinkronisasi index katalog library resmi Arduino di background saat startup
execFile('arduino-cli', ['lib', 'update-index'], { timeout: 60000 }, (err) => {
  if (err) {
    console.warn('[library] Info: sinkronisasi index library akan menggunakan cache lokal:', err.message);
  } else {
    console.log('[library] Sinkronisasi katalog resmi Arduino (library_index) berhasil.');
  }
});

// ── Startup Check: Cek daftar core platform terpasang ──────────
try {
  const coresOut = execSync('arduino-cli core list', { timeout: 15000 }).toString();
  console.log('[startup] Installed Arduino cores:\n' + coresOut.trim());
} catch (e) {
  console.warn('[startup] Note checking cores:', e.message);
}

// ── GET /health ────────────────────────────────────────────
app.get('/health', (req, res) => {
  let cores = [];
  try {
    const listOut = execSync('arduino-cli core list', { timeout: 10000 }).toString();
    cores = listOut.trim().split('\n').filter(Boolean);
  } catch (e) {
    cores = [e.message];
  }
  res.json({
    status: 'ok',
    message: 'ArduiBlok server is running',
    installedCores: cores,
    arch: process.arch,
    platform: process.platform,
    env: process.env.NODE_ENV || 'development'
  });
});

// ── GET /api/libraries/search ──────────────────────────────
app.get('/api/libraries/search', (req, res) => {
  const rawQuery = (req.query.q || '').trim();
  const category = (req.query.category || req.query.cat || '').trim();
  const query = rawQuery.toLowerCase();
  const installedList = getInstalledLibraries();

  // 1. Ambil kecocokan awal dari katalog cepat bawaan
  let localResults = POPULAR_LIBRARIES.filter(lib => {
    const matchCat = !category || category.toLowerCase() === 'all' || (lib.category || '').toLowerCase() === category.toLowerCase();
    if (!matchCat) return false;
    if (!query) return true;
    return lib.name.toLowerCase().includes(query) ||
           lib.author.toLowerCase().includes(query) ||
           lib.sentence.toLowerCase().includes(query) ||
           lib.category.toLowerCase().includes(query) ||
           lib.header.toLowerCase().includes(query);
  });

  // Tentukan kata kunci pencarian ke arduino-cli
  const searchTerm = rawQuery || (category && category.toLowerCase() !== 'all' ? category : '');

  // Jika tidak ada query dan tidak ada filter kategori khusus, kirim katalog rekomendasi cepat
  if (!searchTerm || (searchTerm.length < 2 && (!category || category.toLowerCase() === 'all'))) {
    const formatted = localResults.map(lib => ({
      ...lib,
      installed: installedList.some(inst =>
        inst.toLowerCase() === lib.name.toLowerCase() ||
        inst.toLowerCase().replace(/_/g, ' ') === lib.name.toLowerCase()
      )
    }));
    return res.json({
      success: true,
      count: formatted.length,
      libraries: formatted
    });
  }

  // 2. Lakukan live search via arduino-cli lib search ke seluruh katalog resmi Arduino (~6000+ library)
  execFile(
    'arduino-cli',
    ['lib', 'search', searchTerm, '--format', 'json'],
    { timeout: 15000, maxBuffer: 25 * 1024 * 1024 },
    (error, stdout, stderr) => {
      let combined = [...localResults];
      const seenNames = new Set(localResults.map(l => l.name.toLowerCase()));

      if (!error && stdout) {
        try {
          const cliData = JSON.parse(stdout);
          if (cliData && Array.isArray(cliData.libraries)) {
            cliData.libraries.forEach(item => {
              const name = item.name || '';
              if (!name || seenNames.has(name.toLowerCase())) return;

              const rel = item.latest || (item.releases ? Object.values(item.releases)[0] : null) || {};
              const libCat = rel.category || 'General';

              // Filter kategori jika ditentukan
              if (category && category.toLowerCase() !== 'all' && libCat.toLowerCase() !== category.toLowerCase()) {
                return;
              }

              seenNames.add(name.toLowerCase());

              const header = (rel.provides_includes && rel.provides_includes.length > 0)
                ? rel.provides_includes[0]
                : (name.replace(/\s+/g, '') + '.h');

              combined.push({
                name: name,
                author: rel.author || rel.maintainer || 'Arduino Contributor',
                version: rel.version || '1.0.0',
                sentence: rel.sentence || rel.paragraph || `Library ${name} untuk Arduino.`,
                category: libCat,
                header: header,
                exampleInclude: `#include <${header}>`
              });
            });
          }
        } catch (parseErr) {
          console.warn('[library] Parse error from CLI search:', parseErr.message);
        }
      }

      // Tandai status installed dan batasi maksimal 200 hasil per query agar browser tetap sangat cepat
      const limitedResults = combined.slice(0, 200).map(lib => ({
        ...lib,
        installed: installedList.some(inst =>
          inst.toLowerCase() === lib.name.toLowerCase() ||
          inst.toLowerCase().replace(/_/g, ' ') === lib.name.toLowerCase()
        )
      }));

      res.json({
        success: true,
        count: limitedResults.length,
        libraries: limitedResults
      });
    }
  );
});

// ── GET /api/libraries/installed ───────────────────────────
app.get('/api/libraries/installed', (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  const installed = getInstalledLibraries();
  res.json({
    success: true,
    installed: installed
  });
});

// ── POST /api/libraries/install ────────────────────────────
app.post('/api/libraries/install', (req, res) => {
  const { name } = req.body;
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ success: false, error: 'Nama library wajib diisi.' });
  }

  const libName = name.trim();
  console.log(`[library] Menginstall library: "${libName}"...`);

  // Pastikan direktori libraries lokal ada jika dibutuhkan
  if (!fs.existsSync(LIBRARIES_DIR)) {
    fs.mkdirSync(LIBRARIES_DIR, { recursive: true });
  }

  // Jalankan arduino-cli lib install tanpa flag invalid
  execFile(
    'arduino-cli',
    ['lib', 'install', libName],
    { timeout: 120000 },
    (error, stdout, stderr) => {
      const output = (stdout || '') + (stderr || '');
      if (error) {
        console.error(`[library] Error install "${libName}":`, output);
        return res.status(500).json({
          success: false,
          error: `Gagal menginstall library "${libName}": ` + (output || error.message),
          log: output
        });
      }

      console.log(`[library] Sukses install "${libName}":`, stdout);
      res.json({
        success: true,
        message: `Library "${libName}" berhasil dipasang!`,
        log: stdout
      });
    }
  );
});

// ── POST /api/libraries/upload-zip (Pemasangan Library dari .ZIP) ─
app.post('/api/libraries/upload-zip', async (req, res) => {
  const { filename, base64Data } = req.body;

  if (!base64Data || typeof base64Data !== 'string') {
    return res.status(400).json({ success: false, error: 'Data berkas .zip tidak ditemukan.' });
  }

  const rawFilename = (filename && typeof filename === 'string') ? filename : 'custom_library.zip';
  if (!rawFilename.toLowerCase().endsWith('.zip')) {
    return res.status(400).json({ success: false, error: 'Format berkas harus berupa file .zip!' });
  }

  const tempZipId = 'ziplib_' + uuidv4().replace(/-/g, '').substring(0, 10);
  const tempZipPath = path.join(TEMP_DIR, tempZipId + '.zip');

  try {
    const zipBuffer = Buffer.from(base64Data, 'base64');
    fs.writeFileSync(tempZipPath, zipBuffer);

    if (!fs.existsSync(LIBRARIES_DIR)) {
      fs.mkdirSync(LIBRARIES_DIR, { recursive: true });
    }

    console.log(`[library] Upload .zip diterima (${zipBuffer.length} bytes): ${rawFilename}`);

    // Pastikan unsafe_install aktif
    try {
      execSync('arduino-cli config set library.enable_unsafe_install true', { stdio: 'ignore' });
    } catch (e) {}

    // Jalankan instalasi menggunakan arduino-cli lib install --zip-path
    execFile(
      'arduino-cli',
      ['lib', 'install', '--zip-path', tempZipPath],
      { timeout: 120000 },
      (error, stdout, stderr) => {
        const output = (stdout || '') + (stderr || '');

        let detectedLibName = rawFilename
          .replace(/\.zip$/i, '')
          .replace(/[-_]master$/i, '')
          .replace(/[-_]main$/i, '')
          .trim();

        const safeDirName = detectedLibName.replace(/[^a-zA-Z0-9_\-]/g, '_');
        const targetExtractDir = path.join(LIBRARIES_DIR, safeDirName);

        // Ekstraksi fallback jika arduino-cli error / gagal
        if (error) {
          console.warn(`[library] Info: Ekstraksi fallback untuk .zip...`);
          if (!fs.existsSync(targetExtractDir)) {
            fs.mkdirSync(targetExtractDir, { recursive: true });
          }

          let extracted = false;
          if (process.platform === 'win32') {
            try {
              execSync(`powershell -NoProfile -NonInteractive -Command "Expand-Archive -LiteralPath '${tempZipPath}' -DestinationPath '${targetExtractDir}' -Force"`, { timeout: 30000 });
              extracted = true;
            } catch (pErr) {
              try {
                execSync(`tar -xf "${tempZipPath}" -C "${targetExtractDir}"`, { timeout: 30000 });
                extracted = true;
              } catch (tErr) {}
            }
          } else {
            try {
              execSync(`unzip -o "${tempZipPath}" -d "${targetExtractDir}"`, { timeout: 30000 });
              extracted = true;
            } catch (uErr) {
              try {
                execSync(`tar -xf "${tempZipPath}" -C "${targetExtractDir}"`, { timeout: 30000 });
                extracted = true;
              } catch (tErr) {}
            }
          }

          if (!extracted) {
            try { if (fs.existsSync(tempZipPath)) fs.unlinkSync(tempZipPath); } catch (e) {}
            return res.status(500).json({
              success: false,
              error: `Gagal mengekstrak berkas .zip library. Pastikan file zip valid dan tidak rusak.`,
              log: output
            });
          }
        }

        // Hapus file zip sementara
        try { if (fs.existsSync(tempZipPath)) fs.unlinkSync(tempZipPath); } catch (e) {}

        // Scan direktori library untuk mendeteksi file header (.h) utama
        let detectedHeader = '';
        const searchHeader = (dir, depth) => {
          if (!fs.existsSync(dir) || (depth && depth > 3)) return;
          try {
            const items = fs.readdirSync(dir, { withFileTypes: true });
            for (const item of items) {
              if (item.isFile() && item.name.toLowerCase().endsWith('.h') && !detectedHeader) {
                detectedHeader = item.name;
              } else if (item.isDirectory() && !item.name.startsWith('.')) {
                searchHeader(path.join(dir, item.name), (depth || 0) + 1);
              }
            }
          } catch (e) {}
        };

        // Cari di direktori ekstraksi target terlebih dahulu
        if (fs.existsSync(targetExtractDir)) {
          searchHeader(targetExtractDir, 0);
        }
        if (!detectedHeader) {
          searchHeader(LIBRARIES_DIR, 0);
        }
        if (!detectedHeader) {
          detectedHeader = detectedLibName.replace(/\s+/g, '') + '.h';
        }

        console.log(`[library] Sukses memasang .zip library: "${detectedLibName}" (Header: ${detectedHeader})`);

        res.json({
          success: true,
          message: `Library "${detectedLibName}" berhasil dipasang dari berkas .ZIP!`,
          libraryName: detectedLibName,
          header: detectedHeader,
          exampleInclude: `#include <${detectedHeader}>`,
          log: stdout || 'Installed successfully'
        });
      }
    );
  } catch (err) {
    try { if (fs.existsSync(tempZipPath)) fs.unlinkSync(tempZipPath); } catch (e) {}
    console.error(`[library] Exception upload-zip:`, err);
    res.status(500).json({
      success: false,
      error: 'Terjadi kesalahan saat memproses file .zip: ' + err.message
    });
  }
});

// ── Antrean Kompilasi FIFO (Maks 1 proses arduino-cli sekaligus) ──────────
const MAX_COMPILE_QUEUE = 20;
let compileQueueDepth = 0;
let compileQueueTail = Promise.resolve();

function runInCompileQueue(taskFn) {
  if (compileQueueDepth >= MAX_COMPILE_QUEUE) {
    const busyErr = new Error('Antrean kompilasi sedang penuh. Silakan tunggu beberapa detik lalu coba lagi.');
    busyErr.statusCode = 429;
    return Promise.reject(busyErr);
  }
  compileQueueDepth++;
  const queuedAhead = compileQueueDepth - 1;
  if (queuedAhead > 0) {
    console.log(`[compile-queue] Request masuk antrean (menunggu ${queuedAhead} proses di depan)...`);
  }

  const runPromise = compileQueueTail.then(() => taskFn());
  // Pastikan antrean tetap lanjut meskipun task gagal
  compileQueueTail = runPromise.catch(() => {});
  return runPromise.finally(() => {
    compileQueueDepth = Math.max(0, compileQueueDepth - 1);
  });
}

function isCorruptedCoreArchiveError(msg) {
  if (!msg) return false;
  return /core\.a:\s*file not recognized/i.test(msg) ||
    /Archive has no index/i.test(msg) ||
    /error adding symbols:\s*Archive has no index/i.test(msg);
}

function cleanArduinoCoreCache() {
  try {
    execSync('arduino-cli cache clean', { timeout: 15000, stdio: 'ignore' });
  } catch (e) {}
  const homeDir = process.env.HOME || process.env.USERPROFILE || '';
  const cacheDirs = [
    '/root/.cache/arduino/cores',
    '/root/.cache/arduino/sketches',
    homeDir ? path.join(homeDir, '.cache', 'arduino', 'cores') : '',
    homeDir ? path.join(homeDir, '.cache', 'arduino', 'sketches') : ''
  ].filter(Boolean);
  cacheDirs.forEach((dir) => {
    try {
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch (e) {}
  });
}

function getLocalLibraryFolderMap() {
  const map = new Map();
  const possiblePaths = [
    LIBRARIES_DIR,
    path.join(process.env.USERPROFILE || '', 'Documents', 'Arduino', 'libraries'),
    path.join(process.env.USERPROFILE || '', 'OneDrive', 'Documents', 'Arduino', 'libraries'),
    path.join(process.env.HOME || '', 'Arduino', 'libraries'),
    path.join(process.env.HOME || '', 'sketchbook', 'libraries'),
    '/root/Arduino/libraries'
  ];
  possiblePaths.forEach((dirPath) => {
    if (!dirPath || !fs.existsSync(dirPath)) return;
    try {
      const entries = fs.readdirSync(dirPath, { withFileTypes: true });
      entries.forEach((d) => {
        if (d.isDirectory() && !d.name.startsWith('.')) {
          if (!map.has(d.name)) {
            map.set(d.name, path.join(dirPath, d.name));
          }
        }
      });
    } catch (e) {}
  });
  return map;
}

async function syncMissingLibrariesToRemote(remoteBase, remoteKey) {
  if (!remoteBase) return;
  const headers = { 'Content-Type': 'application/json' };
  if (remoteKey) headers['x-compile-key'] = remoteKey;

  const listRes = await fetch(remoteBase + '/libraries/list', {
    headers: remoteKey ? { 'x-compile-key': remoteKey } : {},
    signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined
  });
  if (!listRes.ok) return;
  const listData = await listRes.json();
  const remoteSet = new Set((listData && Array.isArray(listData.libraries)) ? listData.libraries : []);

  const localMap = getLocalLibraryFolderMap();
  for (const [libName, libPath] of localMap.entries()) {
    if (remoteSet.has(libName)) continue;
    const tmpTgz = path.join(TEMP_DIR, 'libsync_' + uuidv4().replace(/-/g, '').slice(0, 10) + '.tar.gz');
    try {
      await new Promise((resolve, reject) => {
        execFile('tar', ['-czf', tmpTgz, '-C', libPath, '.'], { timeout: 30000 }, (err) => {
          if (err) reject(err);
          else resolve();
        });
      });
      const tarBase64 = fs.readFileSync(tmpTgz).toString('base64');
      const syncRes = await fetch(remoteBase + '/libraries/sync', {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: libName, tarBase64 }),
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(60000) : undefined
      });
      if (syncRes.ok) {
        console.log(`[library-sync] Berhasil sinkronisasi "${libName}" ke remote VPS.`);
      }
    } catch (syncErr) {
      console.warn(`[library-sync] Gagal sinkronisasi "${libName}": ${syncErr.message}`);
    } finally {
      try { if (fs.existsSync(tmpTgz)) fs.unlinkSync(tmpTgz); } catch (e) {}
    }
  }
}

// ── Deteksi Spek Server & Strict Compile Lock (untuk STB/Armbian RAM kecil) ──
function isLowSpecCompileHost() {
  const envFlag = String(process.env.STRICT_COMPILE_LOCK || '').trim().toLowerCase();
  if (envFlag === 'true' || envFlag === '1') return true;
  if (envFlag === 'false' || envFlag === '0') return false;
  if (String(process.env.REMOTE_COMPILE_URL || '').trim()) return false;
  return process.platform === 'linux' && (/^arm/i.test(os.arch()) || os.totalmem() <= 3.5 * 1024 * 1024 * 1024);
}

let activeCompileInfo = null;

function acquireCompileLock(fqbn, token) {
  if (!isLowSpecCompileHost()) return;
  activeCompileInfo = { token: token || uuidv4(), fqbn: String(fqbn || 'arduino:avr:uno'), startedAt: Date.now() };
}

function releaseCompileLock(token) {
  if (!activeCompileInfo) return;
  if (!token || activeCompileInfo.token === token) {
    activeCompileInfo = null;
  }
}

function getCompileBusyPayload() {
  if (!isLowSpecCompileHost() || !activeCompileInfo) return null;
  const elapsedMs = Date.now() - activeCompileInfo.startedAt;
  // Auto-expire jika lock menggantung melebihi timeout compiler (620 detik)
  if (elapsedMs > 620000) {
    activeCompileInfo = null;
    return null;
  }
  const elapsedSec = Math.max(1, Math.round(elapsedMs / 1000));
  return {
    success: false,
    busy: true,
    activeFqbn: activeCompileInfo.fqbn,
    elapsedSec,
    error: `Server sedang mengkompilasi program pengguna lain (${activeCompileInfo.fqbn}, sudah berjalan ${elapsedSec} detik). Mohon tunggu hingga selesai lalu klik Compile lagi.`
  };
}

const ESP8266_ONLY_HEADERS = [
  'ESP8266WiFi.h',
  'ESP8266WiFiMulti.h',
  'ESP8266WebServer.h',
  'ESP8266HTTPClient.h',
  'ESP8266httpUpdate.h',
  'ESP8266mDNS.h',
  'ESP8266SSDP.h',
  'ESP8266NetBIOS.h',
  'ESP8266Audio.h',
  'BlynkSimpleEsp8266.h',
  'LittleFS.h',
  'FS.h',
  'DNSServer.h',
  'WiFiUdp.h',
  'WiFiClient.h',
  'WiFiClientSecure.h'
];

function findIncompatibleEsp8266Headers(code, fqbn) {
  const target = String(fqbn || 'arduino:avr:uno').trim();
  if (!target.startsWith('arduino:avr:')) return [];
  const cleaned = String(code || '').replace(/\/\/.*$/gm, '');
  const found = [];
  const re = /#\s*include\s*[<"]([^>"]+)[>"]/g;
  let m;
  while ((m = re.exec(cleaned)) !== null) {
    const hdr = m[1].trim();
    if (ESP8266_ONLY_HEADERS.some((h) => h.toLowerCase() === hdr.toLowerCase())) {
      if (!found.includes(hdr)) found.push(hdr);
    }
  }
  return found;
}

// ── Helper Kompilasi (dipakai oleh /compile dan /compile/async) ──
const compileJobs = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [jid, job] of compileJobs.entries()) {
    if (now - job.createdAt > 15 * 60 * 1000) compileJobs.delete(jid);
  }
}, 5 * 60 * 1000).unref();

async function runCompileJob(code, fqbn, lockToken) {
  const token = lockToken || uuidv4();
  acquireCompileLock(fqbn, token);
  try {
    // Whitelist FQBN yang didukung
  const allowedFqbns = [
    'arduino:avr:uno',
    'arduino:avr:nano:cpu=atmega328old',
    'arduino:avr:nano:cpu=atmega328',
    'arduino:avr:nano:cpu=atmega168',
    'arduino:avr:mega:cpu=atmega2560',
    'arduino:avr:pro:cpu=16MHzatmega328',
    'arduino:avr:pro:cpu=8MHzatmega328',
    'arduino:avr:leonardo',
    'esp8266:esp8266:nodemcuv2',
    'esp8266:esp8266:d1_mini',
    'esp8266:esp8266:generic',
    'esp32:esp32:esp32',
    'esp32:esp32:esp32doit-devkit-v1',
    'esp32:esp32:esp32c3',
    'esp32:esp32:esp32s3'
  ];
  const targetFqbn = (typeof fqbn === 'string' && allowedFqbns.includes(fqbn.trim()))
    ? fqbn.trim()
    : 'arduino:avr:uno';

  let remoteBase = String(process.env.REMOTE_COMPILE_URL || '').trim().replace(/\/+$/, '');
  if (remoteBase && !/^https?:\/\//i.test(remoteBase)) {
    remoteBase = 'http://' + remoteBase;
  }
  if (remoteBase) {
    console.log(`[compile] Meneruskan kompilasi (${targetFqbn}) ke remote worker: ${remoteBase}`);
    const headers = { 'Content-Type': 'application/json' };
    const remoteKey = String(process.env.REMOTE_COMPILE_KEY || '').trim();
    if (remoteKey) headers['x-compile-key'] = remoteKey;

    let rRes;
    try {
      await syncMissingLibrariesToRemote(remoteBase, remoteKey);
      rRes = await fetch(remoteBase + '/compile', {
        method: 'POST',
        headers,
        body: JSON.stringify({ code, fqbn: targetFqbn }),
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(320000) : undefined
      });
    } catch (netErr) {
      const reason = (netErr.cause && (netErr.cause.code || netErr.cause.message)) || netErr.message;
      console.warn(`[compile] Remote worker gagal dihubungi (${reason}). Beralih ke compiler lokal STB...`);
      rRes = null;
    }

    if (rRes) {
      const ctype = rRes.headers.get('content-type') || '';
      if (!ctype.includes('application/json') || rRes.status >= 500) {
        console.warn(`[compile] Remote worker bermasalah (HTTP ${rRes.status}). Beralih ke compiler lokal STB...`);
      } else {
        const rData = await rRes.json();
        if (!rRes.ok || !rData.success) {
          const rErr = new Error((rData && rData.error) || 'Remote compile gagal.');
          rErr.log = (rData && rData.log) || rErr.message;
          throw rErr;
        }
        rData.compiledBy = 'remote';
        return rData;
      }
    }
  }

  if (targetFqbn.startsWith('esp32:')) {
    const esp32Err = new Error('Board ESP32 membutuhkan VPS Compile Worker yang sedang aktif. Pastikan VPS online sebelum kompilasi ESP32.');
    esp32Err.log = 'Compile ESP32 tidak dijalankan di lokal STB untuk menjaga kapasitas penyimpanan eMMC. Silakan aktifkan VPS Compile Worker.';
    throw esp32Err;
  }

  const sketchId = 'sketch_' + uuidv4().replace(/-/g, '').substring(0, 12);
  const sketchDir = path.join(TEMP_DIR, sketchId);
  const sketchFile = path.join(sketchDir, sketchId + '.ino');
  const outputDir = path.join(TEMP_DIR, sketchId + '_build');

  return await runInCompileQueue(async () => {
      try {
        fs.mkdirSync(sketchDir, { recursive: true });
        fs.mkdirSync(outputDir, { recursive: true });
        fs.writeFileSync(sketchFile, code, 'utf8');

      console.log(`[compile] Sketch created: ${sketchFile} | Target FQBN: ${targetFqbn}`);

      const buildCacheDir = path.join(TEMP_DIR, 'build_cache', targetFqbn.replace(/[^a-zA-Z0-9_-]/g, '_'));
      fs.mkdirSync(buildCacheDir, { recursive: true });

      const envJobs = parseInt(process.env.COMPILE_JOBS, 10);
      const compileJobsCount = (Number.isFinite(envJobs) && envJobs >= 1 && envJobs <= 4) ? String(envJobs) : '2';
      const compileArgs = [
        'compile',
        '--fqbn', targetFqbn,
        '--output-dir', outputDir,
        '--build-cache-path', buildCacheDir,
        '--jobs', compileJobsCount
      ];

      if (fs.existsSync(LIBRARIES_DIR)) {
        compileArgs.push('--libraries', LIBRARIES_DIR);
      }
      compileArgs.push(sketchDir);

      const executeCompileOnce = (argsOverride) => new Promise((resolve, reject) => {
        execFile(
          'arduino-cli',
          argsOverride || compileArgs,
          {
            timeout: 600000,
            maxBuffer: 2 * 1024 * 1024
          },
          (error, stdout, stderr) => {
            const rawLog = ((stdout || '') + (stderr ? '\n' + stderr : '')).trim();
            if (error) {
              const cleanStderr = (stderr || '').trim();
              const cleanStdout = (stdout || '').trim();
              let detailedMsg = cleanStderr || cleanStdout;

              if (!detailedMsg) {
                if (error.killed) {
                  if (error.signal === 'SIGKILL') {
                    detailedMsg = 'Kompilasi dihentikan oleh sistem (Out-Of-Memory / SIGKILL). Memori server terlampaui saat kompilasi.';
                  } else if (error.signal === 'SIGTERM') {
                    detailedMsg = 'Kompilasi melebihi batas waktu maksimal (Timeout 600 detik).';
                  } else {
                    detailedMsg = `Proses kompilasi dihentikan oleh sinyal: ${error.signal}`;
                  }
                } else if (error.code) {
                  detailedMsg = `Perintah kompilasi gagal dengan exit code: ${error.code}. ${error.message}`;
                } else {
                  detailedMsg = error.message || 'Gagal menjalankan kompilasi.';
                }
              }

              console.error(`[compile] ERROR:\n${detailedMsg}`);
              const compileErr = new Error(detailedMsg);
              compileErr.log = rawLog || detailedMsg;
              reject(compileErr);
              return;
            }

            console.log(`[compile] SUCCESS: ${stdout}`);

            const files = fs.readdirSync(outputDir);
            const isEsp = targetFqbn.startsWith('esp8266:') || targetFqbn.startsWith('esp32:');
            let binaryFile = null;
            if (isEsp) {
              binaryFile = files.find(f => f.endsWith('.bin')) || files.find(f => f.endsWith('.hex'));
            } else {
              binaryFile = files.find(f => f.endsWith('.hex')) || files.find(f => f.endsWith('.bin'));
            }

            if (!binaryFile) {
              const noBinErr = new Error(`Compile berhasil tapi berkas biner output (${isEsp ? '.bin' : '.hex'}) tidak ditemukan di output directory.`);
              noBinErr.log = rawLog;
              reject(noBinErr);
              return;
            }

            const binExtension = path.extname(binaryFile).toLowerCase();
            resolve({
              binPath: path.join(outputDir, binaryFile),
              binFilename: binaryFile,
              binType: binExtension === '.bin' ? 'bin' : 'hex',
              log: rawLog
            });
          }
        );
      });

      let compileResult;
      try {
        compileResult = await executeCompileOnce();
      } catch (firstErr) {
        const errLogStr = String(firstErr.log || firstErr.message || '');
        if (errLogStr.includes('--build-cache-path')) {
          const fallbackArgs = compileArgs.filter((a, i) => a !== '--build-cache-path' && compileArgs[i - 1] !== '--build-cache-path');
          compileResult = await executeCompileOnce(fallbackArgs);
        } else if (isCorruptedCoreArchiveError(errLogStr)) {
          console.warn('[compile] Terdeteksi cache core.a rusak. Membersihkan cache arduino-cli dan mengulang kompilasi 1x...');
          cleanArduinoCoreCache();
          try { fs.rmSync(buildCacheDir, { recursive: true, force: true }); } catch (e) {}
          fs.mkdirSync(buildCacheDir, { recursive: true });
          compileResult = await executeCompileOnce();
        } else {
          throw firstErr;
        }
      }

      const binContent = fs.readFileSync(compileResult.binPath);
      const binBase64 = binContent.toString('base64');

      console.log(`[compile] Binary file (${compileResult.binFilename}) size: ${binContent.length} bytes`);

        return {
          success: true,
          hex: binBase64,
          binaryType: compileResult.binType,
          binaryFilename: compileResult.binFilename,
          log: compileResult.log,
          fqbn: targetFqbn,
          compiledBy: 'local'
        };
      } finally {
        try {
          if (fs.existsSync(sketchDir)) {
            fs.rmSync(sketchDir, { recursive: true, force: true });
          }
          if (fs.existsSync(outputDir)) {
            fs.rmSync(outputDir, { recursive: true, force: true });
          }
          console.log(`[compile] Cleanup: ${sketchId} temporary folders deleted`);
        } catch (cleanupErr) {
          console.error(`[compile] Cleanup error: ${cleanupErr.message}`);
        }
      }
  });
  } finally {
    releaseCompileLock(token);
  }
}

// ── POST /compile/async & GET /compile/status/:jobId (anti timeout Cloudflare 524) ──
app.post('/compile/async', (req, res) => {
  const { code, fqbn } = req.body || {};
  if (!code || typeof code !== 'string' || code.trim().length === 0) {
    return res.status(400).json({
      success: false,
      error: 'Field "code" wajib diisi dan harus berupa string kode Arduino yang valid.'
    });
  }

  const badHeaders = findIncompatibleEsp8266Headers(code, fqbn);
  if (badHeaders.length > 0) {
    return res.status(400).json({
      success: false,
      error: `Library khusus ESP8266 (${badHeaders.join(', ')}) tidak dapat dikompilasi untuk board ${fqbn || 'Arduino AVR'}. Silakan ganti board ke ESP8266 (NodeMCU / Wemos D1 Mini) atau hapus library tersebut.`
    });
  }

  const busyPayload = getCompileBusyPayload();
  if (busyPayload) {
    return res.status(423).json(busyPayload);
  }

  const jobId = uuidv4();
  const job = { status: 'running', createdAt: Date.now(), result: null, error: null, log: null };
  compileJobs.set(jobId, job);

  acquireCompileLock(fqbn, jobId);

  runCompileJob(code, fqbn, jobId)
    .then((payload) => {
      job.status = 'done';
      job.result = payload;
    })
    .catch((err) => {
      job.status = 'error';
      job.error = err.message || 'Terjadi error saat compile.';
      job.log = err.log || err.message || 'Terjadi error saat compile.';
    })
    .finally(() => {
      releaseCompileLock(jobId);
    });

  res.json({ success: true, jobId });
});

app.get('/compile/status/:jobId', (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  const job = compileJobs.get(String(req.params.jobId || ''));
  if (!job) {
    return res.status(404).json({ success: false, error: 'Job kompilasi tidak ditemukan atau sudah kedaluwarsa.' });
  }
  res.json({
    success: true,
    status: job.status,
    result: job.result,
    error: job.error,
    log: job.log
  });
});

// ── POST /compile ──────────────────────────────────────────
app.post('/compile', async (req, res) => {
  const { code, fqbn } = req.body || {};

  if (!code || typeof code !== 'string' || code.trim().length === 0) {
    return res.status(400).json({
      success: false,
      error: 'Field "code" wajib diisi dan harus berupa string kode Arduino yang valid.'
    });
  }

  const badHeaders = findIncompatibleEsp8266Headers(code, fqbn);
  if (badHeaders.length > 0) {
    return res.status(400).json({
      success: false,
      error: `Library khusus ESP8266 (${badHeaders.join(', ')}) tidak dapat dikompilasi untuk board ${fqbn || 'Arduino AVR'}. Silakan ganti board ke ESP8266 (NodeMCU / Wemos D1 Mini) atau hapus library tersebut.`
    });
  }

  const busyPayload = getCompileBusyPayload();
  if (busyPayload) {
    return res.status(423).json(busyPayload);
  }

  try {
    const responsePayload = await runCompileJob(code, fqbn);
    res.json(responsePayload);
  } catch (err) {
    res.status(err.statusCode || 400).json({
      success: false,
      error: err.message || 'Terjadi error saat compile.',
      log: err.log || err.message || 'Terjadi error saat compile.'
    });
  }
});

// ── GET /api/compile/worker-status (Cek status VPS Worker untuk lock ESP8266/ESP32) ──
app.get('/api/compile/worker-status', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  let remoteBase = String(process.env.REMOTE_COMPILE_URL || '').trim().replace(/\/+$/, '');
  if (remoteBase && !/^https?:\/\//i.test(remoteBase)) {
    remoteBase = 'http://' + remoteBase;
  }
  if (!remoteBase) {
    return res.json({
      success: true,
      configured: false,
      vpsOnline: false,
      cores: { avr: true, esp8266: false, esp32: false },
      reason: 'VPS Worker belum dikonfigurasi'
    });
  }

  try {
    const r = await fetch(remoteBase + '/health', {
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(2500) : undefined
    });
    if (!r.ok) {
      return res.json({
        success: true,
        configured: true,
        vpsOnline: false,
        cores: { avr: true, esp8266: false, esp32: false },
        reason: `HTTP ${r.status}`
      });
    }
    const data = await r.json();
    const isReady = Boolean(data && (data.ready || data.ok));
    return res.json({
      success: true,
      configured: true,
      vpsOnline: isReady,
      cores: (data && data.cores) || { avr: true, esp8266: isReady, esp32: false },
      reason: isReady ? 'OK' : ((data && data.error) || 'Worker sedang menyiapkan core...')
    });
  } catch (err) {
    return res.json({
      success: true,
      configured: true,
      vpsOnline: false,
      cores: { avr: true, esp8266: false, esp32: false },
      reason: (err.cause && (err.cause.code || err.cause.message)) || err.message
    });
  }
});

// ── Start HTTP Server ──────────────────────────────────────
app.listen(PORT, '0.0.0.0', () => {
  const totalRamGb = (os.totalmem() / (1024 * 1024 * 1024)).toFixed(2);
  console.log('');
  console.log('  ╔══════════════════════════════════════════╗');
  console.log('  ║   🤖 ArduiBlok Server is running!       ║');
  console.log(`  ║   📡 HTTP:  http://localhost:${PORT}        ║`);
  console.log(`  ║   🖥️  Host:  ${os.platform()}/${os.arch()} (${totalRamGb} GB RAM)   ║`);
  console.log(`  ║   🔒 Compile Lock: ${isLowSpecCompileHost() ? 'AKTIF (1 user/waktu)' : 'Nonaktif (Antrean)'}     ║`);
  console.log('  ╚══════════════════════════════════════════╝');
  gdriveBackup.startScheduler();
});

// ── Start HTTPS Server (for Android WebUSB/WebSerial Secure Context) ──
const certPath = path.join(__dirname, 'cert.pem');
const keyPath = path.join(__dirname, 'key.pem');
const HTTPS_PORT = process.env.HTTPS_PORT || 3443;

if (!fs.existsSync(certPath) || !fs.existsSync(keyPath)) {
  try {
    console.log('[HTTPS] Menghasilkan sertifikat SSL mandiri (self-signed)...');
    execSync(`openssl req -x509 -newkey rsa:2048 -keyout "${keyPath}" -out "${certPath}" -days 365 -nodes -subj "/CN=ArduiBlok"`, { stdio: 'ignore' });
  } catch (e) {
    console.warn('[HTTPS] OpenSSL tidak tersedia untuk auto-generate SSL cert.');
  }
}

if (fs.existsSync(certPath) && fs.existsSync(keyPath)) {
  try {
    const sslOptions = {
      key: fs.readFileSync(keyPath),
      cert: fs.readFileSync(certPath)
    };
    https.createServer(sslOptions, app).listen(HTTPS_PORT, '0.0.0.0', () => {
      console.log(`  🔒 HTTPS: https://localhost:${HTTPS_PORT}`);
      console.log(`  📱 Android HTTPS (Secure Context): https://[IP-Komputer]:${HTTPS_PORT}`);
      console.log('');
    });
  } catch (sslErr) {
    console.warn(`[HTTPS] Gagal mengaktifkan HTTPS: ${sslErr.message}`);
  }
}
