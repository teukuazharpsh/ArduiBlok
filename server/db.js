/**
 * ArduiBlok — Database Manager (server/db.js)
 * Lightweight, robust, persistent file-based JSON database with atomic writes.
 */

const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

// Memory cache
let dbData = {
  users: [],
  otps: [],
  projects: [],
  settings: {}
};

// Ensure data directory exists
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Load or initialize DB file
function loadDatabase() {
  try {
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      dbData.users = Array.isArray(parsed.users) ? parsed.users : [];
      dbData.otps = Array.isArray(parsed.otps) ? parsed.otps : [];
      dbData.projects = Array.isArray(parsed.projects) ? parsed.projects : [];
      dbData.settings = (parsed.settings && typeof parsed.settings === 'object' && !Array.isArray(parsed.settings))
        ? parsed.settings
        : {};
    } else {
      saveDatabaseSync();
    }
  } catch (err) {
    console.error('[DB] Gagal memuat db.json, menginisialisasi ulang:', err.message);
    dbData = { users: [], otps: [], projects: [], settings: {} };
    saveDatabaseSync();
  }
}

// Atomic file save (write to tmp then rename)
function saveDatabaseSync() {
  try {
    const tmpFile = DB_FILE + '.tmp';
    fs.writeFileSync(tmpFile, JSON.stringify(dbData, null, 2), 'utf8');
    fs.renameSync(tmpFile, DB_FILE);
  } catch (err) {
    console.error('[DB] Gagal menyimpan data ke db.json:', err.message);
  }
}

let saveTimeout = null;
function debouncedSave(delayMs = 2000) {
  if (saveTimeout) clearTimeout(saveTimeout);
  saveTimeout = setTimeout(() => {
    saveDatabaseSync();
    saveTimeout = null;
  }, delayMs);
}

// Inisialisasi awal
loadDatabase();

// ── User Operations ──────────────────────────────────────────

function getUserById(id) {
  return dbData.users.find(u => u.id === id) || null;
}

function getUserByEmail(email) {
  if (!email) return null;
  const normalized = email.trim().toLowerCase();
  return dbData.users.find(u => u.email.toLowerCase() === normalized) || null;
}

function getUserByUsername(username) {
  if (!username) return null;
  const normalized = username.trim().toLowerCase();
  return dbData.users.find(u => u.username.toLowerCase() === normalized) || null;
}

function getUserByIdentifier(identifier) {
  if (!identifier) return null;
  const normalized = identifier.trim().toLowerCase();
  return dbData.users.find(u => 
    u.email.toLowerCase() === normalized || 
    u.username.toLowerCase() === normalized
  ) || null;
}

function createUser({ username, email, passwordHash, isVerified = false }) {
  const newUser = {
    id: uuidv4(),
    username: username.trim(),
    email: email.trim().toLowerCase(),
    passwordHash: passwordHash,
    isVerified: !!isVerified,
    createdAt: new Date().toISOString(),
    verifiedAt: isVerified ? new Date().toISOString() : null
  };
  dbData.users.push(newUser);
  saveDatabaseSync();
  return newUser;
}

function verifyUser(userId) {
  const user = dbData.users.find(u => u.id === userId);
  if (user) {
    user.isVerified = true;
    user.verifiedAt = new Date().toISOString();
    saveDatabaseSync();
    return user;
  }
  return null;
}

function updateUserPassword(userId, newPasswordHash) {
  const user = dbData.users.find(u => u.id === userId);
  if (user) {
    user.passwordHash = newPasswordHash;
    user.updatedAt = new Date().toISOString();
    saveDatabaseSync();
    return true;
  }
  return false;
}

function updateUserUsername(userId, newUsername) {
  const user = dbData.users.find(u => u.id === userId);
  if (!user) return { ok: false, reason: 'not_found' };
  const clean = String(newUsername || '').trim();
  const normalized = clean.toLowerCase();
  const conflict = dbData.users.find(
    u => u.id !== userId && u.username && u.username.toLowerCase() === normalized
  );
  if (conflict) return { ok: false, reason: 'taken' };
  user.username = clean;
  user.updatedAt = new Date().toISOString();
  saveDatabaseSync();
  return { ok: true, user };
}

function updateUserAvatar(userId, avatarUrl) {
  const user = dbData.users.find(u => u.id === userId);
  if (!user) return null;
  user.avatarUrl = avatarUrl ? String(avatarUrl) : '';
  user.updatedAt = new Date().toISOString();
  saveDatabaseSync();
  return user;
}

// Tandai panduan AI sudah pernah dilihat pengguna (sekali saja, idempotent).
function markAiGuideSeen(userId) {
  const user = dbData.users.find(u => u.id === userId);
  if (!user) return false;
  if (!user.aiGuideSeenAt) {
    user.aiGuideSeenAt = new Date().toISOString();
    saveDatabaseSync();
  }
  return true;
}

// ── OTP Operations ───────────────────────────────────────────

// purpose: 'verify' (verifikasi email pendaftaran) | 'reset' (lupa password)
function saveOtp({ email, otpCode, expiresAtMs, purpose = 'verify' }) {
  const normalizedEmail = email.trim().toLowerCase();
  // Hapus kode lama untuk email ini pada purpose yang sama (kode lain tidak terhapus)
  dbData.otps = dbData.otps.filter(o => o.email !== normalizedEmail || (o.purpose || 'verify') !== purpose);

  const otpEntry = {
    id: uuidv4(),
    email: normalizedEmail,
    code: String(otpCode).trim(),
    purpose: purpose,
    createdAt: Date.now(),
    expiresAt: Date.now() + (expiresAtMs || 10 * 60 * 1000), // Default 10 menit
    attempts: 0
  };

  dbData.otps.push(otpEntry);
  saveDatabaseSync();
  return otpEntry;
}

function getLatestOtp(email, purpose = 'verify') {
  if (!email) return null;
  const normalized = email.trim().toLowerCase();
  // Ambil yang paling baru untuk purpose yang diminta
  const matches = dbData.otps.filter(o => o.email === normalized && (o.purpose || 'verify') === purpose);
  if (matches.length === 0) return null;
  return matches[matches.length - 1];
}

function incrementOtpAttempts(email, purpose = 'verify') {
  const otp = getLatestOtp(email, purpose);
  if (otp) {
    otp.attempts = (otp.attempts || 0) + 1;
    saveDatabaseSync();
    return otp.attempts;
  }
  return 0;
}

// Hitung jumlah kode yang dibuat dalam jendela waktu terakhir (untuk rate-limit)
function countRecentOtps(email, purpose, windowMs = 10 * 60 * 1000) {
  if (!email) return 0;
  const normalized = email.trim().toLowerCase();
  const now = Date.now();
  return dbData.otps.filter(o =>
    o.email === normalized &&
    (o.purpose || 'verify') === purpose &&
    (now - (o.createdAt || 0)) < windowMs
  ).length;
}

// Hapus kode: tanpa purpose = semua kode email ini; dengan purpose = hanya tujuan tersebut
function deleteOtpsForEmail(email, purpose) {
  if (!email) return;
  const normalized = email.trim().toLowerCase();
  if (!purpose) {
    dbData.otps = dbData.otps.filter(o => o.email !== normalized);
  } else {
    dbData.otps = dbData.otps.filter(o => !(o.email === normalized && (o.purpose || 'verify') === purpose));
  }
  saveDatabaseSync();
}

function cleanupExpiredOtps() {
  const now = Date.now();
  const initialCount = dbData.otps.length;
  dbData.otps = dbData.otps.filter(o => o.expiresAt > now);
  if (dbData.otps.length !== initialCount) {
    saveDatabaseSync();
  }
}

// Bersihkan OTP kedaluwarsa setiap 15 menit (unref agar tidak mengunci proses exit)
const cleanupInterval = setInterval(cleanupExpiredOtps, 15 * 60 * 1000);
if (cleanupInterval && typeof cleanupInterval.unref === 'function') {
  cleanupInterval.unref();
}

// ── Online & Activity Tracking Operations ────────────────────

const ONLINE_THRESHOLD_MS = 2 * 60 * 1000; // 2 menit

function updateUserLastActive(userId) {
  if (!userId) return false;
  const user = dbData.users.find(u => u.id === userId);
  if (user) {
    user.lastActiveAt = new Date().toISOString();
    debouncedSave(2000);
    return true;
  }
  return false;
}

function setUserOffline(userId) {
  if (!userId) return false;
  const user = dbData.users.find(u => u.id === userId);
  if (user) {
    user.lastActiveAt = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    saveDatabaseSync();
    return true;
  }
  return false;
}

// ── Admin & Backup Operations ──────────────────────────────────

function getAllUsers() {
  const now = Date.now();
  return (dbData.users || []).map(u => {
    const lastActiveMs = u.lastActiveAt ? new Date(u.lastActiveAt).getTime() : 0;
    const isOnline = lastActiveMs > 0 && (now - lastActiveMs < ONLINE_THRESHOLD_MS);
    return {
      id: u.id,
      username: u.username,
      email: u.email,
      isVerified: !!u.isVerified,
      createdAt: u.createdAt,
      lastActiveAt: u.lastActiveAt || null,
      isOnline: isOnline
    };
  });
}

function deleteUser(id) {
  if (!id) return false;
  const initialCount = dbData.users.length;
  dbData.users = dbData.users.filter(u => u.id !== id);
  if (dbData.users.length !== initialCount) {
    saveDatabaseSync();
    return true;
  }
  return false;
}

function getRawDatabaseData() {
  return JSON.parse(JSON.stringify(dbData));
}

// ── User Project Cloud Operations ────────────────────────────

function getUserProjects(userId) {
  if (!userId) return [];
  if (!Array.isArray(dbData.projects)) dbData.projects = [];
  return dbData.projects
    .filter(p => p.userId === userId)
    .map(p => ({
      id: p.id,
      name: p.name || 'Proyek Tanpa Judul',
      board: p.board || 'arduino_uno',
      mode: (p.xml && (p.xml.indexOf('data-mode="text"') !== -1 || (p.xml.indexOf('<block') === -1 && p.cppCode))) ? 'text' : 'block',
      createdAt: p.createdAt,
      updatedAt: p.updatedAt
    }))
    .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
}

function getProjectById(userId, projectId) {
  if (!userId || !projectId) return null;
  if (!Array.isArray(dbData.projects)) dbData.projects = [];
  const proj = dbData.projects.find(p => p.id === projectId && p.userId === userId);
  return proj ? JSON.parse(JSON.stringify(proj)) : null;
}

function getAllProjectsWithOwners() {
  if (!Array.isArray(dbData.projects)) dbData.projects = [];
  const usersById = new Map();
  for (const u of (dbData.users || [])) {
    usersById.set(u.id, u);
  }
  return dbData.projects
    .map(p => {
      const owner = usersById.get(p.userId);
      const isText = Boolean(p.xml && (p.xml.indexOf('data-mode="text"') !== -1 || (p.xml.indexOf('<block') === -1 && p.cppCode)));
      return {
        id: p.id,
        userId: p.userId,
        ownerUsername: owner ? owner.username : '(Terhapus)',
        ownerEmail: owner ? owner.email : '-',
        name: p.name || 'Proyek Tanpa Judul',
        board: p.board || 'arduino_uno',
        mode: isText ? 'text' : 'block',
        hasCpp: Boolean(p.cppCode && p.cppCode.trim()),
        createdAt: p.createdAt,
        updatedAt: p.updatedAt
      };
    })
    .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
}

function getAnyProjectById(projectId) {
  if (!projectId) return null;
  if (!Array.isArray(dbData.projects)) dbData.projects = [];
  const proj = dbData.projects.find(p => p.id === projectId);
  if (!proj) return null;
  const owner = (dbData.users || []).find(u => u.id === proj.userId);
  const copy = JSON.parse(JSON.stringify(proj));
  copy.ownerUsername = owner ? owner.username : '(Terhapus)';
  copy.ownerEmail = owner ? owner.email : '-';
  copy.mode = (copy.xml && (copy.xml.indexOf('data-mode="text"') !== -1 || (copy.xml.indexOf('<block') === -1 && copy.cppCode))) ? 'text' : 'block';
  return copy;
}

function saveProject(userId, { id, name, board, xml, cppCode }) {
  if (!userId) throw new Error('Pengguna tidak valid.');
  if (!Array.isArray(dbData.projects)) dbData.projects = [];

  const nowIso = new Date().toISOString();
  const cleanName = String(name || 'Proyek Tanpa Judul').trim();
  const cleanBoard = String(board || 'arduino_uno').trim();

  if (id) {
    const existing = dbData.projects.find(p => p.id === id && p.userId === userId);
    if (existing) {
      existing.name = cleanName;
      existing.board = cleanBoard;
      if (xml !== undefined) existing.xml = xml;
      if (cppCode !== undefined) existing.cppCode = cppCode;
      existing.updatedAt = nowIso;
      saveDatabaseSync();
      return existing;
    }
  }

  // Proyek Baru
  const newProj = {
    id: id || uuidv4(),
    userId: userId,
    name: cleanName,
    board: cleanBoard,
    xml: xml || '',
    cppCode: cppCode || '',
    createdAt: nowIso,
    updatedAt: nowIso
  };

  dbData.projects.push(newProj);
  saveDatabaseSync();
  return newProj;
}

function deleteProject(userId, projectId) {
  if (!userId || !projectId) return false;
  if (!Array.isArray(dbData.projects)) dbData.projects = [];
  const initialLen = dbData.projects.length;
  dbData.projects = dbData.projects.filter(p => !(p.id === projectId && p.userId === userId));
  if (dbData.projects.length !== initialLen) {
    saveDatabaseSync();
    return true;
  }
  return false;
}

function restoreDatabase(incomingData) {
  if (!incomingData || typeof incomingData !== 'object') {
    throw new Error('Format data backup tidak valid (harus objek JSON).');
  }
  if (!Array.isArray(incomingData.users)) {
    throw new Error('Format data backup tidak memiliki array "users" yang valid.');
  }

  // Konfigurasi server (mis. settings.ai) TIDAK ikut dipulihkan dari file backup.
  // Backup sengaja tidak memuat API key, sehingga menimpanya akan menghapus
  // konfigurasi AI yang sedang aktif di server ini.
  const preservedSettings = (dbData && dbData.settings && typeof dbData.settings === 'object')
    ? dbData.settings
    : {};

  dbData = {
    users: incomingData.users,
    otps: Array.isArray(incomingData.otps) ? incomingData.otps : [],
    projects: Array.isArray(incomingData.projects) ? incomingData.projects : [],
    settings: preservedSettings
  };

  saveDatabaseSync();
  return {
    totalUsers: dbData.users.length,
    totalOtps: dbData.otps.length,
    totalProjects: dbData.projects.length
  };
}

function getDbStats() {
  let fileSize = 0;
  let lastModified = null;
  try {
    if (fs.existsSync(DB_FILE)) {
      const stats = fs.statSync(DB_FILE);
      fileSize = stats.size;
      lastModified = stats.mtime;
    }
  } catch (e) {}

  const now = Date.now();
  const total = dbData.users.length;
  const verified = dbData.users.filter(u => u.isVerified).length;
  const unverified = total - verified;
  const online = dbData.users.filter(u => {
    if (!u.lastActiveAt) return false;
    return (now - new Date(u.lastActiveAt).getTime()) < ONLINE_THRESHOLD_MS;
  }).length;

  return {
    totalUsers: total,
    onlineUsers: online,
    verifiedUsers: verified,
    unverifiedUsers: unverified,
    totalProjects: (dbData.projects || []).length,
    dbSizeBytes: fileSize,
    lastModified: lastModified
  };
}

// ── Application Settings (Konfigurasi Provider AI) ───────────
// Disimpan di dbData.settings.ai agar dapat diubah dari Panel Admin
// tanpa restart server. File db.json berada di server/data/ (gitignored).
const AI_SETTINGS_DEFAULTS = {
  enabled: false,
  protocol: 'openai',
  baseUrl: '',
  apiKey: '',
  model: '',
  systemPrompt: '',
  // Lingkup asisten: 'coding' = hanya Arduino/elektronika/pemrograman,
  // 'general' = topik bebas. Bawaan 'coding' agar aman tanpa konfigurasi.
  scope: 'coding',
  temperature: 0.7,
  maxTokens: 1024,
  // Reasoning effort: '' = tidak dikirim; 'none' | 'low' | 'medium' | 'high'.
  reasoningEffort: '',
  updatedAt: null,
  updatedBy: null
};

function getAiSettings() {
  const stored = (dbData.settings && dbData.settings.ai && typeof dbData.settings.ai === 'object')
    ? dbData.settings.ai
    : {};
  return JSON.parse(JSON.stringify(Object.assign({}, AI_SETTINGS_DEFAULTS, stored)));
}

function setAiSettings(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return getAiSettings();
  }
  if (!dbData.settings || typeof dbData.settings !== 'object') dbData.settings = {};
  const current = (dbData.settings.ai && typeof dbData.settings.ai === 'object')
    ? dbData.settings.ai
    : {};
  dbData.settings.ai = Object.assign({}, current, patch);
  saveDatabaseSync();
  return getAiSettings();
}

function clearAiApiKey() {
  if (!dbData.settings || !dbData.settings.ai) return false;
  delete dbData.settings.ai.apiKey;
  dbData.settings.ai.updatedAt = new Date().toISOString();
  saveDatabaseSync();
  return true;
}

module.exports = {
  getUserById,
  getUserByEmail,
  getUserByUsername,
  getUserByIdentifier,
  createUser,
  verifyUser,
  updateUserPassword,
  updateUserUsername,
  updateUserAvatar,
  markAiGuideSeen,
  saveOtp,
  getLatestOtp,
  incrementOtpAttempts,
  countRecentOtps,
  deleteOtpsForEmail,
  cleanupExpiredOtps,
  updateUserLastActive,
  setUserOffline,
  getAllUsers,
  deleteUser,
  getRawDatabaseData,
  restoreDatabase,
  getDbStats,
  getUserProjects,
  getProjectById,
  getAllProjectsWithOwners,
  getAnyProjectById,
  saveProject,
  deleteProject,
  getAiSettings,
  setAiSettings,
  clearAiApiKey,
  AI_SETTINGS_DEFAULTS
};
