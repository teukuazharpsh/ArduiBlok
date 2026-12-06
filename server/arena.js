const express = require('express');
const crypto = require('crypto');

const router = express.Router();

// In-memory store untuk room Arena Pertandingan
const rooms = new Map();
const ROOM_TTL_MS = 4 * 60 * 60 * 1000; // 4 jam

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function cleanupExpiredRooms() {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    if (now - room.updatedAt > ROOM_TTL_MS) {
      for (const res of room.clients) {
        try { res.end(); } catch (e) {}
      }
      rooms.delete(code);
    }
  }
}
setInterval(cleanupExpiredRooms, 15 * 60 * 1000).unref();

function sanitizeSlotSummary(p) {
  if (!p) {
    return {
      connected: false,
      ready: false,
      playerName: null,
      trailColor: null,
      submittedAt: null
    };
  }
  return {
    connected: true,
    ready: Boolean(p.hex),
    playerName: p.playerName || 'Pemain',
    trailColor: p.trailColor || '#0ea5e9',
    submittedAt: p.submittedAt || null
  };
}

function getRoomSummary(room) {
  return {
    code: room.code,
    matchState: room.matchState,
    speedFactor: room.speedFactor,
    layout: room.layout,
    telemetry: room.telemetry,
    players: {
      1: sanitizeSlotSummary(room.players[1]),
      2: sanitizeSlotSummary(room.players[2])
    }
  };
}

function broadcastEvent(room, eventName, payload) {
  const dataStr = 'event: ' + eventName + '\ndata: ' + JSON.stringify(payload) + '\n\n';
  for (const res of room.clients) {
    try {
      res.write(dataStr);
    } catch (e) {
      room.clients.delete(res);
    }
  }
}

// 1. Operator membuat room pertandingan baru
router.post('/create', (req, res) => {
  const code = generateRoomCode();
  const operatorSecret = crypto.randomBytes(16).toString('hex');
  const room = {
    code,
    operatorSecret,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    matchState: 'idle', // 'idle' | 'running' | 'paused'
    speedFactor: 1,
    layout: null,
    telemetry: null,
    players: {
      1: null,
      2: null
    },
    clients: new Set()
  };
  rooms.set(code, room);
  res.json({
    success: true,
    code,
    operatorSecret,
    room: getRoomSummary(room)
  });
});

// 2. Pemain bergabung ke room menggunakan kode pertandingan
router.post('/:code/join', (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const room = rooms.get(code);
  if (!room) {
    return res.status(404).json({ success: false, error: 'Kode pertandingan tidak ditemukan.' });
  }

  const clientId = String((req.body && req.body.clientId) || '').trim() || crypto.randomUUID();
  const playerName = String((req.body && req.body.playerName) || 'Pemain').trim().slice(0, 40) || 'Pemain';

  // Cek apakah clientId sudah pernah bergabung di slot 1 atau 2
  let assignedSlot = null;
  if (room.players[1] && room.players[1].clientId === clientId) assignedSlot = 1;
  else if (room.players[2] && room.players[2].clientId === clientId) assignedSlot = 2;
  else if (!room.players[1]) assignedSlot = 1;
  else if (!room.players[2]) assignedSlot = 2;

  if (!assignedSlot) {
    return res.status(409).json({ success: false, error: 'Arena sudah penuh (Pemain 1 & Pemain 2 sudah terisi).' });
  }

  const existing = room.players[assignedSlot];
  room.players[assignedSlot] = {
    clientId,
    playerName,
    trailColor: (existing && existing.trailColor) || (assignedSlot === 1 ? '#0ea5e9' : '#ef4444'),
    hex: existing ? existing.hex : null,
    robotConfig: existing ? existing.robotConfig : null,
    physicsParams: existing ? existing.physicsParams : null,
    sensorConfig: existing ? existing.sensorConfig : null,
    customRobotData: existing ? existing.customRobotData : null,
    submittedAt: existing ? existing.submittedAt : null
  };
  room.updatedAt = Date.now();

  const summary = getRoomSummary(room);
  broadcastEvent(room, 'room_update', summary);
  res.json({
    success: true,
    code,
    slot: assignedSlot,
    clientId,
    room: summary
  });
});

// 3. Pemain keluar dari slotnya
router.post('/:code/leave', (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const room = rooms.get(code);
  if (!room) return res.json({ success: true });

  const clientId = String((req.body && req.body.clientId) || '').trim();
  const slot = Number(req.body && req.body.slot);
  if ((slot === 1 || slot === 2) && room.players[slot] && room.players[slot].clientId === clientId) {
    room.players[slot] = null;
    room.updatedAt = Date.now();
    const summary = getRoomSummary(room);
    broadcastEvent(room, 'room_update', summary);
  }
  res.json({ success: true });
});

// 4. Pemain mengirim program (.hex) + konfigurasi robot + warna jejak ke Arena
router.post('/:code/submit', (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const room = rooms.get(code);
  if (!room) {
    return res.status(404).json({ success: false, error: 'Kode pertandingan tidak ditemukan.' });
  }

  const body = req.body || {};
  const clientId = String(body.clientId || '').trim();
  const slot = Number(body.slot);
  if (slot !== 1 && slot !== 2) {
    return res.status(400).json({ success: false, error: 'Slot pemain tidak valid.' });
  }
  const current = room.players[slot];
  if (!current || (clientId && current.clientId !== clientId)) {
    return res.status(403).json({ success: false, error: 'Sesi pemain tidak cocok dengan slot ini.' });
  }

  if (body.playerName) current.playerName = String(body.playerName).trim().slice(0, 40);
  if (body.trailColor) current.trailColor = String(body.trailColor);
  if (body.hex) {
    current.hex = String(body.hex);
    current.submittedAt = Date.now();
  }
  if (body.robotConfig) current.robotConfig = body.robotConfig;
  if (body.physicsParams) current.physicsParams = body.physicsParams;
  if (body.sensorConfig) current.sensorConfig = body.sensorConfig;
  if (body.customRobotData !== undefined) current.customRobotData = body.customRobotData;
  if (body.pickPlaceConfig !== undefined) current.pickPlaceConfig = body.pickPlaceConfig;
  room.updatedAt = Date.now();

  const summary = getRoomSummary(room);
  broadcastEvent(room, 'player_submit', {
    slot,
    player: current,
    room: summary
  });
  res.json({ success: true, room: summary });
});

// 5. Operator memperbarui tata letak (Track, Start P1/P2, Finish, CP/Box/DropZone + owner)
router.post('/:code/layout', (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const room = rooms.get(code);
  if (!room) return res.status(404).json({ success: false, error: 'Room tidak ditemukan.' });

  const body = req.body || {};
  if (body.operatorSecret !== room.operatorSecret) {
    return res.status(403).json({ success: false, error: 'Hanya Operator yang dapat mengubah tata letak Arena.' });
  }

  room.layout = body.layout || null;
  room.updatedAt = Date.now();
  broadcastEvent(room, 'layout_update', { layout: room.layout });
  res.json({ success: true });
});

// 6. Operator mengendalikan jalannya pertandingan (start / pause / reset / speed)
router.post('/:code/control', (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const room = rooms.get(code);
  if (!room) return res.status(404).json({ success: false, error: 'Room tidak ditemukan.' });

  const body = req.body || {};
  if (body.operatorSecret !== room.operatorSecret) {
    return res.status(403).json({ success: false, error: 'Hanya Operator yang dapat mengendalikan pertandingan.' });
  }

  const action = String(body.action || '');
  if (action === 'start') room.matchState = 'running';
  else if (action === 'pause') room.matchState = 'paused';
  else if (action === 'reset') {
    room.matchState = 'idle';
    room.telemetry = null;
  }
  if (body.speedFactor) {
    room.speedFactor = Number(body.speedFactor) || 1;
  }
  room.updatedAt = Date.now();
  broadcastEvent(room, 'control', {
    action,
    matchState: room.matchState,
    speedFactor: room.speedFactor
  });
  res.json({ success: true, matchState: room.matchState });
});

// 7. Operator menyiarkan telemetri & pemenang ke pemain
router.post('/:code/telemetry', (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const room = rooms.get(code);
  if (!room) return res.status(404).json({ success: false, error: 'Room tidak ditemukan.' });

  const body = req.body || {};
  if (body.operatorSecret !== room.operatorSecret) {
    return res.status(403).json({ success: false, error: 'Hanya Operator yang dapat mengirim telemetri.' });
  }

  room.telemetry = body.telemetry || null;
  room.updatedAt = Date.now();
  broadcastEvent(room, 'telemetry', { telemetry: room.telemetry });
  res.json({ success: true });
});

// 7b. Pemain mengembalikan robotnya sendiri ke Checkpoint terakhir
router.post('/:code/retry-cp', (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const room = rooms.get(code);
  if (!room) return res.status(404).json({ success: false, error: 'Room tidak ditemukan.' });

  const body = req.body || {};
  const clientId = String(body.clientId || '').trim();
  const slot = Number(body.slot);
  if (slot !== 1 && slot !== 2) {
    return res.status(400).json({ success: false, error: 'Slot pemain tidak valid.' });
  }
  const current = room.players[slot];
  if (!current || (clientId && current.clientId !== clientId)) {
    return res.status(403).json({ success: false, error: 'Sesi pemain tidak cocok dengan slot ini.' });
  }

  room.updatedAt = Date.now();
  broadcastEvent(room, 'player_retry_cp', { slot });
  res.json({ success: true });
});

// 7c. Pemain menggeser/memutar posisi robotnya sendiri di Arena (tombol/panah keyboard)
router.post('/:code/nudge', (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const room = rooms.get(code);
  if (!room) return res.status(404).json({ success: false, error: 'Room tidak ditemukan.' });

  const body = req.body || {};
  const clientId = String(body.clientId || '').trim();
  const slot = Number(body.slot);
  if (slot !== 1 && slot !== 2) {
    return res.status(400).json({ success: false, error: 'Slot pemain tidak valid.' });
  }
  const current = room.players[slot];
  if (!current || (clientId && current.clientId !== clientId)) {
    return res.status(403).json({ success: false, error: 'Sesi pemain tidak cocok dengan slot ini.' });
  }

  const dxMm = Math.max(-100, Math.min(100, Number(body.dxMm) || 0));
  const dyMm = Math.max(-100, Math.min(100, Number(body.dyMm) || 0));
  const deltaDeg = Math.max(-90, Math.min(90, Number(body.deltaDeg) || 0));
  room.updatedAt = Date.now();
  broadcastEvent(room, 'player_nudge', { slot, dxMm, dyMm, deltaDeg });
  res.json({ success: true });
});

// 7d. Pemain menjalankan kembali robotnya setelah Retry CP (hanya jika Operator sudah memulai balapan)
router.post('/:code/resume', (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const room = rooms.get(code);
  if (!room) return res.status(404).json({ success: false, error: 'Room tidak ditemukan.' });

  const body = req.body || {};
  const clientId = String(body.clientId || '').trim();
  const slot = Number(body.slot);
  if (slot !== 1 && slot !== 2) {
    return res.status(400).json({ success: false, error: 'Slot pemain tidak valid.' });
  }
  const current = room.players[slot];
  if (!current || (clientId && current.clientId !== clientId)) {
    return res.status(403).json({ success: false, error: 'Sesi pemain tidak cocok dengan slot ini.' });
  }
  if (room.matchState !== 'running') {
    return res.status(403).json({ success: false, error: 'Pertandingan belum dimulai oleh Operator.' });
  }

  room.updatedAt = Date.now();
  broadcastEvent(room, 'player_resume', { slot });
  res.json({ success: true });
});

// 8. Ambil state room (Operator mendapat data lengkap pemain termasuk hex)
router.get('/:code', (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const room = rooms.get(code);
  if (!room) return res.status(404).json({ success: false, error: 'Room tidak ditemukan.' });

  const secret = String(req.query.secret || '');
  const isOperator = secret && secret === room.operatorSecret;
  res.json({
    success: true,
    room: getRoomSummary(room),
    fullPlayers: isOperator ? room.players : undefined
  });
});

// 9. SSE stream untuk pembaruan real-time (Operator & Pemain)
router.get('/:code/events', (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const room = rooms.get(code);
  if (!room) {
    return res.status(404).json({ success: false, error: 'Room tidak ditemukan.' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  room.clients.add(res);
  res.write('event: room_update\ndata: ' + JSON.stringify(getRoomSummary(room)) + '\n\n');

  const keepAlive = setInterval(() => {
    try { res.write(': ping\n\n'); } catch (e) {}
  }, 20000);

  req.on('close', () => {
    clearInterval(keepAlive);
    room.clients.delete(res);
  });
});

module.exports = { router };
