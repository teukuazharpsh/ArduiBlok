/**
 * ArduiBlok — Manajer SKILL.md untuk Asisten AI (server/ai_skills.js)
 * Menyimpan skill terstruktur per folder: server/data/ai_skills/<slug>/SKILL.md.
 * Mendukung progressive disclosure: skill mode 'always' selalu dimuat,
 * sedangkan mode 'auto' dimuat hanya saat relevan dengan pesan/kode pengguna.
 */

const fs = require('fs');
const path = require('path');

const BASE_DIR = path.join(__dirname, 'data', 'ai_skills');
const SLUG_PATTERN = /^[a-z0-9][a-z0-9_-]{1,47}$/;

const MAX_SKILLS = 30;
const MAX_SKILL_CHARS = 12000;
const MAX_INJECTED_SKILLS = 2;
const MAX_INJECTED_CHARS = 3200;

let cachedSkills = null;

function slugify(value) {
  const cleaned = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned;
}

function assertSlug(slug) {
  if (typeof slug !== 'string' || !SLUG_PATTERN.test(slug)) {
    const err = new Error('Slug skill harus huruf kecil/angka/tanda hubung (2-48 karakter).');
    err.code = 'INVALID_SLUG';
    throw err;
  }
  return slug;
}

function parseKeywords(raw) {
  if (!raw) return [];
  const cleaned = String(raw).trim().replace(/^\[|\]$/g, '');
  return cleaned
    .split(',')
    .map((k) => k.trim().replace(/^['"]|['"]$/g, '').toLowerCase())
    .filter(Boolean)
    .slice(0, 20);
}

function parseSkillMarkdown(rawContent, fallbackSlug) {
  const raw = String(rawContent == null ? '' : rawContent).replace(/\r\n/g, '\n');
  const meta = {
    slug: fallbackSlug || '',
    name: fallbackSlug || 'skill',
    description: '',
    keywords: [],
    mode: 'auto',
    enabled: true
  };
  let body = raw.trim();

  const fmMatch = raw.match(/^---\s*\n([\s\S]*?)\n---\s*(?:\n([\s\S]*))?$/);
  if (fmMatch) {
    const fmLines = fmMatch[1].split('\n');
    for (const line of fmLines) {
      const idx = line.indexOf(':');
      if (idx === -1) continue;
      const key = line.slice(0, idx).trim().toLowerCase();
      const val = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
      if (key === 'name' && val) meta.name = val.slice(0, 64);
      else if (key === 'description') meta.description = val.slice(0, 200);
      else if (key === 'keywords') meta.keywords = parseKeywords(val);
      else if (key === 'mode') meta.mode = val.toLowerCase() === 'always' ? 'always' : 'auto';
      else if (key === 'enabled') meta.enabled = val.toLowerCase() !== 'false';
    }
    body = (fmMatch[2] || '').trim();
  }

  return {
    slug: meta.slug || slugify(meta.name) || 'skill',
    name: meta.name,
    description: meta.description,
    keywords: meta.keywords,
    mode: meta.mode,
    enabled: meta.enabled,
    body,
    raw
  };
}

function buildSkillMarkdown({ name, description, keywords, mode, enabled, body }) {
  const safeName = String(name || 'skill').replace(/\r?\n/g, ' ').trim().slice(0, 64);
  const safeDesc = String(description || '').replace(/\r?\n/g, ' ').trim().slice(0, 200);
  const kwList = Array.isArray(keywords)
    ? keywords.map((k) => String(k).trim()).filter(Boolean)
    : parseKeywords(keywords);
  const safeMode = mode === 'always' ? 'always' : 'auto';
  const safeEnabled = enabled !== false;
  const cleanBody = String(body || '').replace(/\r\n/g, '\n').trim();

  const lines = [
    '---',
    'name: ' + safeName,
    'description: ' + safeDesc,
    'keywords: ' + kwList.join(', '),
    'mode: ' + safeMode,
    'enabled: ' + (safeEnabled ? 'true' : 'false'),
    '---',
    '',
    cleanBody
  ];
  return lines.join('\n') + '\n';
}

const DEFAULT_SKILLS = [
  {
    slug: 'arduino-motor-safety',
    content: buildSkillMarkdown({
      name: 'arduino-motor-safety',
      description: 'Standar penulisan kode Arduino aman di ArduiBlok (tanpa library eksternal bermasalah & proteksi PWM)',
      keywords: ['motor', 'pwm', 'l293d', 'l298n', 'tb6612', 'afmotor', 'servo', 'pin'],
      mode: 'always',
      enabled: true,
      body: [
        '# Standar Kode Arduino ArduiBlok',
        '- Utamakan library bawaan Arduino (`Servo.h`, `Wire.h`, `SPI.h`). Hindari `AFMotor.h` kecuali user memintanya secara eksplisit, gunakan kontrol langsung `analogWrite` + `digitalWrite` untuk L293D/L298N/TB6612.',
        '- Selalu batasi nilai PWM motor menggunakan `constrain(speed, 0, 255)` atau `-255..255` sebelum dikirim ke pin.',
        '- Gunakan `millis()` untuk timing non-blocking bila robot perlu tetap membaca sensor secara real-time.',
        '- Saat memperbaiki program user, pertahankan nama fungsi dan mapping pin yang sudah ada kecuali memang salah.'
      ].join('\n')
    })
  },
  {
    slug: 'line-follower-navigation',
    content: buildSkillMarkdown({
      name: 'line-follower-navigation',
      description: 'Panduan strategi PID, kalibrasi sensor garis, persimpangan, dan lintasan hexagon',
      keywords: ['line follower', 'sensor', 'pid', 'hexagon', 'persimpangan', 'garis', 'belok', 'vertex', 'robot'],
      mode: 'auto',
      enabled: true,
      body: [
        '# Strategi Line Follower & Lintasan Kompleks (Hexagon / Persimpangan)',
        '- **Pembacaan Sensor:** Pisahkan threshold hitam/putih secara jelas dan tangani kondisi semua sensor lepas garis (gunakan memori arah belok terakhir / `lastError`).',
        '- **PID Responsif:** Hitung `error` terpusat (mis. bobot `-2, -1, 0, +1, +2`), terapkan `Kp`, `Kd`, dan batasi integral agar tidak terjadi *windup*.',
        '- **Melewati Hexagon / Persimpangan:**',
        '  - Bedakan sudut tumpul hexagon dengan garis lurus/simpang T memakai penghitung sudut (*vertex counter*) + jeda *debounce* (`millis()`) agar satu sudut tidak terhitung berkali-kali.',
        '  - Sediakan *soft timeout* atau kondisi keluar (*exit condition*) yang aman sehingga robot tidak terjebak di mode hexagon.',
        '- Berikan nilai konstanta awal yang realistis dan beri komentar bagian mana yang perlu di-tuning di lapangan.'
      ].join('\n')
    })
  }
];

function ensureInitialized() {
  if (fs.existsSync(BASE_DIR)) return;
  fs.mkdirSync(BASE_DIR, { recursive: true, mode: 0o700 });
  for (const item of DEFAULT_SKILLS) {
    const dir = path.join(BASE_DIR, item.slug);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), item.content, { encoding: 'utf8', mode: 0o600 });
  }
}

function loadAllSkills() {
  if (cachedSkills) return cachedSkills;
  ensureInitialized();
  const entries = fs.readdirSync(BASE_DIR, { withFileTypes: true });
  const list = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !SLUG_PATTERN.test(entry.name)) continue;
    const skillPath = path.join(BASE_DIR, entry.name, 'SKILL.md');
    if (!fs.existsSync(skillPath)) continue;
    try {
      const raw = fs.readFileSync(skillPath, 'utf8');
      const parsed = parseSkillMarkdown(raw, entry.name);
      const stat = fs.statSync(skillPath);
      list.push({
        slug: entry.name,
        name: parsed.name,
        description: parsed.description,
        keywords: parsed.keywords,
        mode: parsed.mode,
        enabled: parsed.enabled,
        body: parsed.body,
        raw: parsed.raw,
        chars: raw.length,
        updatedAt: stat.mtime.toISOString()
      });
    } catch (_) {}
  }
  list.sort((a, b) => a.slug.localeCompare(b.slug));
  cachedSkills = list;
  return list;
}

function invalidateCache() {
  cachedSkills = null;
}

function listSkills() {
  return loadAllSkills().map((s) => ({
    slug: s.slug,
    name: s.name,
    description: s.description,
    keywords: s.keywords,
    mode: s.mode,
    enabled: s.enabled,
    chars: s.chars,
    updatedAt: s.updatedAt
  }));
}

function getSkill(slug) {
  assertSlug(slug);
  const found = loadAllSkills().find((s) => s.slug === slug);
  return found ? Object.assign({}, found) : null;
}

function saveSkill(slugInput, payload) {
  const slug = assertSlug(slugInput);
  ensureInitialized();
  const existing = loadAllSkills();
  const isNew = !existing.some((s) => s.slug === slug);
  if (isNew && existing.length >= MAX_SKILLS) {
    const err = new Error('Batas maksimal ' + MAX_SKILLS + ' skill tercapai.');
    err.code = 'LIMIT_REACHED';
    throw err;
  }

  let content;
  if (payload && typeof payload.raw === 'string' && payload.raw.trim()) {
    const parsed = parseSkillMarkdown(payload.raw, slug);
    content = buildSkillMarkdown({
      name: payload.name || parsed.name || slug,
      description: payload.description !== undefined ? payload.description : parsed.description,
      keywords: payload.keywords !== undefined ? payload.keywords : parsed.keywords,
      mode: payload.mode !== undefined ? payload.mode : parsed.mode,
      enabled: payload.enabled !== undefined ? payload.enabled : parsed.enabled,
      body: parsed.body || payload.raw
    });
  } else {
    content = buildSkillMarkdown({
      name: (payload && payload.name) || slug,
      description: (payload && payload.description) || '',
      keywords: (payload && payload.keywords) || [],
      mode: (payload && payload.mode) || 'auto',
      enabled: payload && payload.enabled !== undefined ? payload.enabled : true,
      body: (payload && payload.body) || ''
    });
  }

  if (content.length > MAX_SKILL_CHARS) {
    const err = new Error('Ukuran SKILL.md melebihi batas ' + MAX_SKILL_CHARS + ' karakter.');
    err.code = 'TOO_LARGE';
    throw err;
  }

  const dir = path.join(BASE_DIR, slug);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, 'SKILL.md');
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, content, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, file);
  invalidateCache();
  return getSkill(slug);
}

function toggleSkill(slug, enabled) {
  const skill = getSkill(slug);
  if (!skill) return null;
  return saveSkill(slug, {
    name: skill.name,
    description: skill.description,
    keywords: skill.keywords,
    mode: skill.mode,
    enabled: Boolean(enabled),
    body: skill.body
  });
}

function deleteSkill(slug) {
  assertSlug(slug);
  const dir = path.join(BASE_DIR, slug);
  if (!fs.existsSync(dir)) return false;
  fs.rmSync(dir, { recursive: true, force: true });
  invalidateCache();
  return true;
}

function scoreSkillRelevance(skill, haystack) {
  if (!haystack) return 0;
  let score = 0;
  for (const kw of skill.keywords) {
    if (kw && haystack.includes(kw)) score += 3;
  }
  const nameTokens = String(skill.name || '').toLowerCase().split(/[\s_-]+/).filter((t) => t.length >= 3);
  for (const t of nameTokens) {
    if (haystack.includes(t)) score += 1;
  }
  return score;
}

function buildSkillsPromptBlock({ message, editorCode } = {}) {
  const enabledSkills = loadAllSkills().filter((s) => s.enabled && s.body);
  if (!enabledSkills.length) return { promptBlock: '', matchedSlugs: [] };

  const haystack = (
    String(message || '') +
    '\n' +
    String(editorCode || '').slice(0, 1500)
  ).toLowerCase();

  const alwaysSkills = enabledSkills.filter((s) => s.mode === 'always');
  const autoScored = enabledSkills
    .filter((s) => s.mode !== 'always')
    .map((s) => ({ skill: s, score: scoreSkillRelevance(s, haystack) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.skill);

  const selected = [];
  for (const s of alwaysSkills.concat(autoScored)) {
    if (selected.length >= MAX_INJECTED_SKILLS) break;
    if (!selected.some((x) => x.slug === s.slug)) {
      selected.push(s);
    }
  }

  if (!selected.length) return { promptBlock: '', matchedSlugs: [] };

  const parts = ['[SKILLS AI AKTIF — Ikuti panduan keahlian di bawah ini]'];
  let totalChars = parts[0].length;
  const matchedSlugs = [];

  for (const s of selected) {
    const section = '### Skill: ' + s.name + '\n' + s.body;
    if (totalChars + section.length + 2 > MAX_INJECTED_CHARS && matchedSlugs.length > 0) {
      break;
    }
    const clipped = section.length > MAX_INJECTED_CHARS - totalChars
      ? section.slice(0, Math.max(200, MAX_INJECTED_CHARS - totalChars - 1)) + '…'
      : section;
    parts.push(clipped);
    totalChars += clipped.length + 2;
    matchedSlugs.push(s.slug);
  }

  return {
    promptBlock: parts.join('\n\n'),
    matchedSlugs
  };
}

module.exports = {
  slugify,
  parseSkillMarkdown,
  listSkills,
  getSkill,
  saveSkill,
  toggleSkill,
  deleteSkill,
  buildSkillsPromptBlock
};
