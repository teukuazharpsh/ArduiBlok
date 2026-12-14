/**
 * ArduiBlok — Log Error AI In-Memory (server/ai_log.js)
 *
 * Ring buffer kecil untuk debugging provider AI. Modul daun tanpa dependensi:
 * tidak memerlukan db, auth, maupun admin. Rahasia (API key, token) disamarkan
 * sebelum disimpan agar tidak pernah bocor ke panel admin.
 */

'use strict';

// Hanya entri terbaru yang disimpan; panel admin menampilkan 10 terbaru.
const MAX_ENTRIES = 300;

let entries = [];

// Samarkan pola rahasia, rapikan spasi, lalu potong ke `max` karakter.
function sanitize(value, max = 500) {
  let text = String(value == null ? '' : value);
  text = text.replace(/(sk-[A-Za-z0-9_\-]{6,})/g, '[redacted]');
  text = text.replace(/([?&](?:key|api_key|apikey|token)=)[^&\s]+/gi, '$1[redacted]');
  text = text.replace(/(Bearer\s+)[A-Za-z0-9._\-]+/gi, '$1[redacted]');
  text = text.replace(/\s+/g, ' ').trim();
  const limit = Number(max) > 0 ? Number(max) : 500;
  if (text.length > limit) text = text.slice(0, limit) + '…';
  return text;
}

// Tambahkan satu entri (level/source pendek, pesan dan detail disamarkan).
function add({ level = 'info', source = 'ai', message, code, status, user } = {}) {
  entries.push({
    t: new Date().toISOString(),
    level: sanitize(level, 16),
    source: sanitize(source, 24),
    message: sanitize(message),
    code: code ? sanitize(code, 80) : undefined,
    status: Number(status) || undefined,
    user: user ? sanitize(user, 64) : undefined
  });
  if (entries.length > MAX_ENTRIES) {
    entries = entries.slice(entries.length - MAX_ENTRIES);
  }
  return entries[entries.length - 1];
}

// `limit` entri terbaru dalam urutan kronologis (yang terlama lebih dulu).
function recent(limit = 10) {
  const n = Math.max(0, Math.min(MAX_ENTRIES, parseInt(limit, 10) || 0));
  if (n === 0) return [];
  return entries.slice(Math.max(0, entries.length - n));
}

// Kosongkan buffer.
function clear() {
  entries = [];
}

module.exports = { add, recent, clear, sanitize, MAX_ENTRIES };
