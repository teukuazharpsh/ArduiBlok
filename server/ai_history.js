/**
 * ArduiBlok — Arsip Riwayat Chat AI (server/ai_history.js)
 * Penyimpanan append-only: satu file JSONL per pengguna di server/data/ai_chats/.
 * Privasi: isi percakapan hanya tersimpan di server dan dibaca oleh rute milik penggunanya.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BASE_DIR = path.join(__dirname, 'data', 'ai_chats');

const MAX_MESSAGES_PER_SESSION = 300;
const MAX_SESSIONS_PER_USER = 30;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_BYTES = 500 * 1024 * 1024;
const MAX_CONTENT_CHARS = 8000;

const ID_PATTERN = /^[A-Za-z0-9_-]{6,64}$/;
const CACHE_MAX_ENTRIES = 5;
const TOTAL_BYTES_TTL_MS = 60 * 1000;
// Pindai ulang total ukuran sebelum menulis hanya bila sudah mendekati batas.
const TOTAL_BYTES_WARN_RATIO = 0.95;
const TITLE_MAX_CHARS = 60;
const DEFAULT_TITLE = 'Percakapan baru';
const COMPACT_TARGET_RATIO = 0.8;

// ── Direktori & Validasi ──────────────────────────────────────
let dirReady = false;

function ensureDir() {
  if (dirReady) return;
  fs.mkdirSync(BASE_DIR, { recursive: true, mode: 0o700 });
  dirReady = true;
}

function assertId(value, label) {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    const err = new Error(`${label} tidak valid.`);
    err.code = 'INVALID_ID';
    throw err;
  }
  return value;
}

function userFile(userId) {
  return path.join(BASE_DIR, userId + '.jsonl');
}

// ── Format Baris ─────────────────────────────────────────────
function isValidRecord(rec) {
  return Boolean(
    rec &&
      typeof rec === 'object' &&
      !Array.isArray(rec) &&
      typeof rec.s === 'string' &&
      ID_PATTERN.test(rec.s) &&
      (rec.r === 'user' || rec.r === 'assistant') &&
      typeof rec.c === 'string' &&
      typeof rec.t === 'string'
  );
}

// Normalisasi ke bentuk baris yang dikenal saja (field asing dibuang)
function normalizeRecord(rec) {
  const out = { s: rec.s, r: rec.r, c: rec.c, t: rec.t };
  if (rec.p === true) out.p = true;
  return out;
}

function serializeRecord(rec) {
  return JSON.stringify(normalizeRecord(rec)) + '\n';
}

function timestampOf(rec) {
  const parsed = Date.parse(rec && rec.t);
  return Number.isNaN(parsed) ? 0 : parsed;
}

// ── Cache LRU Hasil Parsing per Pengguna ──────────────────────
const recordCache = new Map();

function cacheGet(userId) {
  const entry = recordCache.get(userId);
  if (!entry) return null;
  // Segarkan urutan LRU: entri yang baru dipakai dipindah ke akhir
  recordCache.delete(userId);
  recordCache.set(userId, entry);
  return entry;
}

function cacheSet(userId, entry) {
  if (recordCache.has(userId)) recordCache.delete(userId);
  recordCache.set(userId, entry);
  while (recordCache.size > CACHE_MAX_ENTRIES) {
    const oldest = recordCache.keys().next().value;
    recordCache.delete(oldest);
  }
}

// ── Baca / Tulis File ────────────────────────────────────────
function readRecords(userId) {
  assertId(userId, 'userId');
  ensureDir();
  const file = userFile(userId);

  let stat;
  try {
    stat = fs.statSync(file);
  } catch (err) {
    if (err.code === 'ENOENT') {
      recordCache.delete(userId);
      return [];
    }
    throw err;
  }

  const cached = cacheGet(userId);
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) {
    return cached.records;
  }

  let raw = '';
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') {
      recordCache.delete(userId);
      return [];
    }
    throw err;
  }

  const records = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      continue; // baris korup dilewati diam-diam
    }
    if (isValidRecord(parsed)) records.push(normalizeRecord(parsed));
  }

  cacheSet(userId, { records, mtimeMs: stat.mtimeMs, size: stat.size });
  return records;
}

function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch (err) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      // sibuk menunggu sebagai cadangan
    }
  }
}

// Di Windows (terutama folder OneDrive) rename bisa gagal sesaat karena file terkunci
function renameWithRetry(from, to) {
  let lastErr;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (err) {
      lastErr = err;
      if (err.code !== 'EPERM' && err.code !== 'EBUSY' && err.code !== 'EACCES') throw err;
      sleepSync(30 * (attempt + 1));
    }
  }
  // Upaya terakhir: pindahkan tujuan ke cadangan, lalu ganti nama.
  // Bila rename terakhir tetap gagal, cadangan dipulihkan agar arsip tidak hilang.
  const backup = to + '.bak';
  let movedAside = false;
  try {
    fs.renameSync(to, backup);
    movedAside = true;
  } catch (err) {
    if (err.code !== 'ENOENT') throw lastErr;
  }
  try {
    fs.renameSync(from, to);
  } catch (err) {
    if (movedAside) {
      try {
        fs.renameSync(backup, to);
      } catch (restoreErr) {
        // Pemulihan gagal: biarkan cadangan tetap ada agar data tidak hilang.
        throw err;
      }
    }
    throw err;
  }
  if (movedAside) {
    try {
      fs.unlinkSync(backup);
    } catch (err) {
      // Cadangan tersisa: tidak fatal, data utama sudah tertulis.
    }
  }
}

function writeRecordsAtomic(userId, records) {
  assertId(userId, 'userId');
  ensureDir();
  const file = userFile(userId);
  const tmp = file + '.tmp';
  const data = records.map(serializeRecord).join('');
  fs.writeFileSync(tmp, data, { encoding: 'utf8', mode: 0o600 });
  renameWithRetry(tmp, file);
  recordCache.delete(userId);
  invalidateTotalBytes();
}

// ── Pemindaian Total Ukuran (TTL 60 detik) ──────────────────
let totalCache = { totalBytes: 0, fileCount: 0, at: 0 };

function scanTotalBytes() {
  let totalBytes = 0;
  let fileCount = 0;
  try {
    const entries = fs.readdirSync(BASE_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      try {
        const st = fs.statSync(path.join(BASE_DIR, entry.name));
        totalBytes += st.size;
        if (entry.name.endsWith('.jsonl')) fileCount += 1;
      } catch (err) {
        // file hilang di tengah pemindaian: abaikan
      }
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  totalCache = { totalBytes, fileCount, at: Date.now() };
  return totalCache;
}

function getTotalBytes() {
  if (Date.now() - totalCache.at > TOTAL_BYTES_TTL_MS) {
    return scanTotalBytes().totalBytes;
  }
  return totalCache.totalBytes;
}

function refreshTotalBytes() {
  return scanTotalBytes().totalBytes;
}

function invalidateTotalBytes() {
  totalCache = { totalBytes: totalCache.totalBytes, fileCount: totalCache.fileCount, at: 0 };
}

// ── Ringkasan Sesi ──────────────────────────────────────────
function summarizeSessions(records) {
  const map = new Map();

  records.forEach((rec, index) => {
    let session = map.get(rec.s);
    if (!session) {
      session = {
        id: rec.s,
        records: [],
        messageCount: 0,
        createdAt: rec.t,
        updatedAt: rec.t,
        firstIndex: index,
        _createdTs: undefined,
        _updatedTs: undefined
      };
      map.set(rec.s, session);
    }
    session.records.push(rec);
    session.messageCount += 1;

    const ts = timestampOf(rec);
    if (session._createdTs === undefined || ts < session._createdTs) {
      session._createdTs = ts;
      session.createdAt = rec.t;
    }
    if (session._updatedTs === undefined || ts >= session._updatedTs) {
      session._updatedTs = ts;
      session.updatedAt = rec.t;
    }
  });

  const sessions = Array.from(map.values());
  sessions.sort((a, b) => {
    const byTime = (b._updatedTs || 0) - (a._updatedTs || 0);
    if (byTime !== 0) return byTime;
    return b.firstIndex - a.firstIndex;
  });
  return sessions;
}

function titleForSession(session) {
  const firstUser = session.records.find((rec) => rec.r === 'user');
  const title = firstUser ? sanitizeUserText(firstUser.c, TITLE_MAX_CHARS) : '';
  return title || DEFAULT_TITLE;
}

// ── Kompaksi Ukuran File ────────────────────────────────────
function bytesOfSession(session) {
  return session.records.reduce((sum, rec) => sum + Buffer.byteLength(serializeRecord(rec), 'utf8'), 0);
}

function compactBySize(records, currentSessionId) {
  const target = Math.floor(MAX_FILE_BYTES * COMPACT_TARGET_RATIO);
  const sessions = summarizeSessions(records);
  const keep = new Set();
  let used = 0;

  // Sesi saat ini selalu dipertahankan (walau sendirian sudah melebihi target)
  const current = sessions.find((session) => session.id === currentSessionId);
  if (current) {
    keep.add(current.id);
    used += bytesOfSession(current);
  }

  // Tambahkan sesi terbaru berikutnya selama masih di bawah ~80% batas
  for (const session of sessions) {
    if (keep.has(session.id)) continue;
    const size = bytesOfSession(session);
    if (used + size > target) break;
    keep.add(session.id);
    used += size;
  }

  return records.filter((rec) => keep.has(rec.s));
}

// ── API Publik ─────────────────────────────────────────────

// 1. Buat id sesi acak (32 karakter hex, valid menurut ID_PATTERN)
function createSessionId() {
  return crypto.randomBytes(16).toString('hex');
}

// 10. Sanitasi teks pengguna (dipakai untuk judul sesi)
function sanitizeUserText(text, max = 200) {
  const clean = String(text === undefined || text === null ? '' : text)
    .replace(/\s+/g, ' ')
    .trim();
  const parsedMax = Number(max);
  const limit = Number.isFinite(parsedMax) && parsedMax > 0 ? Math.floor(parsedMax) : 200;
  if (clean.length <= limit) return clean;
  return clean.slice(0, limit).trimEnd() + '…';
}

// 2. Daftar metadata sesi, terbaru di atas, maksimal MAX_SESSIONS_PER_USER
function listSessions(userId) {
  const records = readRecords(userId);
  return summarizeSessions(records)
    .slice(0, MAX_SESSIONS_PER_USER)
    .map((session) => ({
      id: session.id,
      title: titleForSession(session),
      messageCount: session.messageCount,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt
    }));
}

// 3. Detail satu sesi beserta seluruh pesannya
function getSession(userId, sessionId) {
  assertId(userId, 'userId');
  assertId(sessionId, 'sessionId');
  const session = summarizeSessions(readRecords(userId)).find((item) => item.id === sessionId);
  if (!session) return null;

  const messages = session.records.map((rec) => {
    const message = { role: rec.r, content: rec.c, at: rec.t };
    if (rec.p === true) message.partial = true;
    return message;
  });

  return {
    id: session.id,
    title: titleForSession(session),
    messages,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    messageCount: session.messageCount
  };
}

// 4. N pesan terakhir (untuk konteks AI), urut kronologis
function getRecentMessages(userId, sessionId, limit = 10) {
  assertId(userId, 'userId');
  assertId(sessionId, 'sessionId');

  const parsed = Number(limit);
  const count = Number.isFinite(parsed) ? Math.floor(parsed) : 10;
  if (count <= 0) return [];

  const messages = readRecords(userId)
    .filter((rec) => rec.s === sessionId && rec.c.trim())
    .slice(-Math.min(count, MAX_MESSAGES_PER_SESSION));

  return messages.map((rec) => ({ role: rec.r, content: rec.c }));
}

// 5. Tambahkan satu pesan (dengan rotasi sesi, batas sesi, dan batas ukuran file)
function appendMessage(userId, sessionId, role, content, opts = {}) {
  assertId(userId, 'userId');
  assertId(sessionId, 'sessionId');

  if (role !== 'user' && role !== 'assistant') {
    const err = new Error("role harus 'user' atau 'assistant'.");
    err.code = 'INVALID_ROLE';
    throw err;
  }

  let text = String(content === undefined || content === null ? '' : content).trim();
  if (!text) {
    const err = new Error('Konten pesan tidak boleh kosong.');
    err.code = 'EMPTY_CONTENT';
    throw err;
  }
  if (text.length > MAX_CONTENT_CHARS) {
    text = text.slice(0, MAX_CONTENT_CHARS).trimEnd() + '…';
  }

  const records = readRecords(userId).slice();

  // Rotasi: sesi yang sudah penuh diganti sesi baru, sesi lama tidak diubah
  let targetSession = sessionId;
  let rotatedTo;
  const sessionCount = records.reduce((sum, rec) => sum + (rec.s === sessionId ? 1 : 0), 0);
  if (sessionCount >= MAX_MESSAGES_PER_SESSION) {
    targetSession = createSessionId();
    rotatedTo = targetSession;
  }

  const record = { s: targetSession, r: role, c: text, t: new Date().toISOString() };
  if (opts && opts.partial === true) record.p = true;

  const line = serializeRecord(record);
  const lineBytes = Buffer.byteLength(line, 'utf8');

  // Kuota total penyimpanan dicek sebelum menulis. Pakai total cache TTL;
  // pemindaian ulang penuh hanya bila cache kedaluwarsa atau mendekati batas.
  const cacheFresh = Date.now() - totalCache.at <= TOTAL_BYTES_TTL_MS;
  let totalBytes = cacheFresh ? totalCache.totalBytes : refreshTotalBytes();
  if (cacheFresh && totalBytes + lineBytes >= MAX_TOTAL_BYTES * TOTAL_BYTES_WARN_RATIO) {
    totalBytes = refreshTotalBytes();
  }
  if (totalBytes + lineBytes > MAX_TOTAL_BYTES) {
    const err = new Error('Penyimpanan riwayat chat penuh.');
    err.code = 'STORAGE_FULL';
    throw err;
  }

  ensureDir();
  const file = userFile(userId);
  const fileExisted = fs.existsSync(file);
  fs.appendFileSync(file, line, { encoding: 'utf8', mode: 0o600 });
  records.push(record);

  let finalRecords = records;

  // Batas jumlah sesi per pengguna: buang sesi tertua berdasarkan updatedAt
  const sessions = summarizeSessions(finalRecords);
  if (sessions.length > MAX_SESSIONS_PER_USER) {
    const keep = new Set(sessions.slice(0, MAX_SESSIONS_PER_USER).map((session) => session.id));
    finalRecords = finalRecords.filter((rec) => keep.has(rec.s));
    writeRecordsAtomic(userId, finalRecords);
  }

  // Batas ukuran file: kompaksi ke sesi terbaru hingga di bawah ~80%
  let stat;
  try {
    stat = fs.statSync(file);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    stat = null;
  }
  if (stat && stat.size > MAX_FILE_BYTES) {
    finalRecords = compactBySize(finalRecords, targetSession);
    writeRecordsAtomic(userId, finalRecords);
  }

  try {
    stat = fs.statSync(file);
    cacheSet(userId, { records: finalRecords, mtimeMs: stat.mtimeMs, size: stat.size });
  } catch (err) {
    recordCache.delete(userId);
  }
  // Perbarui total cache secara inkremental (baris yang baru ditambahkan) agar
  // pemeriksaan kuota berikutnya tidak perlu memindai direktori lagi. Penulisan
  // ulang atomik sudah meng-invalidate cache lewat writeRecordsAtomic.
  if (totalCache.at > 0) {
    totalCache = {
      totalBytes: totalCache.totalBytes + lineBytes,
      fileCount: totalCache.fileCount + (fileExisted ? 0 : 1),
      at: totalCache.at
    };
  }

  const result = {
    sessionId: targetSession,
    messageCount: finalRecords.reduce((sum, rec) => sum + (rec.s === targetSession ? 1 : 0), 0)
  };
  if (rotatedTo) result.rotatedTo = rotatedTo;
  return result;
}

// 6. Hapus satu sesi; true bila ada yang terhapus
function deleteSession(userId, sessionId) {
  assertId(userId, 'userId');
  assertId(sessionId, 'sessionId');

  const records = readRecords(userId);
  const remaining = records.filter((rec) => rec.s !== sessionId);
  if (remaining.length === records.length) return false;

  if (remaining.length === 0) {
    // Tidak ada sisa: hapus file sekalian
    try {
      fs.unlinkSync(userFile(userId));
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    recordCache.delete(userId);
    invalidateTotalBytes();
    return true;
  }

  writeRecordsAtomic(userId, remaining);
  return true;
}

// 7. Hapus seluruh riwayat pengguna
function deleteUserHistory(userId) {
  assertId(userId, 'userId');
  let removed = false;
  try {
    fs.unlinkSync(userFile(userId));
    removed = true;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  recordCache.delete(userId);
  invalidateTotalBytes();
  return removed;
}

// 8. Statistik penyimpanan untuk panel admin (tanpa isi chat)
function getStorageStats() {
  if (Date.now() - totalCache.at > TOTAL_BYTES_TTL_MS) {
    scanTotalBytes();
  }
  return {
    totalBytes: totalCache.totalBytes,
    fileCount: totalCache.fileCount,
    maxTotalBytes: MAX_TOTAL_BYTES,
    maxFileBytes: MAX_FILE_BYTES
  };
}

// 9. Bersihkan cache (satu pengguna atau semuanya)
function clearCache(userId) {
  if (userId === undefined || userId === null) {
    recordCache.clear();
    invalidateTotalBytes();
  } else {
    recordCache.delete(userId);
  }
}

module.exports = {
  BASE_DIR,
  MAX_MESSAGES_PER_SESSION,
  MAX_SESSIONS_PER_USER,
  MAX_FILE_BYTES,
  MAX_TOTAL_BYTES,
  MAX_CONTENT_CHARS,
  createSessionId,
  listSessions,
  getSession,
  getRecentMessages,
  appendMessage,
  deleteSession,
  deleteUserHistory,
  getStorageStats,
  clearCache,
  sanitizeUserText,
  refreshTotalBytes
};
