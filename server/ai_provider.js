/**
 * ArduiBlok — Adapter Provider AI (server/ai_provider.js)
 *
 * Modul daun (leaf module): TIDAK boleh me-require ./admin, ./auth, atau ./db
 * agar tidak terjadi require cycle. Konfigurasi diterima sebagai argumen
 * (bentuknya sama dengan db.getAiSettings()).
 *
 * Tanggung jawab:
 * 1. Normalisasi & masking pengaturan provider.
 * 2. Proteksi SSRF untuk Base URL yang diisi superadmin (cek DNS + rentang IP privat).
 * 3. Penyusunan request chat / daftar model untuk OpenAI, Anthropic, Gemini, Ollama.
 * 4. Streaming respons (SSE / NDJSON) dan pembacaan daftar model.
 */

'use strict';

const dns = require('dns');

/** Daftar protokol provider yang didukung. */
const PROTOCOLS = ['openai', 'anthropic', 'gemini', 'ollama'];

/**
 * Batas absolut streaming chat: meski ada data terus (mis. stream yang menetes
 * pelan), request tetap dihentikan setelah durasi ini agar tidak berjalan
 * selamanya. timeoutMs per request adalah batas idle, bukan total durasi.
 */
const STREAM_ABSOLUTE_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Batas maksimum teks penalaran (reasoning) yang dikumpulkan dari provider.
 * Potongan di atas batas ini tidak ditambahkan agar memori tetap aman;
 * jumlah karakter penalaran tetap dihitung penuh di reasoningChars.
 */
const REASONING_MAX_CHARS = 20000;

/** Preset Base URL bawaan untuk tiap protokol. */
const PROVIDER_PRESETS = {
  openai: { label: 'OpenAI Compatible', baseUrl: 'https://api.openai.com/v1' },
  anthropic: { label: 'Anthropic Claude', baseUrl: 'https://api.anthropic.com' },
  gemini: { label: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com' },
  ollama: { label: 'Ollama (Lokal)', baseUrl: 'http://localhost:11434' }
};

/**
 * Error khusus provider AI. Rute admin bisa memeriksa .code dan .status.
 */
class ProviderError extends Error {
  constructor(message, code, status) {
    super(message);
    this.name = 'ProviderError';
    this.code = code || 'PROVIDER_ERROR';
    this.status = status;
  }
}

/** Buat Error biasa dengan properti .code (dipakai validasi URL). */
function codedError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/** Potong teks panjang agar aman ditampilkan di pesan error. */
function truncate(value, max = 300) {
  const text = String(value == null ? '' : value);
  if (text.length <= max) return text;
  return text.slice(0, max) + '…';
}

/** Ganti kemunculan API key di teks agar tidak pernah bocor ke error/log. */
function redactKey(value, apiKey) {
  const text = String(value == null ? '' : value);
  const key = String(apiKey == null ? '' : apiKey).trim();
  if (!key) return text;
  return text.split(key).join('••••');
}

/** Buat ProviderError untuk respons HTTP non-2xx tanpa membocorkan API key. */
function httpError(status, bodyText, apiKey) {
  const cleaned = redactKey(bodyText, apiKey).replace(/\s+/g, ' ').trim();
  const message = 'Provider AI menolak permintaan (HTTP ' + status + ')' + (cleaned ? ': ' + truncate(cleaned, 300) : '.');
  return new ProviderError(message, 'PROVIDER_HTTP', status);
}

/** Ubah error jaringan/AbortError fetch menjadi ProviderError yang informatif. */
function wrapFetchError(err, apiKey) {
  const isAbort = Boolean(err) && (err.name === 'AbortError' || err.name === 'TimeoutError');
  const code = isAbort ? 'PROVIDER_TIMEOUT' : 'PROVIDER_NETWORK';
  const base = isAbort ? 'Permintaan ke provider AI timeout.' : 'Tidak dapat terhubung ke provider AI.';
  const cause = err && err.cause ? (err.cause.code || err.cause.message) : (err && err.message);
  const detail = cause ? ' (' + truncate(redactKey(String(cause), apiKey), 200) + ')' : '';
  return new ProviderError(base + detail, code);
}

/** Baca body respons (maks 4000 karakter) tanpa melempar error. */
async function safeReadBody(response) {
  try {
    const text = await response.text();
    return String(text == null ? '' : text).slice(0, 4000);
  } catch (err) {
    return '';
  }
}

/** Deteksi respons redirect (status 3xx, opaqueredirect, atau header Location). */
function isRedirectResponse(response) {
  if (!response) return false;
  if (response.type === 'opaqueredirect') return true;
  if (response.status >= 300 && response.status < 400) return true;
  try {
    const location = response.headers && typeof response.headers.get === 'function'
      ? response.headers.get('location')
      : null;
    if (location && !response.ok) return true;
  } catch (err) {
    // header tidak dapat dibaca: anggap bukan redirect
  }
  return false;
}

/** ProviderError untuk redirect yang tidak diizinkan (proteksi SSRF). */
function redirectError(response) {
  const status = response && response.status ? response.status : 302;
  return new ProviderError(
    'Redirect dari provider AI tidak diizinkan (HTTP ' + status + ').',
    'PROVIDER_HTTP',
    302
  );
}

/**
 * Normalisasi pengaturan AI menjadi objek polos yang aman dipakai.
 * @param {object} raw
 * @returns {{enabled: boolean, protocol: string, baseUrl: string, apiKey: string, model: string, systemPrompt: string, scope: string, temperature: number, maxTokens: number, reasoningEffort: string}}
 */
function normalizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};

  const protocolRaw = String(src.protocol == null ? '' : src.protocol).trim().toLowerCase();
  const protocol = PROTOCOLS.includes(protocolRaw) ? protocolRaw : 'openai';

  const baseUrl = String(src.baseUrl == null ? '' : src.baseUrl).trim().replace(/\/+$/, '');
  const apiKey = String(src.apiKey == null ? '' : src.apiKey).trim();
  const model = String(src.model == null ? '' : src.model).trim();
  const systemPrompt = String(src.systemPrompt == null ? '' : src.systemPrompt).slice(0, 16000);
  // Lingkup asisten: 'coding' (bawaan, aman) mengunci topik ke Arduino,
  // elektronika, dan pemrograman; 'general' membuka topik bebas.
  const scope = src.scope === 'general' ? 'general' : 'coding';

  const rawTemperature = src.temperature;
  let temperature = rawTemperature === undefined || rawTemperature === null || rawTemperature === ''
    ? 0.7
    : Number(rawTemperature);
  if (!Number.isFinite(temperature)) temperature = 0.7;
  temperature = Math.min(2, Math.max(0, temperature));

  const rawMaxTokens = src.maxTokens;
  let maxTokens = rawMaxTokens === undefined || rawMaxTokens === null || rawMaxTokens === ''
    ? 8192
    : parseInt(rawMaxTokens, 10);
  if (!Number.isFinite(maxTokens)) maxTokens = 8192;
  if (maxTokens <= 0) {
    maxTokens = 0; // 0 = Auto (ikuti batas bawaan model/endpoint)
  } else {
    maxTokens = Math.min(65536, Math.max(64, Math.trunc(maxTokens)));
  }

  // Reasoning effort: '' (bawaan model) | 'none' | 'low' | 'medium' | 'high'.
  const reasoningRaw = String(src.reasoningEffort == null ? '' : src.reasoningEffort).trim().toLowerCase();
  const reasoningEffort = ['none', 'low', 'medium', 'high'].includes(reasoningRaw) ? reasoningRaw : '';

  return {
    enabled: Boolean(src.enabled),
    protocol,
    baseUrl,
    apiKey,
    model,
    systemPrompt,
    scope,
    temperature,
    maxTokens,
    reasoningEffort
  };
}

/**
 * Masking API key. Tidak pernah mengembalikan key utuh.
 * @param {string} key
 * @returns {string}
 */
function maskApiKey(key) {
  const value = String(key == null ? '' : key).trim();
  if (!value) return '';
  if (value.length <= 10) return '••••' + value.slice(-2);
  return value.slice(0, 4) + '••••' + value.slice(-4);
}

/* ----------------------------------------------------------------------------
 * Deteksi IP privat / terlarang
 * ------------------------------------------------------------------------- */

/** Parse IPv4 ketat menjadi array 4 oktet, atau null. */
function parseIpv4(value) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(value == null ? '' : value));
  if (!match) return null;
  const parts = match.slice(1).map(Number);
  if (parts.some((part) => part > 255)) return null;
  return parts;
}

/** Cek apakah IPv4 termasuk loopback/privat/link-local/CGNAT/0.0.0.0. */
function isUnsafeIpv4(parts) {
  const [a, b, c, d] = parts;
  if (a === 0 && b === 0 && c === 0 && d === 0) return true; // 0.0.0.0
  if (a === 127) return true; // loopback 127.0.0.0/8
  if (a === 10) return true; // privat 10/8
  if (a === 172 && b >= 16 && b <= 31) return true; // privat 172.16/12
  if (a === 192 && b === 168) return true; // privat 192.168/16
  if (a === 169 && b === 254) return true; // link-local 169.254/16
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
  return false;
}

/** Kembangkan IPv6 (termasuk bentuk :: dan IPv4 tertanam) menjadi 8 word 16-bit. */
function expandIpv6(value) {
  let str = String(value == null ? '' : value).trim().toLowerCase().split('%')[0];
  if (!str.includes(':')) return null;

  const v4match = /^(.*:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(str);
  if (v4match) {
    const v4 = parseIpv4(v4match[2]);
    if (!v4) return null;
    str = v4match[1] + ((v4[0] << 8) | v4[1]).toString(16) + ':' + ((v4[2] << 8) | v4[3]).toString(16);
  }

  const halves = str.split('::');
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (halves.length === 1 && left.length !== 8) return null;

  const fill = 8 - left.length - right.length;
  if (fill < 0) return null;

  const groups = left.concat(new Array(fill).fill('0'), right);
  if (groups.length !== 8) return null;

  const words = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    words.push(parseInt(group, 16));
  }
  return words;
}

/** Cek apakah IPv6 termasuk loopback/unspecified/link-local/unique-local. */
function isUnsafeIpv6(words) {
  const w0 = words[0];
  if ((w0 & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
  if ((w0 & 0xfe00) === 0xfc00) return true; // unique-local fc00::/7
  if (words.slice(0, 7).every((word) => word === 0)) return true; // :: dan ::1
  if (words.slice(0, 6).every((word) => word === 0)) {
    // IPv4-compatible (deprecated), mis. ::127.0.0.1
    return isUnsafeIpv4([words[6] >> 8, words[6] & 0xff, words[7] >> 8, words[7] & 0xff]);
  }
  if (words.slice(0, 5).every((word) => word === 0) && words[5] === 0xffff) {
    // IPv4-mapped, mis. ::ffff:127.0.0.1
    return isUnsafeIpv4([words[6] >> 8, words[6] & 0xff, words[7] >> 8, words[7] & 0xff]);
  }
  return false;
}

/** Lepas kurung siku IPv6. */
function stripBrackets(host) {
  const value = String(host == null ? '' : host).trim().toLowerCase();
  return value.startsWith('[') && value.endsWith(']') ? value.slice(1, -1) : value;
}

/**
 * Cek literal IP. Return true (terlarang), false (aman), atau null (bukan literal IP).
 */
function checkIpLiteral(host) {
  const v4 = parseIpv4(host);
  if (v4) return isUnsafeIpv4(v4);
  const v6 = expandIpv6(host);
  if (v6) return isUnsafeIpv6(v6);
  return null;
}

/* ----------------------------------------------------------------------------
 * Validasi Base URL (proteksi SSRF)
 * ------------------------------------------------------------------------- */

/** Batas waktu pemeriksaan DNS saat validasi Base URL. */
const DNS_LOOKUP_TIMEOUT_MS = 5000;

/**
 * dns.promises.lookup dengan batas waktu; lookup yang menggantung tidak boleh
 * menahan validasi selamanya (fail-closed).
 */
async function lookupHost(host, timeoutMs = DNS_LOOKUP_TIMEOUT_MS) {
  let timer = null;
  try {
    return await Promise.race([
      dns.promises.lookup(host, { all: true }),
      new Promise((resolve, reject) => {
        timer = setTimeout(() => {
          reject(codedError('Pemeriksaan DNS timeout.', 'UNSAFE_URL'));
        }, timeoutMs);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Validasi Base URL sebelum request keluar: harus http/https, host publik,
 * kecuali AI_ALLOW_PRIVATE_HOSTS=true/1 (mis. Ollama di LAN).
 * @param {string} urlString
 * @param {{allowPrivate?: boolean}} [options]
 * @returns {Promise<URL>}
 */
async function validateBaseUrl(urlString, options = {}) {
  const allowPrivate = Boolean(options && options.allowPrivate);

  let parsed;
  try {
    parsed = new URL(String(urlString == null ? '' : urlString).trim());
  } catch (err) {
    throw codedError('Base URL tidak valid. Gunakan URL lengkap http:// atau https://.', 'INVALID_URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw codedError('Base URL harus menggunakan http:// atau https://.', 'INVALID_URL');
  }

  const envAllow = process.env.AI_ALLOW_PRIVATE_HOSTS;
  const permitPrivate = allowPrivate || envAllow === 'true' || envAllow === '1';
  if (permitPrivate) return parsed;

  const host = stripBrackets(parsed.hostname);
  if (!host) {
    throw codedError('Base URL tidak memiliki host yang valid.', 'INVALID_URL');
  }

  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw codedError('Host lokal/privat tidak diizinkan untuk Base URL.', 'UNSAFE_URL');
  }

  const literalCheck = checkIpLiteral(host);
  if (literalCheck === true) {
    throw codedError('Alamat IP privat/loopback tidak diizinkan untuk Base URL.', 'UNSAFE_URL');
  }

  if (literalCheck === null) {
    let records;
    try {
      records = await lookupHost(host);
    } catch (err) {
      if (err && err.code === 'UNSAFE_URL' && err.message === 'Pemeriksaan DNS timeout.') throw err;
      throw codedError('Host Base URL tidak dapat diverifikasi (DNS gagal).', 'UNSAFE_URL');
    }
    for (const record of records || []) {
      const address = stripBrackets(record && record.address);
      if (checkIpLiteral(address)) {
        throw codedError('Host Base URL mengarah ke alamat IP privat/loopback.', 'UNSAFE_URL');
      }
    }
  }

  return parsed;
}

/* ----------------------------------------------------------------------------
 * Penyusunan URL & request
 * ------------------------------------------------------------------------- */

/** Gabungkan base (tanpa slash akhir) dengan path. */
function joinUrl(base, path) {
  return String(base == null ? '' : base).replace(/\/+$/, '') + path;
}

/** Gabungkan base dengan path versi API (/v1), tanpa menduplikasi bila base sudah berakhiran /v1. */
function apiUrl(base, suffix) {
  const clean = String(base == null ? '' : base).replace(/\/+$/, '');
  if (/\/v1$/i.test(clean)) return clean + suffix;
  return clean + '/v1' + suffix;
}

/** Ambil hanya pesan user/assistant dengan konten string. */
function normalizeMessages(messages) {
  if (!Array.isArray(messages)) return [];
  return messages
    .filter((message) => message && (message.role === 'user' || message.role === 'assistant') && message.content != null)
    .map((message) => ({ role: message.role, content: String(message.content) }));
}

/**
 * Anthropic: gabungkan peran berurutan yang sama dengan '\n\n',
 * buang pesan assistant di awal.
 */
function mergeAnthropicMessages(messages) {
  const merged = [];
  for (const message of messages) {
    if (!merged.length && message.role === 'assistant') continue;
    const last = merged[merged.length - 1];
    if (last && last.role === message.role) {
      last.content += '\n\n' + message.content;
    } else {
      merged.push({ role: message.role, content: message.content });
    }
  }
  return merged;
}

/**
 * Gemini: ubah peran (assistant -> model), gabungkan turn berurutan yang sama,
 * buang turn model di awal.
 */
function mergeGeminiContents(messages) {
  const merged = [];
  for (const message of messages) {
    const role = message.role === 'assistant' ? 'model' : 'user';
    if (!merged.length && role === 'model') continue;
    const last = merged[merged.length - 1];
    if (last && last.role === role) {
      last.parts[0].text += '\n\n' + message.content;
    } else {
      merged.push({ role, parts: [{ text: message.content }] });
    }
  }
  return merged;
}

/** Peta reasoningEffort -> thinkingBudget untuk Gemini. */
const GEMINI_THINKING_BUDGETS = {
  none: 0,
  low: 1024,
  medium: 4096,
  high: 16384
};

/**
 * Susun request chat sesuai protokol.
 * @param {object} settings
 * @param {Array<{role: string, content: string}>} messages
 * @param {{stream?: boolean}} [options]
 * @returns {{url: string, headers: object, body: object}}
 */
function buildChatRequest(settings, messages, { stream = true } = {}) {
  const cfg = normalizeSettings(settings);
  const normalized = normalizeMessages(messages);
  const base = cfg.baseUrl;

  if (cfg.protocol === 'anthropic') {
    const body = {
      model: cfg.model,
      max_tokens: cfg.maxTokens > 0 ? cfg.maxTokens : 16384,
      temperature: cfg.temperature,
      stream,
      messages: mergeAnthropicMessages(normalized)
    };
    if (cfg.systemPrompt) body.system = cfg.systemPrompt;
    return {
      url: apiUrl(base, '/messages'),
      headers: {
        'content-type': 'application/json',
        'x-api-key': cfg.apiKey,
        'anthropic-version': '2023-06-01'
      },
      body
    };
  }

  if (cfg.protocol === 'gemini') {
    const action = stream ? ':streamGenerateContent?alt=sse&key=' : ':generateContent?key=';
    const generationConfig = {
      temperature: cfg.temperature
    };
    if (cfg.maxTokens > 0) generationConfig.maxOutputTokens = cfg.maxTokens;
    if (cfg.reasoningEffort && Object.prototype.hasOwnProperty.call(GEMINI_THINKING_BUDGETS, cfg.reasoningEffort)) {
      generationConfig.thinkingConfig = {
        thinkingBudget: GEMINI_THINKING_BUDGETS[cfg.reasoningEffort]
      };
    }
    const body = {
      contents: mergeGeminiContents(normalized),
      generationConfig
    };
    if (cfg.systemPrompt) {
      body.systemInstruction = { parts: [{ text: cfg.systemPrompt }] };
    }
    return {
      url: joinUrl(base, '/v1beta/models/' + encodeURIComponent(cfg.model) + action + encodeURIComponent(cfg.apiKey)),
      headers: { 'content-type': 'application/json' },
      body
    };
  }

  if (cfg.protocol === 'ollama') {
    const list = normalized.slice();
    if (cfg.systemPrompt) list.unshift({ role: 'system', content: cfg.systemPrompt });
    const body = {
      model: cfg.model,
      messages: list,
      stream,
      options: {
        temperature: cfg.temperature
      }
    };
    if (cfg.maxTokens > 0) body.options.num_predict = cfg.maxTokens;
    if (cfg.reasoningEffort === 'none') body.think = false;
    else if (cfg.reasoningEffort) body.think = true;
    return {
      url: joinUrl(base, '/api/chat'),
      headers: { 'content-type': 'application/json' },
      body
    };
  }

  // openai (default)
  const list = normalized.slice();
  if (cfg.systemPrompt) list.unshift({ role: 'system', content: cfg.systemPrompt });
  const headers = { 'content-type': 'application/json' };
  if (cfg.apiKey) headers.Authorization = 'Bearer ' + cfg.apiKey;
  const body = {
    model: cfg.model,
    messages: list,
    temperature: cfg.temperature,
    stream
  };
  if (cfg.maxTokens > 0) body.max_tokens = cfg.maxTokens;
  // Teruskan reasoning_effort ke protokol openai ('none'|'low'|'medium'|'high').
  if (cfg.reasoningEffort) body.reasoning_effort = cfg.reasoningEffort;
  return {
    url: joinUrl(base, '/chat/completions'),
    headers,
    body
  };
}

/**
 * Susun request daftar model sesuai protokol.
 * @param {object} settings
 * @returns {{url: string, headers: object, method: 'GET'}}
 */
function buildModelsRequest(settings) {
  const cfg = normalizeSettings(settings);
  const base = cfg.baseUrl;

  if (cfg.protocol === 'anthropic') {
    return {
      url: apiUrl(base, '/models'),
      headers: {
        'x-api-key': cfg.apiKey,
        'anthropic-version': '2023-06-01'
      },
      method: 'GET'
    };
  }

  if (cfg.protocol === 'gemini') {
    return {
      url: joinUrl(base, '/v1beta/models?key=' + encodeURIComponent(cfg.apiKey)),
      headers: {},
      method: 'GET'
    };
  }

  if (cfg.protocol === 'ollama') {
    return {
      url: joinUrl(base, '/api/tags'),
      headers: {},
      method: 'GET'
    };
  }

  const headers = {};
  if (cfg.apiKey) headers.Authorization = 'Bearer ' + cfg.apiKey;
  return {
    url: joinUrl(base, '/models'),
    headers,
    method: 'GET'
  };
}

/**
 * Parse payload daftar model menjadi array id unik, terurut, maks 200.
 * @param {string} protocol
 * @param {object} data
 * @returns {string[]}
 */
function parseModelsResponse(protocol, data) {
  const proto = PROTOCOLS.includes(protocol) ? protocol : 'openai';
  const ids = [];
  const push = (value) => {
    if (typeof value === 'string' && value.trim()) ids.push(value.trim());
  };

  if (data && typeof data === 'object') {
    if (proto === 'gemini') {
      if (Array.isArray(data.models)) {
        data.models.forEach((item) => {
          if (item && item.name) push(String(item.name).replace(/^models\//, ''));
        });
      }
    } else if (proto === 'ollama') {
      if (Array.isArray(data.models)) {
        data.models.forEach((item) => push(item && item.name));
      }
    } else if (Array.isArray(data.data)) {
      data.data.forEach((item) => push(item && item.id));
    }
  }

  return Array.from(new Set(ids)).sort().slice(0, 200);
}

/**
 * Ambil daftar model dari provider.
 * @param {object} settings
 * @param {{timeoutMs?: number}} [options]
 * @returns {Promise<string[]>}
 */
async function listModels(settings, { timeoutMs = 20000 } = {}) {
  const cfg = normalizeSettings(settings);
  const request = buildModelsRequest(cfg);

  const allowPrivate = process.env.AI_ALLOW_PRIVATE_HOSTS === 'true' || process.env.AI_ALLOW_PRIVATE_HOSTS === '1';
  await validateBaseUrl(cfg.baseUrl, { allowPrivate });

  let response;
  try {
    response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (err) {
    throw wrapFetchError(err, cfg.apiKey);
  }

  if (isRedirectResponse(response)) {
    throw redirectError(response);
  }

  if (!response.ok) {
    const bodyText = await safeReadBody(response);
    throw httpError(response.status, bodyText, cfg.apiKey);
  }

  let data;
  try {
    data = await response.json();
  } catch (err) {
    throw new ProviderError('Respons daftar model dari provider tidak dapat dibaca (bukan JSON valid).', 'PROVIDER_PARSE', response.status);
  }

  return parseModelsResponse(cfg.protocol, data);
}

/**
 * Streaming chat. Mengembalikan teks lengkap dan status abort.
 * @param {object} settings
 * @param {Array<{role: string, content: string}>} messages
 * @param {{signal?: AbortSignal, onDelta?: function(string): void, onReasoning?: function(string): void, timeoutMs?: number, firstByteTimeoutMs?: number, stream?: boolean}} [options]
 *   onReasoning menerima potongan teks penalaran model (maks REASONING_MAX_CHARS),
 *   terpisah dari onDelta yang hanya menerima jawaban biasa.
 *   timeoutMs adalah batas idle: timer di-reset setiap ada data dari provider,
 *   bukan total durasi stream (dibatasi terpisah oleh STREAM_ABSOLUTE_TIMEOUT_MS).
 *   firstByteTimeoutMs membatasi waktu dari mulai request sampai byte body
 *   pertama tiba (hanya aktif saat stream=true); 0 (bawaan) berarti nonaktif.
 *   Provider yang menahan seluruh completion tidak mengirim byte apa pun,
 *   sehingga kasus "tidak ada data sama sekali" tertangkap di sini dan
 *   dibedakan dari stream yang macet lewat abortReason ('first-byte' vs 'idle').
 * @returns {Promise<{text: string, aborted: boolean, abortReason: string, finishReason: string, reasoning: string, reasoningChars: number, usage: (object|null)}>}
 */
async function streamChat(settings, messages, { signal, onDelta, onReasoning, timeoutMs = 120000, firstByteTimeoutMs = 0, stream = true } = {}) {
  const cfg = normalizeSettings(settings);
  const useStream = stream !== false;
  const request = buildChatRequest(cfg, messages, { stream: useStream });

  const allowPrivate = process.env.AI_ALLOW_PRIVATE_HOSTS === 'true' || process.env.AI_ALLOW_PRIVATE_HOSTS === '1';
  await validateBaseUrl(cfg.baseUrl, { allowPrivate });

  const controller = new AbortController();
  // Semua jalur abort lewat sini agar penyebabnya selalu tercatat. abortReason
  // diisi sekali saja (yang pertama menang): 'external', 'idle', 'absolute',
  // atau 'first-byte'.
  let abortReason = '';
  const abort = (reason) => {
    if (!abortReason) abortReason = reason || 'aborted';
    if (!controller.signal.aborted) controller.abort();
  };
  const onExternalAbort = () => abort('external');
  if (signal) {
    if (signal.aborted) abort('external');
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  // Timer idle: di-reset setiap ada data dari provider, jadi hanya abort bila
  // tidak ada data selama timeoutMs. Batas absolut tetap berjalan agar stream
  // yang terus menetes pelan tidak hidup selamanya.
  let idleTimer = null;
  const resetIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => abort('idle'), timeoutMs);
  };
  resetIdleTimer();
  const absoluteTimer = setTimeout(() => abort('absolute'), STREAM_ABSOLUTE_TIMEOUT_MS);

  // Timer byte pertama: berjalan dari sebelum fetch sampai byte body pertama
  // benar-benar dikonsumsi. Provider yang membuffer seluruh completion tidak
  // mengirim byte apa pun, jadi tertangkap di sini (bukan oleh timer idle) dan
  // hasilnya bisa dibedakan lewat abortReason.
  let firstByteTimer = null;
  const clearFirstByteTimer = () => {
    if (firstByteTimer) {
      clearTimeout(firstByteTimer);
      firstByteTimer = null;
    }
  };
  if (useStream && Number(firstByteTimeoutMs) > 0) {
    firstByteTimer = setTimeout(() => abort('first-byte'), Number(firstByteTimeoutMs));
  }

  let text = '';
  let reasoning = '';
  let finishReason = '';
  let reasoningChars = 0;
  let usage = null;
  let reader = null;
  let finished = false;

  const emit = (piece) => {
    if (!piece) return;
    text += piece;
    if (typeof onDelta === 'function') onDelta(piece);
  };

  // Kumpulkan teks penalaran sampai batas REASONING_MAX_CHARS; hanya bagian
  // yang benar-benar ditambahkan yang diteruskan ke onReasoning.
  const emitReasoning = (piece) => {
    if (typeof piece !== 'string' || !piece) return;
    const room = REASONING_MAX_CHARS - reasoning.length;
    if (room <= 0) return;
    const chunk = piece.length > room ? piece.slice(0, room) : piece;
    reasoning += chunk;
    if (typeof onReasoning === 'function') onReasoning(chunk);
  };

  // Terapkan satu payload hasil parse ke state + emitter. Dipakai jalur SSE
  // (handleLine) dan jalur body JSON utuh (gateway yang mengabaikan stream).
  const consumePayload = (payload) => {
    if (!payload || typeof payload !== 'object') return;

    if (cfg.protocol === 'ollama') {
      if (payload.message && typeof payload.message.content === 'string') {
        emit(payload.message.content);
      }
      if (payload.done || payload.done_reason) {
        finishReason = payload.done_reason || 'done';
        usage = { completion_tokens: payload.eval_count, prompt_tokens: payload.prompt_eval_count };
      }
      return;
    }

    let piece = '';
    if (cfg.protocol === 'gemini') {
      const candidate = payload.candidates && payload.candidates[0];
      const parts = candidate && candidate.content && Array.isArray(candidate.content.parts) ? candidate.content.parts : [];
      // Part dengan thought=true adalah penalaran model: kirim ke reasoning,
      // jangan dicampur ke teks jawaban.
      piece = parts.map((part) => {
        if (!part || typeof part.text !== 'string') return '';
        if (part.thought === true) {
          reasoningChars += part.text.length;
          emitReasoning(part.text);
          return '';
        }
        return part.text;
      }).join('');
      if (candidate && candidate.finishReason) finishReason = String(candidate.finishReason);
      if (payload.usageMetadata) usage = payload.usageMetadata;
    } else if (cfg.protocol === 'anthropic') {
      if (payload.type === 'content_block_delta' && payload.delta) {
        if (payload.delta.type === 'thinking_delta' && typeof payload.delta.thinking === 'string') {
          reasoningChars += payload.delta.thinking.length;
          emitReasoning(payload.delta.thinking);
        } else if (typeof payload.delta.text === 'string') {
          piece = payload.delta.text;
        }
      }
      // Bentuk non-streaming: { type:'message', content:[{type:'text'|'thinking', ...}] }.
      // Array kosong pada event message_start tidak menambah apa pun.
      if (Array.isArray(payload.content)) {
        for (const block of payload.content) {
          if (!block || typeof block !== 'object') continue;
          if (block.type === 'thinking' && typeof block.thinking === 'string') {
            reasoningChars += block.thinking.length;
            emitReasoning(block.thinking);
          } else if (block.type === 'text' && typeof block.text === 'string') {
            piece += block.text;
          }
        }
      }
      if (payload.type === 'message_delta') {
        if (payload.delta && payload.delta.stop_reason) finishReason = String(payload.delta.stop_reason);
        if (payload.usage) usage = payload.usage;
      } else if (payload.stop_reason) {
        finishReason = String(payload.stop_reason);
        if (payload.usage) usage = payload.usage;
      }
    } else {
      const choice = payload.choices && payload.choices[0];
      if (choice) {
        if (choice.finish_reason) finishReason = String(choice.finish_reason);
        const delta = choice.delta || {};
        if (typeof delta.reasoning_content === 'string') {
          reasoningChars += delta.reasoning_content.length;
          emitReasoning(delta.reasoning_content);
        } else if (typeof delta.reasoning === 'string') {
          reasoningChars += delta.reasoning.length;
          emitReasoning(delta.reasoning);
        }
        if (choice.message && typeof choice.message.reasoning_content === 'string') {
          reasoningChars += choice.message.reasoning_content.length;
          emitReasoning(choice.message.reasoning_content);
        } else if (choice.message && typeof choice.message.reasoning === 'string') {
          reasoningChars += choice.message.reasoning.length;
          emitReasoning(choice.message.reasoning);
        }
        if (delta && typeof delta.content === 'string') piece = delta.content;
        else if (choice.message && typeof choice.message.content === 'string') piece = choice.message.content;
      }
      if (payload.usage) usage = payload.usage;
    }

    emit(piece);
  };

  const handleLine = (rawLine) => {
    const line = String(rawLine == null ? '' : rawLine).replace(/\r$/, '');
    if (!line.trim()) return false;

    if (cfg.protocol === 'ollama') {
      let payload;
      try {
        payload = JSON.parse(line);
      } catch (err) {
        return false;
      }
      if (payload && payload.error) {
        throw new ProviderError(
          'Provider Ollama: ' + truncate(redactKey(String(payload.error), cfg.apiKey), 300),
          'PROVIDER_HTTP'
        );
      }
      consumePayload(payload);
      return Boolean(payload && payload.done);
    }

    if (!line.startsWith('data:')) return false;
    const dataStr = line.slice(5).trim();
    if (!dataStr) return false;
    if (dataStr === '[DONE]') return true;

    let payload;
    try {
      payload = JSON.parse(dataStr);
    } catch (err) {
      return false;
    }

    if (cfg.protocol === 'gemini') {
      if (payload && payload.error) {
        throw new ProviderError(
          'Provider AI: ' + truncate(redactKey(String(payload.error.message || JSON.stringify(payload.error)), cfg.apiKey), 300),
          'PROVIDER_HTTP',
          Number(payload.error.status) || undefined
        );
      }
    } else if (cfg.protocol === 'anthropic') {
      if (payload && payload.type === 'error') {
        const detail = payload.error && payload.error.message ? payload.error.message : JSON.stringify(payload.error);
        throw new ProviderError(
          'Provider AI: ' + truncate(redactKey(String(detail), cfg.apiKey), 300),
          'PROVIDER_HTTP',
          payload.error ? Number(payload.error.status) || undefined : undefined
        );
      }
    } else if (payload && payload.error) {
      throw new ProviderError(
        'Provider AI: ' + truncate(redactKey(String(payload.error.message || JSON.stringify(payload.error)), cfg.apiKey), 300),
        'PROVIDER_HTTP',
        Number(payload.error.status) || undefined
      );
    }

    consumePayload(payload);
    return false;
  };

  try {
    const response = await fetch(request.url, {
      method: 'POST',
      headers: request.headers,
      body: JSON.stringify(request.body),
      redirect: 'manual',
      signal: controller.signal
    });
    // Respons HTTP awal sudah diterima: mulai hitung ulang jendela idle.
    resetIdleTimer();

    if (isRedirectResponse(response)) {
      throw redirectError(response);
    }

    if (!response.ok) {
      const bodyText = await safeReadBody(response);
      throw httpError(response.status, bodyText, cfg.apiKey);
    }

    // Sebagian gateway "OpenAI-compatible" mengabaikan stream:true dan membalas
    // satu body JSON utuh (content-type: application/json). Tanpa cabang ini
    // byte JSON tersebut akan diproses sebagai baris SSE dan hasilnya kosong.
    let contentType = '';
    try {
      contentType = String(
        response.headers && typeof response.headers.get === 'function'
          ? (response.headers.get('content-type') || '')
          : ''
      ).toLowerCase();
    } catch (err) {
      contentType = '';
    }

    if (!useStream || contentType.indexOf('application/json') !== -1) {
      // Mode non-streaming atau gateway sudah membalas header 200 OK JSON:
      // hentikan timer first-byte agar pembacaan body JSON utuh diatur oleh
      // idleTimer (timeoutMs) dan absoluteTimer, bukan dianggap stream bisu.
      clearFirstByteTimer();
      resetIdleTimer();
      const raw = await response.text();

      let payload = null;
      try {
        payload = JSON.parse(raw);
      } catch (err) {
        payload = null;
      }

      if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
        consumePayload(payload);
      } else {
        // Bukan JSON valid: jangan buang respons, proses sebagai baris biasa.
        for (const line of String(raw).split('\n')) {
          if (handleLine(line)) break;
        }
      }

      finished = true;
      return { text, aborted: false, abortReason: '', finishReason, reasoning, reasoningChars, usage };
    }

    if (!response.body) {
      const raw = await response.text();
      clearFirstByteTimer();
      for (const line of String(raw).split('\n')) {
        if (handleLine(line)) break;
      }
      finished = true;
    } else {
      reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let streamDone = false;

      while (!streamDone) {
        const { value, done } = await reader.read();
        if (done) break;
        clearFirstByteTimer();
        resetIdleTimer();
        buffer += decoder.decode(value, { stream: true });

        let newlineIndex;
        while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, newlineIndex);
          buffer = buffer.slice(newlineIndex + 1);
          if (handleLine(line)) {
            streamDone = true;
            break;
          }
        }
      }

      if (!streamDone && buffer.trim()) handleLine(buffer);
      finished = true;
    }
  } catch (err) {
    if (controller.signal.aborted) {
      return { text, aborted: true, abortReason: abortReason || 'aborted', finishReason, reasoning, reasoningChars, usage };
    }
    if (err instanceof ProviderError) throw err;
    throw wrapFetchError(err, cfg.apiKey);
  } finally {
    clearTimeout(idleTimer);
    clearTimeout(absoluteTimer);
    clearFirstByteTimer();
    if (signal) signal.removeEventListener('abort', onExternalAbort);
    if (reader && !finished) {
      try {
        Promise.resolve(reader.cancel()).catch(() => {});
      } catch (err) {
        // abaikan
      }
    }
  }

  return { text, aborted: false, abortReason: '', finishReason, reasoning, reasoningChars, usage };
}

/**
 * Wrapper non-streaming untuk tombol "Test Koneksi" di panel admin.
 * @param {object} settings
 * @param {Array<{role: string, content: string}>} messages
 * @param {object} [opts]
 * @returns {Promise<{text: string}>}
 */
async function completeChat(settings, messages, opts = {}) {
  const options = Object.assign({}, opts);
  delete options.onDelta;
  const result = await streamChat(settings, messages, options);
  return {
    text: result.text,
    aborted: Boolean(result.aborted),
    abortReason: result.abortReason || '',
    finishReason: result.finishReason || '',
    reasoning: result.reasoning || '',
    reasoningChars: result.reasoningChars || 0
  };
}

module.exports = {
  PROTOCOLS,
  PROVIDER_PRESETS,
  ProviderError,
  normalizeSettings,
  maskApiKey,
  validateBaseUrl,
  buildChatRequest,
  buildModelsRequest,
  parseModelsResponse,
  listModels,
  streamChat,
  completeChat
};
