/**
 * ArduiBlok — Memori AI Per-Pengguna (server/ai_memory.js)
 * Penyimpanan ringan satu file JSON per pengguna di server/data/ai_memory/.
 * Dirancang hemat RAM & storage untuk STB: batas item ketat, cache LRU kecil,
 * dan penulisan atomik.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BASE_DIR = path.join(__dirname, 'data', 'ai_memory');

const ID_PATTERN = /^[A-Za-z0-9_-]{6,64}$/;
const CACHE_MAX_ENTRIES = 10;

const MAX_FACTS = 15;
const MAX_FACT_CHARS = 160;
const MAX_ACTIVITIES = 8;
const MAX_ACTIVITY_CHARS = 200;
const MAX_BOARD_CHARS = 48;
const MAX_PROMPT_CHARS = 1400;

let dirReady = false;

function ensureDir() {
  if (dirReady) return;
  fs.mkdirSync(BASE_DIR, { recursive: true, mode: 0o700 });
  dirReady = true;
}

function assertUserId(userId) {
  if (typeof userId !== 'string' || !ID_PATTERN.test(userId)) {
    const err = new Error('ID pengguna tidak valid.');
    err.code = 'INVALID_ID';
    throw err;
  }
  return userId;
}

function userFile(userId) {
  return path.join(BASE_DIR, userId + '.json');
}

function makeId(prefix) {
  return prefix + '_' + crypto.randomBytes(6).toString('hex');
}

function clampText(value, maxChars) {
  const cleaned = String(value == null ? '' : value)
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  if (cleaned.length <= maxChars) return cleaned;
  return cleaned.slice(0, maxChars - 1).trimEnd() + '…';
}

function emptyMemory() {
  return {
    enabled: true,
    facts: [],
    activities: [],
    updatedAt: null
  };
}

function normalizeMemory(raw) {
  const base = emptyMemory();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  base.enabled = raw.enabled !== false;
  if (Array.isArray(raw.facts)) {
    for (const item of raw.facts) {
      if (!item || typeof item !== 'object') continue;
      const text = clampText(item.text, MAX_FACT_CHARS);
      if (!text) continue;
      base.facts.push({
        id: typeof item.id === 'string' && item.id ? item.id.slice(0, 32) : makeId('f'),
        text,
        updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString()
      });
      if (base.facts.length >= MAX_FACTS) break;
    }
  }
  if (Array.isArray(raw.activities)) {
    for (const item of raw.activities) {
      if (!item || typeof item !== 'object') continue;
      const summary = clampText(item.summary, MAX_ACTIVITY_CHARS);
      if (!summary) continue;
      const board = clampText(item.board, MAX_BOARD_CHARS);
      base.activities.push({
        id: typeof item.id === 'string' && item.id ? item.id.slice(0, 32) : makeId('a'),
        summary,
        board: board || undefined,
        at: typeof item.at === 'string' ? item.at : new Date().toISOString()
      });
      if (base.activities.length >= MAX_ACTIVITIES) break;
    }
  }
  base.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : null;
  return base;
}

// ── Cache LRU kecil ──────────────────────────────────────────
const cache = new Map();

function cacheGet(userId) {
  const entry = cache.get(userId);
  if (!entry) return null;
  cache.delete(userId);
  cache.set(userId, entry);
  return entry;
}

function cacheSet(userId, mem) {
  if (cache.has(userId)) {
    cache.delete(userId);
  } else if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(userId, mem);
}

function cloneMemory(mem) {
  return {
    enabled: mem.enabled,
    facts: mem.facts.map((f) => Object.assign({}, f)),
    activities: mem.activities.map((a) => Object.assign({}, a)),
    updatedAt: mem.updatedAt
  };
}

function readMemory(userId) {
  assertUserId(userId);
  const cached = cacheGet(userId);
  if (cached) return cloneMemory(cached);

  ensureDir();
  const file = userFile(userId);
  if (!fs.existsSync(file)) {
    const fresh = emptyMemory();
    cacheSet(userId, fresh);
    return cloneMemory(fresh);
  }
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    const normalized = normalizeMemory(parsed);
    cacheSet(userId, normalized);
    return cloneMemory(normalized);
  } catch (err) {
    const fresh = emptyMemory();
    cacheSet(userId, fresh);
    return cloneMemory(fresh);
  }
}

function writeMemory(userId, mem) {
  assertUserId(userId);
  ensureDir();
  const normalized = normalizeMemory(mem);
  normalized.updatedAt = new Date().toISOString();
  const file = userFile(userId);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(normalized), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, file);
  cacheSet(userId, normalized);
  return cloneMemory(normalized);
}

// ── Operasi Publik ───────────────────────────────────────────
function getMemory(userId) {
  return readMemory(userId);
}

function setEnabled(userId, enabled) {
  const mem = readMemory(userId);
  mem.enabled = Boolean(enabled);
  return writeMemory(userId, mem);
}

function normalizeKey(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function upsertFactInMem(mem, text) {
  const clean = clampText(text, MAX_FACT_CHARS);
  if (!clean) return null;
  const key = normalizeKey(clean);
  const now = new Date().toISOString();
  const existingIdx = mem.facts.findIndex((f) => normalizeKey(f.text) === key);
  if (existingIdx !== -1) {
    mem.facts[existingIdx].text = clean;
    mem.facts[existingIdx].updatedAt = now;
    return mem.facts[existingIdx];
  }
  const item = { id: makeId('f'), text: clean, updatedAt: now };
  mem.facts.push(item);
  while (mem.facts.length > MAX_FACTS) {
    mem.facts.shift();
  }
  return item;
}

function addFact(userId, text) {
  const mem = readMemory(userId);
  const item = upsertFactInMem(mem, text);
  if (!item) {
    const err = new Error('Teks memori tidak boleh kosong.');
    err.code = 'INVALID_TEXT';
    throw err;
  }
  return { memory: writeMemory(userId, mem), item };
}

function removeFact(userId, factId) {
  const mem = readMemory(userId);
  const before = mem.facts.length;
  mem.facts = mem.facts.filter((f) => f.id !== factId);
  if (mem.facts.length === before) return { removed: false, memory: mem };
  return { removed: true, memory: writeMemory(userId, mem) };
}

function pushActivityInMem(mem, { summary, board }) {
  const clean = clampText(summary, MAX_ACTIVITY_CHARS);
  if (!clean) return null;
  const cleanBoard = clampText(board, MAX_BOARD_CHARS);
  const key = normalizeKey(clean);
  const now = new Date().toISOString();

  // Hindari duplikasi persis pada entri paling baru
  if (mem.activities.length > 0 && normalizeKey(mem.activities[0].summary) === key) {
    mem.activities[0].summary = clean;
    if (cleanBoard) mem.activities[0].board = cleanBoard;
    mem.activities[0].at = now;
    return mem.activities[0];
  }

  const item = {
    id: makeId('a'),
    summary: clean,
    board: cleanBoard || undefined,
    at: now
  };
  mem.activities.unshift(item);
  if (mem.activities.length > MAX_ACTIVITIES) {
    mem.activities.length = MAX_ACTIVITIES;
  }
  return item;
}

function addActivity(userId, payload) {
  const mem = readMemory(userId);
  const item = pushActivityInMem(mem, payload || {});
  if (!item) return mem;
  return writeMemory(userId, mem);
}

function removeActivity(userId, activityId) {
  const mem = readMemory(userId);
  const before = mem.activities.length;
  mem.activities = mem.activities.filter((a) => a.id !== activityId);
  if (mem.activities.length === before) return { removed: false, memory: mem };
  return { removed: true, memory: writeMemory(userId, mem) };
}

function clearMemory(userId) {
  const mem = readMemory(userId);
  mem.facts = [];
  mem.activities = [];
  return writeMemory(userId, mem);
}

function applyExtractedMemory(userId, { facts, activity, board }) {
  const mem = readMemory(userId);
  if (!mem.enabled) return mem;
  let changed = false;
  if (Array.isArray(facts)) {
    for (const f of facts.slice(0, 3)) {
      if (upsertFactInMem(mem, f)) changed = true;
    }
  }
  if (activity) {
    if (pushActivityInMem(mem, { summary: activity, board })) changed = true;
  }
  if (!changed) return mem;
  return writeMemory(userId, mem);
}

function formatDateShort(iso) {
  if (!iso || typeof iso !== 'string') return '';
  return iso.slice(0, 10);
}

function formatMemoryForPrompt(userId) {
  let mem;
  try {
    mem = readMemory(userId);
  } catch (_) {
    return '';
  }
  if (!mem.enabled) return '';
  if (!mem.facts.length && !mem.activities.length) return '';

  const lines = [
    '[MEMORI PENGGUNA — Ingatan lintas sesi tentang pengguna ini]',
    'Gunakan konteks berikut secara natural agar tidak bertanya ulang hal yang sudah diketahui:'
  ];

  if (mem.facts.length) {
    lines.push('Profil & preferensi pengguna:');
    for (const f of mem.facts) {
      lines.push('- ' + f.text);
    }
  }

  if (mem.activities.length) {
    lines.push('Aktivitas terakhir bersama pengguna:');
    for (const a of mem.activities) {
      const dateTag = formatDateShort(a.at);
      const boardTag = a.board ? ' [' + a.board + ']' : '';
      lines.push('- ' + (dateTag ? '(' + dateTag + ') ' : '') + a.summary + boardTag);
    }
  }

  let joined = lines.join('\n');
  if (joined.length > MAX_PROMPT_CHARS) {
    joined = joined.slice(0, MAX_PROMPT_CHARS - 1).trimEnd() + '…';
  }
  return joined;
}

module.exports = {
  getMemory,
  setEnabled,
  addFact,
  removeFact,
  addActivity,
  removeActivity,
  clearMemory,
  applyExtractedMemory,
  formatMemoryForPrompt
};
