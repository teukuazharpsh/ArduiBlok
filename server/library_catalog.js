// ============================================================
// library_catalog.js — Indeks katalog library Arduino in-memory
// ------------------------------------------------------------
// Tujuan:
//  - Menghindari spawn `arduino-cli lib search` pada SETIAP ketikan
//    (biaya ±5-6 detik per panggilan karena memuat seluruh index).
//  - Membangun indeks ringkas SEKALI di background, lalu melayani
//    pencarian dalam hitungan milidetik.
//  - Memberi ranking relevansi + toleransi typo (fuzzy) agar hasil
//    lebih akurat daripada substring sederhana.
// ============================================================

'use strict';

const { execFile } = require('child_process');

// ── Konfigurasi ─────────────────────────────────────────────
const CATALOG_TTL_MS = 6 * 60 * 60 * 1000;   // refresh katalog tiap 6 jam
const MAX_RESULTS = 200;                      // batas hasil agar UI tetap ringan
const MAX_FUZZY_TERM_LEN = 24;                // batasi biaya fuzzy untuk term panjang

// ── State internal ──────────────────────────────────────────
let entries = [];            // array entri ringkas
let byName = new Map();      // name(lower) -> entry
let categoryIndex = new Map(); // category(lower) -> [entry]
let builtAt = 0;
let building = null;         // Promise saat build berjalan
let lastError = null;

// ── Util ────────────────────────────────────────────────────
function normalize(str) {
    return String(str || '')
        .toLowerCase()
        .replace(/[_\-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function tokenize(str) {
    return normalize(str).split(' ').filter(Boolean);
}

// Tokenisasi nama yang juga memecah camelCase/PascalCase, sehingga
// "ArduinoJson" -> ["arduino","json"] dan "NeoPixel" -> ["neo","pixel"].
// Ini membuat pencarian "json"/"pixel" mengenali library populer yang
// namanya menyambung tanpa pemisah.
function tokenizeName(str) {
    const spaced = String(str || '')
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
    return tokenize(spaced);
}

// Jarak Levenshtein dengan batas (early-exit) untuk fuzzy typo
function levenshtein(a, b, maxDist) {
    const al = a.length;
    const bl = b.length;
    if (Math.abs(al - bl) > maxDist) return maxDist + 1;
    if (al === 0) return bl;
    if (bl === 0) return al;

    let prev = new Array(bl + 1);
    let curr = new Array(bl + 1);
    for (let j = 0; j <= bl; j++) prev[j] = j;

    for (let i = 1; i <= al; i++) {
        curr[0] = i;
        let rowMin = curr[0];
        const ca = a.charCodeAt(i - 1);
        for (let j = 1; j <= bl; j++) {
            const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
            let v = prev[j - 1] + cost;
            const del = prev[j] + 1;
            const ins = curr[j - 1] + 1;
            if (del < v) v = del;
            if (ins < v) v = ins;
            curr[j] = v;
            if (v < rowMin) rowMin = v;
        }
        if (rowMin > maxDist) return maxDist + 1; // seluruh baris sudah melebihi batas
        const tmp = prev; prev = curr; curr = tmp;
    }
    return prev[bl];
}

// Apakah `term` cocok secara fuzzy dengan salah satu token target
function fuzzyTokenMatch(term, targetTokens, maxDist) {
    if (term.length < 3 || term.length > MAX_FUZZY_TERM_LEN) return false;
    for (let i = 0; i < targetTokens.length; i++) {
        const tok = targetTokens[i];
        if (!tok) continue;
        if (tok === term) return true;
        if (Math.abs(tok.length - term.length) > maxDist) continue;
        if (levenshtein(term, tok, maxDist) <= maxDist) return true;
    }
    return false;
}

// ── Build indeks dari arduino-cli ───────────────────────────
function buildCatalog() {
    if (building) return building;

    building = new Promise((resolve) => {
        const started = Date.now();
        // Query kosong = seluruh katalog. --omit-releases-details memangkas
        // ukuran output drastis (13 MB vs 80 MB) sehingga parse jauh lebih cepat.
        execFile(
            'arduino-cli',
            ['lib', 'search', '', '--format', 'json', '--omit-releases-details'],
            { timeout: 120000, maxBuffer: 300 * 1024 * 1024 },
            (error, stdout) => {
                if (error || !stdout) {
                    lastError = error ? error.message : 'Output kosong dari arduino-cli';
                    console.warn('[library-catalog] Gagal membangun indeks:', lastError);
                    building = null;
                    return resolve(false);
                }

                try {
                    const data = JSON.parse(stdout);
                    const libs = Array.isArray(data.libraries) ? data.libraries : [];
                    const nextEntries = [];
                    const nextByName = new Map();
                    const nextByCategory = new Map();

                    for (let i = 0; i < libs.length; i++) {
                        const item = libs[i];
                        const name = item.name || '';
                        if (!name) continue;

                        const rel = item.latest || (item.releases ? Object.values(item.releases)[0] : null) || {};
                        const category = rel.category || 'Uncategorized';
                        const header = (rel.provides_includes && rel.provides_includes.length > 0)
                            ? rel.provides_includes[0]
                            : (name.replace(/\s+/g, '') + '.h');

                        // Jumlah versi rilis dipakai sebagai proksi popularitas/kematangan
                        const versionCount = item.available_versions
                            ? item.available_versions.length
                            : (item.releases ? Object.keys(item.releases).length : 1);

                        const entry = {
                            name: name,
                            author: rel.author || rel.maintainer || 'Arduino Contributor',
                            version: rel.version || '1.0.0',
                            sentence: rel.sentence || rel.paragraph || ('Library ' + name + ' untuk Arduino.'),
                            category: category,
                            header: header,
                            exampleInclude: '#include <' + header + '>',
                            // field pra-komputasi untuk pencarian cepat
                            _name: normalize(name),
                            _nameCompact: normalize(name).replace(/ /g, ''),
                            _author: normalize(rel.author || rel.maintainer || ''),
                            _sentence: normalize(rel.sentence || rel.paragraph || ''),
                            _header: normalize(header),
                            // Dua bentuk token: mentah (kata utuh) dan pecahan camelCase.
                            // Keduanya dipakai agar "NeoPixel" cocok untuk "neopixel"
                            // (mentah) sekaligus "pixel" (pecahan).
                            _nameTokens: tokenize(name),
                            _nameCamelTokens: tokenizeName(name),
                            _authorTokens: tokenize(rel.author || rel.maintainer || ''),
                            _sentenceTokens: tokenize(rel.sentence || rel.paragraph || ''),
                            _headerTokens: tokenize(header),
                            _headerCamelTokens: tokenizeName(header),
                            _popularity: Math.min(12, versionCount)
                        };

                        nextEntries.push(entry);
                        const key = entry._name;
                        if (!nextByName.has(key)) nextByName.set(key, entry);

                        const catKey = normalize(category);
                        if (!nextByCategory.has(catKey)) nextByCategory.set(catKey, []);
                        nextByCategory.get(catKey).push(entry);
                    }

                    entries = nextEntries;
                    byName = nextByName;
                    categoryIndex = nextByCategory;
                    builtAt = Date.now();
                    lastError = null;
                    console.log('[library-catalog] Indeks siap: ' + entries.length +
                        ' library dalam ' + (Date.now() - started) + ' ms.');
                    resolve(true);
                } catch (parseErr) {
                    lastError = parseErr.message;
                    console.warn('[library-catalog] Parse error:', parseErr.message);
                    resolve(false);
                } finally {
                    building = null;
                }
            }
        );
    });

    return building;
}

// Pastikan indeks tersedia; jika belum, bangun (sekali) dan tunggu.
function ensureCatalog() {
    if (entries.length > 0 && (Date.now() - builtAt) < CATALOG_TTL_MS) {
        return Promise.resolve(true);
    }
    return buildCatalog();
}

// ── Pencarian & ranking ────────────────────────────────────
function scoreEntry(entry, terms, featuredSet, allowFuzzy) {
    let score = 0;

    for (let t = 0; t < terms.length; t++) {
        const term = terms[t];
        let termScore = 0;

        // Urutan relevansi: nama persis > token nama persis > prefix nama >
        // prefix token > substring > header/author/deskripsi > fuzzy typo.
        const nameTokenExact = entry._nameTokens.indexOf(term) !== -1 ||
            entry._nameCamelTokens.indexOf(term) !== -1;
        const nameTokenPrefix = entry._nameTokens.some(tok => tok.startsWith(term)) ||
            entry._nameCamelTokens.some(tok => tok.startsWith(term));
        const headerTokenPrefix = entry._headerTokens.some(tok => tok.startsWith(term)) ||
            entry._headerCamelTokens.some(tok => tok.startsWith(term));

        if (entry._nameCompact === term) termScore = 130;
        else if (entry._name === term) termScore = 125;
        else if (nameTokenExact) termScore = 100;
        else if (entry._nameCompact.startsWith(term)) termScore = 90;
        else if (entry._name.startsWith(term)) termScore = 88;
        else if (nameTokenPrefix) termScore = 70;
        else if (entry._name.includes(term)) termScore = 55;
        else if (headerTokenPrefix) termScore = 45;
        else if (entry._authorTokens.some(tok => tok.startsWith(term))) termScore = 35;
        else if (entry._sentence.includes(term)) termScore = 20;
        else if (allowFuzzy) {
            // Fallback fuzzy (toleransi typo). Hanya dijalankan pada fase kedua
            // (saat hasil pasti masih sedikit) agar query umum tetap cepat.
            // Dibandingkan terhadap nama utuh tanpa spasi agar typo pada nama
            // menyambung (mis. "liquidcristal") tetap menemukan "LiquidCrystal".
            const maxDist = term.length >= 6 ? 2 : 1;
            if (levenshtein(term, entry._nameCompact, maxDist) <= maxDist) termScore = 60;
            else if (fuzzyTokenMatch(term, entry._nameTokens, maxDist) ||
                fuzzyTokenMatch(term, entry._nameCamelTokens, maxDist)) termScore = 30;
            else if (fuzzyTokenMatch(term, entry._headerTokens, maxDist) ||
                fuzzyTokenMatch(term, entry._headerCamelTokens, maxDist)) termScore = 22;
            else if (fuzzyTokenMatch(term, entry._authorTokens, maxDist)) termScore = 15;
            else if (fuzzyTokenMatch(term, entry._sentenceTokens, maxDist)) termScore = 8;
        }

        if (termScore === 0) return 0; // semua term wajib cocok (AND)
        score += termScore;
    }

    // Bonus kecil: nama lebih pendek cenderung lebih tepat sasaran
    score += Math.max(0, 10 - Math.floor(entry._name.length / 8));
    // Bonus popularitas: library dengan banyak rilis versi biasanya lebih
    // matang/umum dipakai, sehingga layak naik peringkat.
    score += entry._popularity || 0;
    // Bonus kurasi: library yang tercantum di daftar populer ArduiBlok
    // (mis. ArduinoJson, Adafruit NeoPixel) diprioritaskan.
    if (featuredSet && featuredSet.has(entry._name)) score += 25;
    return score;
}

function toPublic(entry, installedSet) {
    return {
        name: entry.name,
        author: entry.author,
        version: entry.version,
        sentence: entry.sentence,
        category: entry.category,
        header: entry.header,
        exampleInclude: entry.exampleInclude,
        installed: installedSet ? installedSet.has(entry._name) : false
    };
}

/**
 * Cari library.
 * @param {string} rawQuery  kata kunci dari pengguna
 * @param {string} category  kategori (nama resmi Arduino) atau 'all'
 * @param {Set<string>} installedSet  nama library terpasang (sudah dinormalisasi)
 * @returns {{libraries:Array, total:number, ready:boolean}}
 */
function search(rawQuery, category, installedSet, featuredSet) {
    const query = normalize(rawQuery);
    const catKey = normalize(category);
    const hasCategory = catKey && catKey !== 'all';
    const terms = query ? query.split(' ').filter(Boolean) : [];

    // Kandidat awal: seluruh katalog atau hanya kategori terpilih
    let pool = entries;
    if (hasCategory) {
        pool = categoryIndex.get(catKey) || [];
    }

    // Tanpa query: tampilkan katalog (atau isi kategori) apa adanya
    if (terms.length === 0) {
        const list = pool.slice(0, MAX_RESULTS).map(e => toPublic(e, installedSet));
        return { libraries: list, total: pool.length, ready: true };
    }

    // Fase 1: pencocokan pasti/prefix (cepat, tanpa fuzzy).
    const scored = [];
    for (let i = 0; i < pool.length; i++) {
        const s = scoreEntry(pool[i], terms, featuredSet, false);
        if (s > 0) scored.push({ entry: pool[i], score: s });
    }

    // Fase 2: hanya jika hasil pasti sedikit, jalankan fuzzy untuk menangkap
    // typo. Ini menjaga query umum tetap di kisaran puluhan milidetik.
    if (scored.length < 8) {
        const seen = new Set(scored.map(x => x.entry._name));
        for (let i = 0; i < pool.length; i++) {
            const e = pool[i];
            if (seen.has(e._name)) continue;
            const s = scoreEntry(e, terms, featuredSet, true);
            if (s > 0) {
                scored.push({ entry: e, score: s });
                seen.add(e._name);
            }
        }
    }

    scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return a.entry._name.length - b.entry._name.length;
    });

    const total = scored.length;
    const list = scored.slice(0, MAX_RESULTS).map(x => toPublic(x.entry, installedSet));
    return { libraries: list, total: total, ready: true };
}

function getStatus() {
    return {
        ready: entries.length > 0,
        count: entries.length,
        builtAt: builtAt,
        ageMs: builtAt ? Date.now() - builtAt : null,
        building: !!building,
        lastError: lastError
    };
}

module.exports = {
    ensureCatalog,
    buildCatalog,
    search,
    getStatus,
    normalize,
    MAX_RESULTS
};
