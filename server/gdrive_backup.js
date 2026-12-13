/**
 * ArduiBlok — Google Drive Auto-Backup & OAuth2 Manager (server/gdrive_backup.js)
 * Schedules daily JSON database backups at 01:00 AM (with hourly retry on failure
 * until success, resetting to 01:00 AM on the next day).
 */

const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const db = require('./db');
const aiProvider = require('./ai_provider');

const CONFIG_PATH = path.join(__dirname, 'gdrive_config.json');
const JWT_SECRET = process.env.JWT_SECRET || 'arduiblok_jwt_secret_key_2026';
const BACKUP_TZ = process.env.BACKUP_TZ || 'Asia/Jakarta';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email';

let schedulerTimer = null;
let backupInProgress = false;

function getDefaultConfig() {
  return {
    connectedEmail: '',
    refreshToken: '',
    folderId: '',
    folderInput: '',
    enabled: true,
    lastSuccessDate: '',
    lastSuccessAt: '',
    lastSuccessFile: '',
    lastAttemptDate: '',
    lastAttemptHour: -1,
    lastAttemptAt: '',
    lastError: ''
  };
}

function loadConfig() {
  const base = getDefaultConfig();
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      if (raw && typeof raw === 'object') {
        return Object.assign(base, raw);
      }
    }
  } catch (e) {}
  return base;
}

function saveConfig(cfg) {
  try {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
  } catch (e) {
    console.error('[GDrive Backup] Gagal menyimpan gdrive_config.json:', e.message);
  }
}

function extractDriveFolderId(input) {
  if (!input || typeof input !== 'string') return '';
  const trimmed = input.trim();
  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
  if (folderMatch) return folderMatch[1];
  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (idParamMatch) return idParamMatch[1];
  if (/^[a-zA-Z0-9_-]{10,}$/.test(trimmed)) return trimmed;
  return '';
}

function getTimeParts(dateObj) {
  const d = dateObj || new Date();
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: BACKUP_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
  const parts = {};
  for (const p of fmt.formatToParts(d)) {
    parts[p.type] = p.value;
  }
  const hourNum = Number(parts.hour) % 24;
  return {
    dateStr: `${parts.year}-${parts.month}-${parts.day}`,
    hour: hourNum,
    minute: Number(parts.minute)
  };
}

function getOAuthCredentials(req) {
  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
  let redirectUri = (process.env.GOOGLE_REDIRECT_URI || '').trim();
  if (!redirectUri && req) {
    const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    const host = req.get('host');
    redirectUri = `${proto}://${host}/api/admin/gdrive/callback`;
  }
  return { clientId, clientSecret, redirectUri };
}

function createAuthUrl(req, adminEmail) {
  const { clientId, clientSecret, redirectUri } = getOAuthCredentials(req);
  if (!clientId || !clientSecret) {
    throw new Error('GOOGLE_CLIENT_ID dan GOOGLE_CLIENT_SECRET belum dikonfigurasi di .env server.');
  }
  const state = jwt.sign(
    { purpose: 'gdrive_oauth', adminEmail: adminEmail || 'admin', redirectUri },
    JWT_SECRET,
    { expiresIn: '10m' }
  );
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: DRIVE_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    state
  });
  return {
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    redirectUri
  };
}

async function handleOAuthCallback(code, state, req) {
  if (!code || !state) {
    throw new Error('Parameter code atau state tidak lengkap.');
  }
  let decoded;
  try {
    decoded = jwt.verify(state, JWT_SECRET);
  } catch (e) {
    throw new Error('Sesi OAuth kedaluwarsa atau tidak valid.');
  }
  if (!decoded || decoded.purpose !== 'gdrive_oauth') {
    throw new Error('State OAuth tidak valid.');
  }

  const { clientId, clientSecret, redirectUri } = getOAuthCredentials(req);
  const effectiveRedirect = decoded.redirectUri || redirectUri;
  if (!clientId || !clientSecret) {
    throw new Error('GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET tidak tersedia di server.');
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: effectiveRedirect,
      grant_type: 'authorization_code'
    })
  });
  const tokenData = await tokenRes.json();
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(tokenData.error_description || tokenData.error || 'Gagal menukar kode OAuth.');
  }

  let email = '';
  try {
    const infoRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` }
    });
    if (infoRes.ok) {
      const info = await infoRes.json();
      email = info.email || '';
    }
  } catch (e) {}

  const cfg = loadConfig();
  if (tokenData.refresh_token) {
    cfg.refreshToken = tokenData.refresh_token;
  }
  if (!cfg.refreshToken) {
    throw new Error('Google tidak mengembalikan refresh_token. Silakan cabut akses aplikasi di akun Google lalu hubungkan ulang.');
  }
  cfg.connectedEmail = email || cfg.connectedEmail || 'Terhubung';
  cfg.lastError = '';
  saveConfig(cfg);
  return { email: cfg.connectedEmail };
}

async function refreshAccessToken(refreshToken) {
  const { clientId, clientSecret } = getOAuthCredentials(null);
  if (!clientId || !clientSecret) {
    throw new Error('GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET belum disetel di .env.');
  }
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token'
    })
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || 'Gagal memperbarui access token Google.');
  }
  return data.access_token;
}

async function uploadBackupToDrive(triggerSource) {
  if (backupInProgress) {
    throw new Error('Proses backup sedang berjalan.');
  }
  backupInProgress = true;
  const now = new Date();
  const nowParts = getTimeParts(now);
  const cfg = loadConfig();

  try {
    if (!cfg.refreshToken) {
      throw new Error('Google Drive belum terhubung.');
    }
    if (!cfg.folderId) {
      throw new Error('Folder Google Drive belum ditentukan.');
    }

    cfg.lastAttemptDate = nowParts.dateStr;
    cfg.lastAttemptHour = nowParts.hour;
    cfg.lastAttemptAt = now.toISOString();
    saveConfig(cfg);

    const accessToken = await refreshAccessToken(cfg.refreshToken);
    const rawData = db.getRawDatabaseData();
    // Salin dalam-dalam lalu mask API key AI agar tidak ikut terunggah ke Google Drive.
    const exportData = JSON.parse(JSON.stringify(rawData));
    if (exportData.settings && exportData.settings.ai && exportData.settings.ai.apiKey) {
      exportData.settings.ai.apiKey = aiProvider.maskApiKey(exportData.settings.ai.apiKey);
    }
    const fileName = `arduiblok_db_backup_${nowParts.dateStr}.json`;

    const exportPayload = {
      meta: {
        app: 'ArduiBlok Studio',
        version: '2.0.0',
        exportedAt: now.toISOString(),
        exportedBy: triggerSource || 'auto_scheduler',
        totalUsers: (exportData.users || []).length
      },
      database: exportData
    };
    const jsonContent = JSON.stringify(exportPayload, null, 2);

    const metadata = {
      name: fileName,
      mimeType: 'application/json',
      parents: [cfg.folderId]
    };

    const boundary = 'arduiblok_boundary_' + Date.now();
    const multipartBody =
      `--${boundary}\r\n` +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      'Content-Type: application/json\r\n\r\n' +
      `${jsonContent}\r\n` +
      `--${boundary}--`;

    const uploadRes = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`
      },
      body: multipartBody
    });
    const uploadData = await uploadRes.json();
    if (!uploadRes.ok || !uploadData.id) {
      throw new Error((uploadData.error && uploadData.error.message) || 'Gagal mengunggah file ke Google Drive.');
    }

    cfg.lastSuccessDate = nowParts.dateStr;
    cfg.lastSuccessAt = now.toISOString();
    cfg.lastSuccessFile = fileName;
    cfg.lastError = '';
    saveConfig(cfg);

    console.log(`[GDrive Backup] Berhasil (${triggerSource || 'auto'}): ${fileName} -> ID ${uploadData.id}`);
    return {
      success: true,
      fileId: uploadData.id,
      fileName,
      uploadedAt: cfg.lastSuccessAt
    };
  } catch (err) {
    cfg.lastError = err.message;
    saveConfig(cfg);
    console.error(`[GDrive Backup] Gagal (${triggerSource || 'auto'}):`, err.message);
    throw err;
  } finally {
    backupInProgress = false;
  }
}

/**
 * Menentukan apakah scheduler harus menjalankan backup sekarang:
 * - Jalan harian jam 01:00 AM (hour >= 1) jika hari ini belum sukses.
 * - Jika gagal, retry pada setiap pergantian jam berikutnya (hour > lastAttemptHour) hingga berhasil.
 * - Jika berganti hari (lastAttemptDate !== dateStr), kembali menunggu jam 01:00 AM.
 */
function shouldRunScheduledBackup(cfg, nowParts) {
  if (!cfg || !cfg.enabled || !cfg.refreshToken || !cfg.folderId) return false;
  if (cfg.lastSuccessDate === nowParts.dateStr) return false;
  if (nowParts.hour < 1) return false;
  if (cfg.lastAttemptDate !== nowParts.dateStr) return true;
  if (nowParts.hour > Number(cfg.lastAttemptHour)) return true;
  return false;
}

async function checkAndRunScheduledBackup() {
  if (backupInProgress) return;
  const cfg = loadConfig();
  const nowParts = getTimeParts(new Date());
  if (shouldRunScheduledBackup(cfg, nowParts)) {
    try {
      await uploadBackupToDrive('auto_scheduler');
    } catch (e) {}
  }
}

function startScheduler() {
  if (schedulerTimer) return;
  schedulerTimer = setInterval(checkAndRunScheduledBackup, 60 * 1000);
  if (typeof schedulerTimer.unref === 'function') schedulerTimer.unref();
  // Cek 5 detik setelah server startup (misal jika server sempat mati melewati jam 01:00 AM)
  const bootTimer = setTimeout(checkAndRunScheduledBackup, 5000);
  if (typeof bootTimer.unref === 'function') bootTimer.unref();
}

function getStatus(req) {
  const cfg = loadConfig();
  const { clientId, clientSecret, redirectUri } = getOAuthCredentials(req);
  return {
    oauthConfigured: Boolean(clientId && clientSecret),
    redirectUri,
    connected: Boolean(cfg.refreshToken),
    connectedEmail: cfg.connectedEmail || '',
    folderId: cfg.folderId || '',
    folderInput: cfg.folderInput || '',
    enabled: Boolean(cfg.enabled),
    timezone: BACKUP_TZ,
    lastSuccessDate: cfg.lastSuccessDate || '',
    lastSuccessAt: cfg.lastSuccessAt || '',
    lastSuccessFile: cfg.lastSuccessFile || '',
    lastAttemptAt: cfg.lastAttemptAt || '',
    lastError: cfg.lastError || ''
  };
}

function updateFolderSettings({ folderInput, enabled }) {
  const cfg = loadConfig();
  if (typeof folderInput === 'string') {
    const extracted = extractDriveFolderId(folderInput);
    if (folderInput.trim() && !extracted) {
      throw new Error('Link atau ID Folder Google Drive tidak valid.');
    }
    cfg.folderInput = folderInput.trim();
    cfg.folderId = extracted;
  }
  if (typeof enabled === 'boolean') {
    cfg.enabled = enabled;
  }
  saveConfig(cfg);
  return cfg;
}

function disconnect() {
  const cfg = loadConfig();
  cfg.refreshToken = '';
  cfg.connectedEmail = '';
  cfg.lastError = '';
  saveConfig(cfg);
}

module.exports = {
  extractDriveFolderId,
  getTimeParts,
  shouldRunScheduledBackup,
  createAuthUrl,
  handleOAuthCallback,
  uploadBackupToDrive,
  startScheduler,
  getStatus,
  updateFolderSettings,
  disconnect
};
