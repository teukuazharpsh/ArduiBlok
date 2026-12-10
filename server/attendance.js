/**
 * ArduiBlok — QR Code Attendance & Google Sheet Sync (server/attendance.js)
 */

const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
const CONFIG_FILE = path.join(DATA_DIR, 'attendance_config.json');
const LOGS_FILE = path.join(DATA_DIR, 'attendance_logs.json');

const QR_REFRESH_INTERVAL_MS = 10000;
const QR_TOKEN_TTL_MS = 15000; // 10s tampilan + 5s toleransi jaringan

const activeTokens = new Map();

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadConfig() {
  ensureDataDir();
  let fileCfg = {};
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      fileCfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) || {};
    }
  } catch (e) {}

  return {
    webhookUrl: String(fileCfg.webhookUrl || process.env.ATTENDANCE_SHEET_WEBHOOK_URL || '').trim(),
    secretKey: String(fileCfg.secretKey !== undefined ? fileCfg.secretKey : (process.env.ATTENDANCE_SHEET_SECRET || 'arduiblok_absen_2026')).trim(),
    allowMultiplePerDay: Boolean(fileCfg.allowMultiplePerDay)
  };
}

function saveConfig(cfg) {
  ensureDataDir();
  const next = {
    webhookUrl: String(cfg.webhookUrl || '').trim(),
    secretKey: String(cfg.secretKey || '').trim(),
    allowMultiplePerDay: Boolean(cfg.allowMultiplePerDay)
  };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function loadLogs() {
  ensureDataDir();
  try {
    if (fs.existsSync(LOGS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOGS_FILE, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {}
  return [];
}

function saveLogs(logs) {
  ensureDataDir();
  // Simpan maksimal 1000 riwayat terbaru agar file tetap ringan
  const trimmed = logs.slice(0, 1000);
  fs.writeFileSync(LOGS_FILE, JSON.stringify(trimmed, null, 2), 'utf8');
}

function getJakartaDateTime() {
  const now = new Date();
  const dateParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now); // YYYY-MM-DD

  const [yyyy, mm, dd] = dateParts.split('-');
  const displayDate = `${dd}/${mm}/${yyyy}`;

  const timeParts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).format(now); // HH:mm:ss

  return {
    isoDate: dateParts,
    date: displayDate,
    time: timeParts,
    timestamp: now.toISOString()
  };
}

function pruneExpiredTokens() {
  const now = Date.now();
  for (const [key, entry] of activeTokens.entries()) {
    if (now > entry.expiresAt) {
      activeTokens.delete(key);
    }
  }
}

function generateQrToken(adminEmail) {
  pruneExpiredTokens();
  const token = crypto.randomBytes(12).toString('hex');
  const now = Date.now();
  activeTokens.set(token, {
    createdAt: now,
    expiresAt: now + QR_TOKEN_TTL_MS,
    createdBy: adminEmail || 'admin'
  });
  return {
    token,
    qrPayload: `AB-ATT:${token}`,
    expiresInMs: QR_TOKEN_TTL_MS,
    refreshIntervalMs: QR_REFRESH_INTERVAL_MS
  };
}

function getTodaySummary() {
  const { isoDate } = getJakartaDateTime();
  const logs = loadLogs();
  const todayLogs = logs.filter((l) => l.isoDate === isoDate);
  return {
    todayCount: todayLogs.length,
    recentLogs: todayLogs.slice(0, 30)
  };
}

async function syncToGoogleSheet(cfg, record) {
  if (!cfg.webhookUrl) {
    return { synced: false, error: 'URL Google Apps Script belum diatur di Panel Admin.' };
  }
  try {
    const res = await fetch(cfg.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'follow',
      body: JSON.stringify({
        secret: cfg.secretKey,
        nama: record.name,
        name: record.name,
        email: record.email,
        tanggal: record.date,
        date: record.date,
        jam: record.time,
        time: record.time
      }),
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined
    });
    const text = await res.text();
    let parsed = null;
    try { parsed = JSON.parse(text); } catch (e) {}
    if (!res.ok || (parsed && parsed.success === false)) {
      return {
        synced: false,
        error: (parsed && parsed.error) || `HTTP ${res.status}`
      };
    }
    return { synced: true, error: '' };
  } catch (err) {
    return { synced: false, error: err.message || 'Gagal menghubungi Google Sheet.' };
  }
}

function createAdminAttendanceRouter() {
  const router = express.Router();

  router.post('/qr', (req, res) => {
    try {
      const qr = generateQrToken(req.adminUser && req.adminUser.email);
      const summary = getTodaySummary();
      return res.json({
        success: true,
        ...qr,
        ...summary
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Gagal membuat QR Code absensi: ' + err.message });
    }
  });

  router.get('/config', (req, res) => {
    try {
      const config = loadConfig();
      const summary = getTodaySummary();
      return res.json({ success: true, config, ...summary });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Gagal memuat konfigurasi absensi: ' + err.message });
    }
  });

  router.post('/config', (req, res) => {
    try {
      const { webhookUrl, secretKey, allowMultiplePerDay } = req.body || {};
      const cleanUrl = String(webhookUrl || '').trim();
      if (cleanUrl && !cleanUrl.startsWith('https://script.google.com/')) {
        return res.status(400).json({
          success: false,
          error: 'URL harus berupa Web App Google Apps Script (dimulai dengan https://script.google.com/...).'
        });
      }
      const saved = saveConfig({ webhookUrl: cleanUrl, secretKey, allowMultiplePerDay });
      return res.json({ success: true, config: saved });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Gagal menyimpan konfigurasi absensi: ' + err.message });
    }
  });

  return router;
}

function createUserAttendanceRouter(requireAuth) {
  const router = express.Router();

  router.post('/scan', requireAuth, async (req, res) => {
    try {
      pruneExpiredTokens();
      const raw = String((req.body && (req.body.token || req.body.qrPayload)) || '').trim();
      const token = raw.startsWith('AB-ATT:') ? raw.slice(7).trim() : raw;

      if (!token) {
        return res.status(400).json({ success: false, error: 'QR Code tidak valid.' });
      }

      const entry = activeTokens.get(token);
      if (!entry || Date.now() > entry.expiresAt) {
        return res.status(400).json({
          success: false,
          error: 'QR Code sudah kedaluwarsa atau tidak dikenali. Silakan scan QR terbaru di layar Admin!'
        });
      }

      const dt = getJakartaDateTime();
      const cfg = loadConfig();
      const logs = loadLogs();

      if (!cfg.allowMultiplePerDay) {
        const existing = logs.find(
          (l) => l.userId === req.user.id && l.isoDate === dt.isoDate
        );
        if (existing) {
          return res.status(409).json({
            success: false,
            error: `Anda (${req.user.username}) sudah absen hari ini pada pukul ${existing.time}.`,
            record: existing
          });
        }
      }

      const record = {
        id: crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(8).toString('hex'),
        userId: req.user.id,
        name: req.user.username,
        email: req.user.email,
        date: dt.date,
        time: dt.time,
        isoDate: dt.isoDate,
        createdAt: dt.timestamp
      };

      logs.unshift(record);
      saveLogs(logs);

      const sheetRes = await syncToGoogleSheet(cfg, record);

      return res.json({
        success: true,
        record,
        sheetSynced: sheetRes.synced,
        sheetError: sheetRes.error
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Gagal memproses absensi: ' + err.message });
    }
  });

  return router;
}

module.exports = {
  createAdminAttendanceRouter,
  createUserAttendanceRouter
};
