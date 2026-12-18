/**
 * ArduiBlok — Superadmin Router & Management API (server/admin.js)
 * Secured with SHA-256 cryptographic email fingerprinting and JWT verification.
 */

const express = require('express');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const path = require('path');
const dns = require('dns');
const os = require('os');
const { execSync, spawn } = require('child_process');
const db = require('./db');
const aiProvider = require('./ai_provider');
const aiHistory = require('./ai_history');
const aiSkills = require('./ai_skills');
const aiLog = require('./ai_log');
const gdriveBackup = require('./gdrive_backup');
const { createAdminAttendanceRouter } = require('./attendance');

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || 'arduiblok_jwt_secret_key_2026';

// Hash SHA-256 dari email Superadmin (teukuazharpasha@gmail.com)
// Mengamankan identitas admin tanpa menulis email secara plaintext
const ADMIN_EMAIL_HASH = process.env.ADMIN_EMAIL_HASH || '1ce309a535b4f7f27538381ed434ce505570f4b74a40b25ae7647dd1b611d5ea';

/**
 * Memeriksa apakah sebuah alamat email adalah Superadmin melalui pencocokan hash SHA-256
 * @param {string} email
 * @returns {boolean}
 */
function isSuperAdmin(email) {
  if (!email || typeof email !== 'string') return false;
  const hash = crypto.createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
  return hash === ADMIN_EMAIL_HASH;
}

/**
 * Middleware: Memastikan hanya Superadmin yang terautentikasi yang dapat mengakses API ini
 */
function requireSuperAdmin(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, error: 'Akses ditolak: Token autentikasi tidak ditemukan.' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (!decoded || !isSuperAdmin(decoded.email)) {
      return res.status(403).json({ success: false, error: 'Akses ditolak: Hanya Superadmin yang diizinkan mengakses panel ini.' });
    }
    req.adminUser = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ success: false, error: 'Sesi autentikasi telah kedaluwarsa atau tidak valid.' });
  }
}

// Callback OAuth2 Google Drive (divalidasi dengan signed state JWT, dipanggil oleh redirect Google)
router.get('/gdrive/callback', async (req, res) => {
  try {
    if (req.query.error) {
      throw new Error('Otorisasi dibatalkan: ' + req.query.error);
    }
    const result = await gdriveBackup.handleOAuthCallback(req.query.code, req.query.state, req);
    return res.send(`<!DOCTYPE html><html><body style="font-family:sans-serif;background:#0f172a;color:#f8fafc;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center;">
      <div>
        <h2>✅ Google Drive Terhubung!</h2>
        <p>Akun: <b>${String(result.email || '').replace(/[<>&"]/g, '')}</b></p>
        <p>Jendela ini akan menutup otomatis...</p>
      </div>
      <script>
        if (window.opener) {
          window.opener.postMessage({ type: 'arduiblok_gdrive_connected', email: ${JSON.stringify(result.email || '')} }, '*');
        }
        setTimeout(() => window.close(), 1200);
      </script>
    </body></html>`);
  } catch (err) {
    return res.status(400).send(`<!DOCTYPE html><html><body style="font-family:sans-serif;background:#0f172a;color:#fecaca;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center;">
      <div>
        <h2>❌ Gagal Menghubungkan Google Drive</h2>
        <p>${String(err.message || '').replace(/[<>&"]/g, '')}</p>
        <button onclick="window.close()" style="padding:8px 16px;border-radius:6px;border:none;background:#334155;color:#fff;cursor:pointer;">Tutup</button>
      </div>
    </body></html>`);
  }
});

// Pasang proteksi superadmin pada seluruh rute di bawah ini
router.use(requireSuperAdmin);

// ── 1. Statistik Server & Database ───────────────────────────
router.get('/stats', (req, res) => {
  try {
    const stats = db.getDbStats();
    return res.json({
      success: true,
      stats: {
        ...stats,
        uptimeSeconds: Math.floor(process.uptime()),
        nodeVersion: process.version,
        platform: process.platform,
        serverTime: new Date().toISOString()
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal mengambil statistik server: ' + err.message });
  }
});

// ── 2. Daftar Pengguna Terdaftar ─────────────────────────────
router.get('/users', (req, res) => {
  try {
    const users = db.getAllUsers();
    return res.json({
      success: true,
      total: users.length,
      users: users
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal mengambil daftar pengguna: ' + err.message });
  }
});

// ── 3. Ubah Username & Hapus Pengguna ────────────────────────
router.patch('/users/:id/username', (req, res) => {
  try {
    const raw = String((req.body && req.body.username) || '').trim();
    if (!/^[a-zA-Z0-9_. -]{3,32}$/.test(raw)) {
      return res.status(400).json({
        success: false,
        error: 'Username harus 3–32 karakter (huruf, angka, spasi, _, ., atau -).'
      });
    }

    const result = db.updateUserUsername(req.params.id, raw);
    if (!result.ok) {
      if (result.reason === 'taken') {
        return res.status(409).json({ success: false, error: 'Username tersebut sudah digunakan akun lain.' });
      }
      return res.status(404).json({ success: false, error: 'Pengguna tidak ditemukan.' });
    }

    return res.json({
      success: true,
      message: `Username berhasil diubah menjadi "${result.user.username}".`,
      user: {
        id: result.user.id,
        username: result.user.username,
        email: result.user.email
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal mengubah username: ' + err.message });
  }
});

router.delete('/users/:id', (req, res) => {
  try {
    const userId = req.params.id;
    if (userId === req.adminUser.userId) {
      return res.status(400).json({ success: false, error: 'Tidak dapat menghapus akun Anda sendiri.' });
    }

    const deleted = db.deleteUser(userId);
    if (!deleted) {
      return res.status(404).json({ success: false, error: 'Pengguna tidak ditemukan.' });
    }

    // Bersihkan arsip riwayat chat AI milik pengguna yang dihapus.
    try {
      aiHistory.deleteUserHistory(userId);
    } catch (e) {
      console.warn('[admin] Gagal menghapus riwayat AI pengguna:', e.message);
    }

    return res.json({ success: true, message: 'Pengguna berhasil dihapus.' });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal menghapus pengguna: ' + err.message });
  }
});

// ── 4. Unduh Cadangan Data (Backup db.json) ───────────────────
router.get('/backup', (req, res) => {
  try {
    const rawData = db.getRawDatabaseData();
    // Salin dalam-dalam lalu mask API key AI agar tidak ikut terekspor ke file backup.
    const exportData = JSON.parse(JSON.stringify(rawData));
    if (exportData.settings && exportData.settings.ai && exportData.settings.ai.apiKey) {
      const maskedKey = aiProvider.maskApiKey(exportData.settings.ai.apiKey);
      if (maskedKey) exportData.settings.ai.apiKey = maskedKey;
      else delete exportData.settings.ai.apiKey;
    }
    const now = new Date();
    const dateStr = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const fileName = `arduiblok_db_backup_${dateStr}.json`;

    const exportPayload = {
      meta: {
        app: 'ArduiBlok Studio',
        version: '2.0.0',
        exportedAt: now.toISOString(),
        exportedBy: req.adminUser.username,
        totalUsers: (rawData.users || []).length
      },
      database: exportData
    };

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    return res.send(JSON.stringify(exportPayload, null, 2));
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal membuat file backup: ' + err.message });
  }
});

// ── 5. Pulihkan Data ke Server (Restore Data) ────────────────
router.post('/restore', (req, res) => {
  try {
    const payload = req.body;
    if (!payload) {
      return res.status(400).json({ success: false, error: 'Data backup tidak boleh kosong.' });
    }

    // Mendukung baik format full export { database: { users, otps } } maupun format raw { users, otps }
    const targetData = payload.database || payload.data || payload;

    if (!targetData || !Array.isArray(targetData.users)) {
      return res.status(400).json({
        success: false,
        error: 'Format data backup tidak sesuai. File harus memiliki struktur array "users".'
      });
    }

    const restoreResult = db.restoreDatabase(targetData);

    return res.json({
      success: true,
      message: `Data server berhasil dipulihkan! Total ${restoreResult.totalUsers} pengguna dipulihkan.`,
      stats: db.getDbStats()
    });
  } catch (err) {
    console.error('[Admin Restore Error]:', err);
    return res.status(500).json({ success: false, error: 'Gagal memulihkan database: ' + err.message });
  }
});

// ── 6. Daftar Seluruh Branch Git Remote & Lokal ─────────────
router.get('/update/branches', (req, res) => {
  try {
    const gitDir = path.join(__dirname, '..');

    // 1. Ambil branch aktif saat ini
    let currentBranch = 'main';
    try {
      currentBranch = execSync('git rev-parse --abbrev-ref HEAD', { cwd: gitDir, encoding: 'utf8' }).trim();
    } catch (e) {}

    // 2. Fetch remote branches untuk sinkronisasi daftar terbaru
    try {
      execSync('git fetch --all --prune', { cwd: gitDir, timeout: 15000, stdio: 'pipe' });
    } catch (fErr) {}

    // 3. Ambil seluruh branch remote dari origin
    const branchSet = new Set();
    if (currentBranch) branchSet.add(currentBranch);

    try {
      const rawRemote = execSync('git branch -r --format="%(refname:short)"', { cwd: gitDir, encoding: 'utf8' });
      rawRemote
        .split('\n')
        .map(b => b.trim())
        .filter(b => b && !b.includes('HEAD'))
        .forEach(b => {
          const cleanName = b.replace(/^origin\//, '').trim();
          if (cleanName) branchSet.add(cleanName);
        });
    } catch (rErr) {}

    // Urutkan branch: prioritas branch saat ini dan 'main' di posisi paling atas
    const branches = Array.from(branchSet).sort((a, b) => {
      if (a === currentBranch) return -1;
      if (b === currentBranch) return 1;
      if (a === 'main') return -1;
      if (b === 'main') return 1;
      return a.localeCompare(b);
    });

    return res.json({
      success: true,
      currentBranch,
      branches
    });

  } catch (err) {
    console.error('[Admin Update Branches Error]:', err);
    return res.status(500).json({ success: false, error: 'Gagal mengambil daftar branch: ' + err.message });
  }
});


// ── 7. Cek Status Pembaruan Git OTA (Dukung Target Branch Dinamis) ──
router.get('/update/status', (req, res) => {
  try {
    const gitDir = path.join(__dirname, '..');

    // 1. Ambil branch aktif saat ini
    let currentBranch = 'main';
    try {
      currentBranch = execSync('git rev-parse --abbrev-ref HEAD', { cwd: gitDir, encoding: 'utf8' }).trim();
    } catch (bErr) {
      console.warn('[Admin Update] Gagal membaca branch:', bErr.message);
    }

    // Branch yang ingin diinspeksi (default: branch aktif)
    const targetBranch = (req.query.branch && typeof req.query.branch === 'string' && req.query.branch.trim())
      ? req.query.branch.trim()
      : currentBranch;

    const isSameBranch = targetBranch === currentBranch;

    // 2. Ambil info commit lokal saat ini (HEAD)
    let localHash = '-';
    let localFullHash = '-';
    let localMessage = '-';
    let localDate = '-';
    try {
      localHash = execSync('git rev-parse --short HEAD', { cwd: gitDir, encoding: 'utf8' }).trim();
      localFullHash = execSync('git rev-parse HEAD', { cwd: gitDir, encoding: 'utf8' }).trim();
      localMessage = execSync('git log -1 --pretty=%s', { cwd: gitDir, encoding: 'utf8' }).trim();
      localDate = execSync('git log -1 --pretty=%cd --date=relative', { cwd: gitDir, encoding: 'utf8' }).trim();
    } catch (lErr) {
      console.warn('[Admin Update] Gagal membaca commit lokal:', lErr.message);
    }

    // 3. Cek apakah working tree bersih
    let isClean = true;
    try {
      const porcelain = execSync('git status --porcelain', { cwd: gitDir, encoding: 'utf8' }).trim();
      isClean = porcelain.length === 0;
    } catch (cErr) {}

    // 4. Lakukan fetch dari origin untuk target branch (timeout 15 detik)
    let fetchError = null;
    let remoteHash = localHash;
    let remoteMessage = localMessage;
    let commitsBehind = 0;
    let commitsAhead = 0;
    let hasUpdate = false;

    try {
      execSync(`git fetch origin ${targetBranch}`, { cwd: gitDir, timeout: 15000, stdio: 'pipe' });

      const remoteRef = `origin/${targetBranch}`;
      remoteHash = execSync(`git rev-parse --short ${remoteRef}`, { cwd: gitDir, encoding: 'utf8' }).trim();
      remoteMessage = execSync(`git log -1 --pretty=%s ${remoteRef}`, { cwd: gitDir, encoding: 'utf8' }).trim();

      if (isSameBranch) {
        const behindStr = execSync(`git rev-list --count HEAD..${remoteRef}`, { cwd: gitDir, encoding: 'utf8' }).trim();
        commitsBehind = parseInt(behindStr, 10) || 0;

        const aheadStr = execSync(`git rev-list --count ${remoteRef}..HEAD`, { cwd: gitDir, encoding: 'utf8' }).trim();
        commitsAhead = parseInt(aheadStr, 10) || 0;

        hasUpdate = commitsBehind > 0;
      } else {
        // Target branch berbeda dari branch aktif lokal
        hasUpdate = true; // Perlu switch branch
        try {
          const behindStr = execSync(`git rev-list --count HEAD..${remoteRef}`, { cwd: gitDir, encoding: 'utf8' }).trim();
          commitsBehind = parseInt(behindStr, 10) || 0;
        } catch (e) {}
      }

    } catch (fErr) {
      fetchError = 'Gagal menghubungi GitHub repository (offline atau branch remote tidak ditemukan).';
    }

    return res.json({
      success: true,
      update: {
        currentBranch,
        targetBranch,
        isSameBranch,
        localHash,
        localFullHash,
        localMessage,
        localDate,
        remoteHash,
        remoteMessage,
        commitsBehind,
        commitsAhead,
        hasUpdate,
        isClean,
        fetchError
      }
    });

  } catch (err) {
    console.error('[Admin Update Status Error]:', err);
    return res.status(500).json({ success: false, error: 'Gagal memeriksa status pembaruan: ' + err.message });
  }
});

// ── 8. Terapkan Pembaruan Git Pull OTA / Beralih Branch & Muat Ulang ────
router.post('/update/apply', (req, res) => {
  try {
    const gitDir = path.join(__dirname, '..');
    const currentBranch = execSync('git rev-parse --abbrev-ref HEAD', { cwd: gitDir, encoding: 'utf8' }).trim();

    const { targetBranch } = req.body || {};
    const branch = (targetBranch && typeof targetBranch === 'string' && targetBranch.trim())
      ? targetBranch.trim()
      : currentBranch;

    let checkoutOutput = '';

    // Jika admin memilih branch yang berbeda dari branch aktif
    if (branch !== currentBranch) {
      console.log(`[OTA Updater] Beralih dari branch "${currentBranch}" ke "${branch}"...`);

      // Cek apakah branch sudah ada di lokal
      const localBranches = execSync('git branch --format="%(refname:short)"', { cwd: gitDir, encoding: 'utf8' })
        .split('\n')
        .map(s => s.trim())
        .filter(Boolean);

      if (localBranches.includes(branch)) {
        checkoutOutput = execSync(`git checkout ${branch}`, { cwd: gitDir, encoding: 'utf8', timeout: 30000 });
      } else {
        checkoutOutput = execSync(`git checkout -b ${branch} origin/${branch}`, { cwd: gitDir, encoding: 'utf8', timeout: 30000 });
      }
    }

    console.log(`[OTA Updater] Menarik pembaruan dari branch "${branch}"...`);

    // 1. Eksekusi git pull
    const pullOutput = execSync(`git pull origin ${branch}`, { cwd: gitDir, encoding: 'utf8', timeout: 60000 });
    console.log('[OTA Updater] Git pull output:\n', pullOutput);

    // 2. Baca commit baru setelah pull / checkout
    const newHash = execSync('git rev-parse --short HEAD', { cwd: gitDir, encoding: 'utf8' }).trim();
    const newMessage = execSync('git log -1 --pretty=%s', { cwd: gitDir, encoding: 'utf8' }).trim();
    const activeBranchAfter = execSync('git rev-parse --abbrev-ref HEAD', { cwd: gitDir, encoding: 'utf8' }).trim();

    // 3. Pasang dependency jika package.json terbarui
    let npmOutput = 'Dependencies up-to-date';
    try {
      npmOutput = execSync('npm install --omit=dev', { cwd: gitDir, encoding: 'utf8', timeout: 120000 });
    } catch (npmErr) {
      npmOutput = npmErr.message;
    }

    // 4. Balas ke browser admin terlebih dahulu sebelum server mati/reboot
    res.json({
      success: true,
      message: `Pembaruan berhasil diterapkan pada branch "${activeBranchAfter}" (${newHash})! Server sedang memuat ulang sistem...`,
      branch: activeBranchAfter,
      newHash,
      newMessage,
      checkoutLog: checkoutOutput,
      pullLog: pullOutput,
      npmLog: npmOutput
    });

    // 5. Jadwalkan restart otomatis proses Node.js
    setTimeout(() => {
      console.log('[OTA Updater] Memuat ulang proses server ArduiBlok sekarang...');
      try {
        const child = spawn(process.argv[0], process.argv.slice(1), {
          detached: true,
          stdio: 'inherit',
          cwd: gitDir
        });
        child.unref();
      } catch (spawnErr) {
        console.warn('[OTA Updater] Gagal auto-spawn child:', spawnErr.message);
      }
      process.exit(0);
    }, 1200);

  } catch (err) {
    console.error('[OTA Apply Error]:', err);
    return res.status(500).json({ success: false, error: 'Gagal menerapkan pembaruan: ' + err.message });
  }
});

// ── 7. Google Drive Auto-Backup (01:00 AM + Retry Tiap Jam) ──
router.get('/gdrive/status', (req, res) => {
  try {
    return res.json({ success: true, status: gdriveBackup.getStatus(req) });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

router.get('/gdrive/auth-url', (req, res) => {
  try {
    const data = gdriveBackup.createAuthUrl(req, req.adminUser && req.adminUser.email);
    return res.json({ success: true, url: data.url, redirectUri: data.redirectUri });
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

router.post('/gdrive/folder', (req, res) => {
  try {
    const { folderInput, enabled } = req.body || {};
    gdriveBackup.updateFolderSettings({ folderInput, enabled });
    return res.json({ success: true, status: gdriveBackup.getStatus(req) });
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

router.post('/gdrive/backup-now', async (req, res) => {
  try {
    const result = await gdriveBackup.uploadBackupToDrive(
      (req.adminUser && req.adminUser.username) || 'manual_admin'
    );
    return res.json({ success: true, result, status: gdriveBackup.getStatus(req) });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message, status: gdriveBackup.getStatus(req) });
  }
});

router.post('/gdrive/disconnect', (req, res) => {
  try {
    gdriveBackup.disconnect();
    return res.json({ success: true, status: gdriveBackup.getStatus(req) });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ── 8. Pembaca & Pengambil Program Cloud Seluruh User ─────────
router.get('/projects', (req, res) => {
  try {
    const userIdFilter = (req.query.userId || '').trim();
    const q = (req.query.q || '').trim().toLowerCase();
    let list = db.getAllProjectsWithOwners();
    if (userIdFilter) {
      list = list.filter(p => p.userId === userIdFilter);
    }
    if (q) {
      list = list.filter(p =>
        (p.name || '').toLowerCase().includes(q) ||
        (p.ownerUsername || '').toLowerCase().includes(q) ||
        (p.ownerEmail || '').toLowerCase().includes(q)
      );
    }
    return res.json({ success: true, total: list.length, projects: list });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal memuat proyek cloud user: ' + err.message });
  }
});

router.get('/projects/:id', (req, res) => {
  try {
    const proj = db.getAnyProjectById(req.params.id);
    if (!proj) {
      return res.status(404).json({ success: false, error: 'Proyek tidak ditemukan.' });
    }
    return res.json({ success: true, project: proj });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal memuat detail proyek: ' + err.message });
  }
});

// ── 9. Konfigurasi & Uji Provider Asisten AI ─────────────────
// Seluruh rute di bawah ini sudah dilindungi requireSuperAdmin di atas.
// API key tidak pernah dikembalikan ke klien maupun ditulis ke log.

// Bentuk konfigurasi AI yang aman dikirim ke klien (tanpa apiKey).
function publicAiConfig(rawSettings) {
  const s = rawSettings && typeof rawSettings === 'object' ? rawSettings : {};
  return {
    enabled: Boolean(s.enabled),
    protocol: s.protocol || 'openai',
    baseUrl: s.baseUrl || '',
    model: s.model || '',
    systemPrompt: s.systemPrompt || '',
    scope: s.scope === 'general' ? 'general' : 'coding',
    temperature: s.temperature,
    maxTokens: s.maxTokens,
    reasoningEffort: s.reasoningEffort || '',
    hasApiKey: Boolean(s.apiKey),
    apiKeyMasked: aiProvider.maskApiKey(s.apiKey || ''),
    updatedAt: s.updatedAt || null,
    updatedBy: s.updatedBy || null
  };
}

// Apakah Base URL privat/LAN diizinkan (mis. Ollama di jaringan lokal).
function aiAllowPrivateHosts() {
  return process.env.AI_ALLOW_PRIVATE_HOSTS === 'true' || process.env.AI_ALLOW_PRIVATE_HOSTS === '1';
}

// Resolusi pengaturan untuk daftar model / uji koneksi: konfigurasi tersimpan
// ditimpa hanya oleh field yang benar-benar dikirim dan tidak kosong.
function resolveAiTestSettings(body) {
  const current = db.getAiSettings();
  const overrides = {};
  if (body && typeof body.protocol === 'string' && body.protocol.trim()) overrides.protocol = body.protocol.trim();
  if (body && typeof body.baseUrl === 'string' && body.baseUrl.trim()) overrides.baseUrl = body.baseUrl.trim();
  if (body && typeof body.apiKey === 'string' && body.apiKey.trim()) overrides.apiKey = body.apiKey.trim();
  if (body && typeof body.model === 'string' && body.model.trim()) overrides.model = body.model.trim();
  return aiProvider.normalizeSettings({ ...current, ...overrides });
}

// Pemetaan error provider AI ke status HTTP yang sesuai.
// generic=true menyembunyikan detail provider (dipakai rute uji koneksi).
function sendAiProviderError(res, err, generic) {
  const code = err && err.code;
  const detail = err && err.message ? String(err.message) : '';
  const message = generic ? '' : detail;

  if (code === 'INVALID_URL' || code === 'UNSAFE_URL') {
    return res.status(400).json({ success: false, error: message || 'Base URL tidak valid atau tidak diizinkan.' });
  }
  if (code === 'PROVIDER_TIMEOUT') {
    return res.status(504).json({ success: false, error: message || 'Provider AI timeout saat dihubungi.' });
  }
  if (code === 'PROVIDER_HTTP') {
    return res.status(502).json({ success: false, error: message || 'Provider AI menolak permintaan. Periksa model dan API key.' });
  }
  if (code === 'PROVIDER_NETWORK') {
    return res.status(502).json({ success: false, error: message || 'Tidak dapat terhubung ke provider AI.' });
  }
  return res.status(500).json({ success: false, error: message || 'Gagal menghubungi provider AI.' });
}

router.get('/ai/config', (req, res) => {
  try {
    return res.json({ success: true, config: publicAiConfig(db.getAiSettings()) });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal membaca konfigurasi AI: ' + err.message });
  }
});

router.put('/ai/config', async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const current = db.getAiSettings();

    // Tentukan API key baru: clearApiKey menang, lalu apiKey baru, jika tidak pertahankan yang lama.
    let nextApiKey = current.apiKey || '';
    let apiKeyChanged = false;
    if (body.clearApiKey === true) {
      nextApiKey = '';
      apiKeyChanged = true;
    } else if (typeof body.apiKey === 'string' && body.apiKey.trim()) {
      nextApiKey = body.apiKey.trim();
      apiKeyChanged = true;
    }

    const candidate = aiProvider.normalizeSettings({ ...current, ...body, apiKey: nextApiKey });

    if (candidate.baseUrl) {
      try {
        await aiProvider.validateBaseUrl(candidate.baseUrl, { allowPrivate: aiAllowPrivateHosts() });
      } catch (err) {
        return res.status(400).json({ success: false, error: 'Base URL tidak valid atau tidak diizinkan: ' + err.message });
      }
    }

    if (candidate.enabled && (!candidate.baseUrl || !candidate.model)) {
      return res.status(400).json({ success: false, error: 'Aktifkan AI membutuhkan Base URL dan Model.' });
    }

    db.setAiSettings({
      enabled: candidate.enabled,
      protocol: candidate.protocol,
      baseUrl: candidate.baseUrl,
      model: candidate.model,
      systemPrompt: candidate.systemPrompt.slice(0, 4000),
      scope: candidate.scope,
      temperature: candidate.temperature,
      maxTokens: candidate.maxTokens,
      reasoningEffort: candidate.reasoningEffort,
      ...(apiKeyChanged ? { apiKey: nextApiKey } : {}),
      updatedAt: new Date().toISOString(),
      updatedBy: req.adminUser.username || req.adminUser.email
    });

    aiLog.add({
      level: 'info',
      source: 'config',
      message: `Konfigurasi AI diperbarui (protocol=${candidate.protocol}, model=${candidate.model}, scope=${candidate.scope}, enabled=${candidate.enabled}, reasoningEffort=${candidate.reasoningEffort || '-'})`,
      user: req.adminUser && req.adminUser.username
    });

    return res.json({ success: true, config: publicAiConfig(db.getAiSettings()) });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal menyimpan konfigurasi AI: ' + err.message });
  }
});

router.post('/ai/models', async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const settings = resolveAiTestSettings(body);

    try {
      await aiProvider.validateBaseUrl(settings.baseUrl, { allowPrivate: aiAllowPrivateHosts() });
    } catch (err) {
      aiLog.add({
        level: 'error',
        source: 'models',
        message: err && err.message,
        code: err && err.code,
        status: err && err.status,
        user: req.adminUser && req.adminUser.username
      });
      return res.status(400).json({ success: false, error: 'Base URL tidak valid atau tidak diizinkan: ' + err.message });
    }

    const models = await aiProvider.listModels(settings);
    aiLog.add({
      level: 'info',
      source: 'models',
      message: `Daftar model dimuat (${models.length} model, protocol=${settings.protocol})`,
      user: req.adminUser && req.adminUser.username
    });
    return res.json({ success: true, models });
  } catch (err) {
    aiLog.add({
      level: 'error',
      source: 'models',
      message: err && err.message,
      code: err && err.code,
      status: err && err.status,
      user: req.adminUser && req.adminUser.username
    });
    return sendAiProviderError(res, err, false);
  }
});

router.post('/ai/test', async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const settings = resolveAiTestSettings(body);

    try {
      await aiProvider.validateBaseUrl(settings.baseUrl, { allowPrivate: aiAllowPrivateHosts() });
    } catch (err) {
      aiLog.add({
        level: 'error',
        source: 'test',
        message: err && err.message,
        code: err && err.code,
        status: err && err.status,
        user: req.adminUser && req.adminUser.username
      });
      return res.status(400).json({ success: false, error: 'Base URL tidak valid atau tidak diizinkan: ' + err.message });
    }

    const started = Date.now();
    const result = await aiProvider.completeChat(
      settings,
      [{ role: 'user', content: 'Balas dengan satu kata: OK' }],
      { timeoutMs: 30000 }
    );

    const latencyMs = Date.now() - started;
    aiLog.add({
      level: 'info',
      source: 'test',
      message: `Tes koneksi berhasil (${latencyMs} ms, model=${settings.model})`,
      user: req.adminUser && req.adminUser.username
    });

    return res.json({
      success: true,
      reply: String((result && result.text) || '').slice(0, 500),
      latencyMs,
      model: settings.model
    });
  } catch (err) {
    aiLog.add({
      level: 'error',
      source: 'test',
      message: err && err.message,
      code: err && err.code,
      status: err && err.status,
      user: req.adminUser && req.adminUser.username
    });
    return sendAiProviderError(res, err, true);
  }
});

router.delete('/ai/config/key', (req, res) => {
  try {
    db.clearAiApiKey();
    return res.json({ success: true, config: publicAiConfig(db.getAiSettings()) });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal menghapus API key AI: ' + err.message });
  }
});

// Log error AI terbaru (in-memory, maksimal 10 entri terbaru, tanpa rahasia).
router.get('/ai/logs', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ success: true, logs: aiLog.recent(10) });
});

// Diagnostik AI: kondisi server, runtime, konfigurasi publik, resolusi DNS Base URL,
// dan 5 log terbaru. API key tidak pernah ikut dikembalikan (memakai publicAiConfig).
router.get('/ai/diagnostics', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const settings = db.getAiSettings();

    // Resolusi hostname Base URL dengan batas waktu 5 detik.
    let dnsResult = { ok: false, host: '', addresses: [], error: 'BASE_URL_KOSONG' };
    let parsedUrl = null;
    try {
      parsedUrl = new URL(String(settings.baseUrl || ''));
    } catch (e) {
      parsedUrl = null;
    }

    if (parsedUrl && (parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:')) {
      const host = parsedUrl.hostname;
      let timer = null;
      try {
        const lookup = dns.promises.lookup(host, { all: true });
        // Cegah unhandled rejection bila timeout menang lebih dulu.
        lookup.catch(() => {});
        const timeout = new Promise((resolve, reject) => {
          timer = setTimeout(() => {
            const err = new Error('Resolusi DNS melebihi 5 detik.');
            err.code = 'DNS_TIMEOUT';
            reject(err);
          }, 5000);
        });
        const records = await Promise.race([lookup, timeout]);
        const addresses = (Array.isArray(records) ? records : [])
          .map((record) => String((record && record.address) || '').replace(/^\[|\]$/g, ''))
          .filter(Boolean)
          .slice(0, 6);
        dnsResult = { ok: true, host, addresses };
      } catch (err) {
        dnsResult = { ok: false, host, addresses: [], error: (err && err.code) || 'DNS_ERROR' };
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    return res.json({
      success: true,
      diagnostics: {
        server: {
          node: process.version,
          platform: process.platform,
          arch: process.arch,
          uptimeSec: Math.round(process.uptime()),
          totalMemMB: Math.round(os.totalmem() / 1048576),
          freeMemMB: Math.round(os.freemem() / 1048576)
        },
        runtime: {
          fetch: typeof fetch === 'function',
          features: { contextBudget: true, contextRetry: true }
        },
        config: publicAiConfig(settings),
        dns: dnsResult,
        logs: aiLog.recent(5)
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal menjalankan diagnostik AI: ' + err.message });
  }
});

// Pemakaian AI: entri metadata terbaru (tanpa isi pesan/kode) + ringkasan angka.
// `limit` dibatasi 10..200 (default 100); tidak pernah memuat API key.
router.get('/ai/usage', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const parsed = parseInt(req.query.limit, 10);
    const limit = Number.isFinite(parsed) ? Math.min(200, Math.max(10, parsed)) : 100;
    const entries = aiLog.recent(limit);

    const users = new Set();
    let errors = 0;
    let warnings = 0;
    let chats = 0;
    for (const entry of entries) {
      if (!entry) continue;
      if (entry.level === 'error') errors += 1;
      if (entry.level === 'warning') warnings += 1;
      if (entry.source === 'chat') chats += 1;
      if (entry.user) users.add(entry.user);
    }

    return res.json({
      success: true,
      entries,
      stats: {
        total: entries.length,
        errors,
        warnings,
        users: users.size,
        chats
      },
      maxEntries: aiLog.MAX_ENTRIES,
      generatedAt: new Date().toISOString()
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal membaca pemakaian AI: ' + err.message });
  }
});

router.use('/attendance', requireSuperAdmin, createAdminAttendanceRouter());

// ── 8b. Manajemen SKILL.md Asisten AI ────────────────────────
router.get('/ai/skills', requireSuperAdmin, (req, res) => {
  try {
    return res.json({ success: true, skills: aiSkills.listSkills() });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal memuat daftar skill: ' + err.message });
  }
});

router.get('/ai/skills/:slug', requireSuperAdmin, (req, res) => {
  try {
    const skill = aiSkills.getSkill(req.params.slug);
    if (!skill) {
      return res.status(404).json({ success: false, error: 'Skill tidak ditemukan.' });
    }
    return res.json({ success: true, skill });
  } catch (err) {
    const status = err && err.code === 'INVALID_SLUG' ? 400 : 500;
    return res.status(status).json({ success: false, error: err.message });
  }
});

router.post('/ai/skills', requireSuperAdmin, (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const slug = aiSkills.slugify(body.slug || body.name || '');
    if (!slug) {
      return res.status(400).json({ success: false, error: 'Nama/slug skill wajib diisi.' });
    }
    const saved = aiSkills.saveSkill(slug, body);
    return res.json({ success: true, skill: saved, skills: aiSkills.listSkills() });
  } catch (err) {
    const code = err && err.code;
    const status = (code === 'INVALID_SLUG' || code === 'TOO_LARGE' || code === 'LIMIT_REACHED') ? 400 : 500;
    return res.status(status).json({ success: false, error: err.message });
  }
});

router.post('/ai/skills/:slug/toggle', requireSuperAdmin, (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const updated = aiSkills.toggleSkill(req.params.slug, Boolean(body.enabled));
    if (!updated) {
      return res.status(404).json({ success: false, error: 'Skill tidak ditemukan.' });
    }
    return res.json({ success: true, skill: updated, skills: aiSkills.listSkills() });
  } catch (err) {
    const status = err && err.code === 'INVALID_SLUG' ? 400 : 500;
    return res.status(status).json({ success: false, error: err.message });
  }
});

router.delete('/ai/skills/:slug', requireSuperAdmin, (req, res) => {
  try {
    const removed = aiSkills.deleteSkill(req.params.slug);
    if (!removed) {
      return res.status(404).json({ success: false, error: 'Skill tidak ditemukan.' });
    }
    return res.json({ success: true, skills: aiSkills.listSkills() });
  } catch (err) {
    const status = err && err.code === 'INVALID_SLUG' ? 400 : 500;
    return res.status(status).json({ success: false, error: err.message });
  }
});

// ── 9. Restart Service Node.js (systemctl restart arduiblok) ─
router.post('/restart', requireSuperAdmin, (req, res) => {
  res.json({
    success: true,
    message: 'Perintah restart service arduiblok dikirim. Server akan aktif kembali dalam beberapa detik...'
  });

  setTimeout(() => {
    console.log('[Admin Restart] Memulai ulang service arduiblok...');
    try {
      const cmd = process.getuid && process.getuid() === 0
        ? 'systemctl restart arduiblok'
        : 'sudo -n systemctl restart arduiblok || systemctl restart arduiblok';
      execSync(cmd, { stdio: 'ignore', timeout: 8000 });
    } catch (e) {
      console.warn('[Admin Restart] systemctl fallback ke process.exit(0):', e.message);
      process.exit(0);
    }
  }, 500);
});

module.exports = {
  router,
  isSuperAdmin
};
