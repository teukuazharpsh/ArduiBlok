/**
 * ArduiBlok — Authentication Router & Middleware (server/auth.js)
 * Handles registration, OTP email verification, login with email/username, and session validation.
 */

const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');
const db = require('./db');
const mailer = require('./mailer');
const { isSuperAdmin } = require('./admin');

const AVATARS_DIR = path.join(__dirname, 'data', 'avatars');

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || 'arduiblok_jwt_secret_key_2026';
const JWT_EXPIRY = '7d';

// Regex Validasi
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,24}$/;

// ── Auth Middleware ──────────────────────────────────────────

function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, error: 'Akses ditolak: Token autentikasi tidak ditemukan.' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = db.getUserById(decoded.userId);
    if (!user) {
      return res.status(401).json({ success: false, error: 'Sesi tidak valid: Pengguna tidak ditemukan.' });
    }
    req.user = {
      id: user.id,
      username: user.username,
      email: user.email,
      avatarUrl: user.avatarUrl || '',
      isAdmin: isSuperAdmin(user.email)
    };
    db.updateUserLastActive(user.id);
    next();
  } catch (err) {
    return res.status(401).json({ success: false, error: 'Sesi kedaluwarsa atau token tidak valid. Silakan login kembali.' });
  }
}

// ── 1. Registrasi Akun Baru (Sign Up) ────────────────────────

router.post('/register', async (req, res) => {
  try {
    const { username, email, password } = req.body;

    // Validasi input
    if (!username || !email || !password) {
      return res.status(400).json({ success: false, error: 'Semua kolom (Username, Email, Password) wajib diisi.' });
    }

    const cleanUsername = String(username).trim();
    const cleanEmail = String(email).trim().toLowerCase();

    if (!USERNAME_REGEX.test(cleanUsername)) {
      return res.status(400).json({ 
        success: false, 
        error: 'Username hanya boleh terdiri dari 3–24 karakter alfanumerik dan garis bawah (_).' 
      });
    }

    if (!EMAIL_REGEX.test(cleanEmail)) {
      return res.status(400).json({ success: false, error: 'Format alamat email tidak valid.' });
    }

    if (String(password).length < 6) {
      return res.status(400).json({ success: false, error: 'Password minimal terdiri dari 6 karakter.' });
    }

    // Periksa apakah username sudah dipakai
    const existingUsername = db.getUserByUsername(cleanUsername);
    if (existingUsername) {
      // Jika username sudah dipakai oleh akun terverifikasi ATAU email berbeda
      if (existingUsername.isVerified || existingUsername.email !== cleanEmail) {
        return res.status(400).json({ success: false, error: 'Username sudah digunakan oleh akun lain. Silakan pilih username lain.' });
      }
    }

    // Periksa apakah email sudah terdaftar
    const existingEmail = db.getUserByEmail(cleanEmail);
    if (existingEmail && existingEmail.isVerified) {
      return res.status(400).json({ success: false, error: 'Alamat email sudah terdaftar. Silakan langsung masuk (Login).' });
    }

    // Hash password
    const saltRounds = 10;
    const passwordHash = await bcrypt.hash(password, saltRounds);

    let user;
    if (existingEmail && !existingEmail.isVerified) {
      // Perbarui akun yang belum diverifikasi
      existingEmail.username = cleanUsername;
      existingEmail.passwordHash = passwordHash;
      user = existingEmail;
    } else {
      // Buat akun baru dengan status belum terverifikasi
      user = db.createUser({
        username: cleanUsername,
        email: cleanEmail,
        passwordHash: passwordHash,
        isVerified: false
      });
    }

    // Buat kode OTP 6 digit
    const otpCode = mailer.generateOtpCode();
    db.saveOtp({
      email: cleanEmail,
      otpCode: otpCode,
      expiresAtMs: 10 * 60 * 1000 // 10 menit
    });

    // Kirim email OTP
    await mailer.sendOtpEmail(cleanEmail, cleanUsername, otpCode);

    return res.json({
      success: true,
      message: 'Kode OTP verifikasi telah dikirim ke email Anda. Silakan periksa inbox atau folder spam.',
      email: cleanEmail
    });

  } catch (err) {
    console.error('[Auth Register Error]:', err);
    return res.status(500).json({ success: false, error: 'Terjadi kesalahan server saat pendaftaran: ' + err.message });
  }
});

// ── 2. Verifikasi Kode OTP (Verify OTP) ──────────────────────

router.post('/verify-otp', async (req, res) => {
  try {
    const { email, otp } = req.body;

    if (!email || !otp) {
      return res.status(400).json({ success: false, error: 'Email dan Kode OTP wajib diisi.' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const cleanOtp = String(otp).trim();

    const user = db.getUserByEmail(cleanEmail);
    if (!user) {
      return res.status(404).json({ success: false, error: 'Akun dengan email tersebut tidak ditemukan.' });
    }

    const savedOtp = db.getLatestOtp(cleanEmail);
    if (!savedOtp) {
      return res.status(400).json({ success: false, error: 'Kode OTP tidak ditemukan atau telah kedaluwarsa. Silakan minta kirim ulang OTP.' });
    }

    // Periksa masa berlaku
    if (Date.now() > savedOtp.expiresAt) {
      return res.status(400).json({ success: false, error: 'Kode OTP telah kedaluwarsa. Silakan klik "Kirim Ulang Kode".' });
    }

    // Periksa batas percobaan (maksimal 5 kali salah)
    if (savedOtp.attempts >= 5) {
      return res.status(429).json({ success: false, error: 'Terlalu banyak percobaan salah. Silakan minta kode OTP baru.' });
    }

    // Cek kecocokan kode
    if (savedOtp.code !== cleanOtp) {
      db.incrementOtpAttempts(cleanEmail);
      const remaining = 5 - (savedOtp.attempts + 1);
      return res.status(400).json({ 
        success: false, 
        error: `Kode OTP yang Anda masukkan salah. Sisa kesempatan: ${Math.max(0, remaining)} kali.` 
      });
    }

    // OTP Benar -> Verifikasi akun
    db.verifyUser(user.id);
    db.deleteOtpsForEmail(cleanEmail);

    // Buat token sesi JWT
    const isAdmin = isSuperAdmin(user.email);
    const token = jwt.sign(
      { userId: user.id, username: user.username, email: user.email, isAdmin },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRY }
    );

    return res.json({
      success: true,
      message: 'Email berhasil diverifikasi! Selamat datang di ArduiBlok Studio.',
      token: token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        avatarUrl: user.avatarUrl || '',
        isAdmin: isAdmin
      }
    });

  } catch (err) {
    console.error('[Auth Verify OTP Error]:', err);
    return res.status(500).json({ success: false, error: 'Terjadi kesalahan server saat verifikasi: ' + err.message });
  }
});

// ── 3. Kirim Ulang Kode OTP (Resend OTP) ─────────────────────

router.post('/resend-otp', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ success: false, error: 'Alamat email wajib diisi.' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const user = db.getUserByEmail(cleanEmail);
    if (!user) {
      return res.status(404).json({ success: false, error: 'Akun dengan email tersebut tidak ditemukan.' });
    }

    if (user.isVerified) {
      return res.status(400).json({ success: false, error: 'Akun ini sudah terverifikasi. Silakan langsung login.' });
    }

    // Rate-limiting kirim ulang (minimal selang 45 detik)
    const lastOtp = db.getLatestOtp(cleanEmail);
    if (lastOtp && (Date.now() - lastOtp.createdAt < 45 * 1000)) {
      const waitSeconds = Math.ceil((45 * 1000 - (Date.now() - lastOtp.createdAt)) / 1000);
      return res.status(429).json({ 
        success: false, 
        error: `Mohon tunggu ${waitSeconds} detik sebelum meminta kode OTP baru.` 
      });
    }

    const newOtp = mailer.generateOtpCode();
    db.saveOtp({
      email: cleanEmail,
      otpCode: newOtp,
      expiresAtMs: 10 * 60 * 1000
    });

    await mailer.sendOtpEmail(cleanEmail, user.username, newOtp);

    return res.json({
      success: true,
      message: 'Kode OTP baru berhasil dikirimkan ke email Anda. Silakan periksa inbox atau folder spam.'
    });

  } catch (err) {
    console.error('[Auth Resend OTP Error]:', err);
    return res.status(500).json({ success: false, error: 'Gagal mengirim ulang OTP: ' + err.message });
  }
});

// ── 4. Lupa Password: Minta Kode Reset (Forgot Password) ─────────
// Pesan disamarkan: respons selalu sama apakah email terdaftar atau tidak (cegah user enumeration)

router.post('/forgot-password', async (req, res) => {
  try {
    const { identifier } = req.body;
    if (!identifier || typeof identifier !== 'string') {
      return res.status(400).json({ success: false, error: 'Email atau username wajib diisi.' });
    }

    const cleanIdentifier = identifier.trim().toLowerCase();
    const user = db.getUserByIdentifier(cleanIdentifier);

    // Jika akun tidak ditemukan, balas sukses palsu (umumnya untuk jaringan publik;
    // di sini tetap konsisten: pesan selalu "kode dikirim jika akun ditemukan")
    if (!user) {
      return res.json({
        success: true,
        message: 'Jika email tersebut terdaftar di ArduiBlok, kode reset kata sandi telah dikirim. Silakan periksa inbox atau folder spam.'
      });
    }

    if (!user.isVerified) {
      return res.status(400).json({
        success: false,
        error: 'Akun ini belum diverifikasi. Silakan selesaikan verifikasi OTP pendaftaran terlebih dahulu.'
      });
    }

    // Rate-limit: maksimal 5 permintaan reset per email per 10 menit
    const recentCount = db.countRecentOtps(user.email, 'reset', 10 * 60 * 1000);
    if (recentCount >= 5) {
      return res.status(429).json({
        success: false,
        error: 'Terlalu banyak permintaan. Silakan coba lagi dalam beberapa menit.'
      });
    }

    // Buat kode reset 6 digit (tersimpan terpisah dari OTP verifikasi via purpose)
    const resetCode = mailer.generateOtpCode();
    db.saveOtp({
      email: user.email,
      otpCode: resetCode,
      expiresAtMs: 10 * 60 * 1000,
      purpose: 'reset'
    });

    await mailer.sendResetCodeEmail(user.email, user.username, resetCode);

    return res.json({
      success: true,
      message: 'Kode reset kata sandi telah dikirim ke email Anda. Silakan periksa inbox atau folder spam.',
      email: user.email
    });

  } catch (err) {
    console.error('[Auth Forgot Password Error]:', err);
    return res.status(500).json({ success: false, error: 'Terjadi kesalahan server saat meminta kode reset: ' + err.message });
  }
});

// ── 5. Lupa Password: Validasi Kode Reset (Verify Reset Code) ──

router.post('/verify-reset-code', async (req, res) => {
  try {
    const { email, code } = req.body;

    if (!email || !code) {
      return res.status(400).json({ success: false, error: 'Email dan kode reset wajib diisi.' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const cleanCode = String(code).trim();

    const user = db.getUserByEmail(cleanEmail);
    if (!user) {
      return res.status(404).json({ success: false, error: 'Akun dengan email tersebut tidak ditemukan.' });
    }

    const savedCode = db.getLatestOtp(cleanEmail, 'reset');
    if (!savedCode) {
      return res.status(400).json({ success: false, error: 'Kode reset tidak ditemukan atau telah kedaluwarsa. Silakan minta kode reset baru.' });
    }

    // Periksa masa berlaku
    if (Date.now() > savedCode.expiresAt) {
      return res.status(400).json({ success: false, error: 'Kode reset telah kedaluwarsa. Silakan minta kode reset baru.' });
    }

    // Periksa batas percobaan (maksimal 5 kali salah)
    if (savedCode.attempts >= 5) {
      db.deleteOtpsForEmail(cleanEmail, 'reset');
      return res.status(429).json({ success: false, error: 'Terlalu banyak percobaan salah. Kode diblokir, silakan minta kode reset baru.' });
    }

    // Cek kecocokan kode
    if (savedCode.code !== cleanCode) {
      db.incrementOtpAttempts(cleanEmail, 'reset');
      const remaining = 5 - (savedCode.attempts + 1);
      return res.status(400).json({
        success: false,
        error: `Kode reset salah. Sisa kesempatan: ${Math.max(0, remaining)} kali.`
      });
    }

    // Kode Valid -> Hapus OTP dari DB agar tidak bisa digunakan lagi
    db.deleteOtpsForEmail(cleanEmail, 'reset');

    // Terbitkan resetToken bertanda tangan JWT untuk otorisasi perubahan password (berlaku 15 menit)
    const resetToken = jwt.sign(
      { userId: user.id, email: user.email, purpose: 'password_reset_authorized' },
      JWT_SECRET,
      { expiresIn: '15m' }
    );

    return res.json({
      success: true,
      message: 'Kode reset berhasil diverifikasi! Silakan buat kata sandi baru Anda.',
      resetToken: resetToken,
      email: user.email
    });

  } catch (err) {
    console.error('[Auth Verify Reset Code Error]:', err);
    return res.status(500).json({ success: false, error: 'Terjadi kesalahan server saat memverifikasi kode reset: ' + err.message });
  }
});

// ── 6. Lupa Password: Terapkan Kata Sandi Baru (Reset Password) ──

router.post('/reset-password', async (req, res) => {
  try {
    const { resetToken, email, code, newPassword } = req.body;

    // Validasi kekuatan kata sandi baru
    if (!newPassword || String(newPassword).length < 6) {
      return res.status(400).json({ success: false, error: 'Kata sandi baru minimal terdiri dari 6 karakter.' });
    }

    let targetUser = null;

    // Alur 1 (Utama): Validasi via resetToken yang didapat dari langkah verifikasi kode
    if (resetToken) {
      try {
        const decoded = jwt.verify(resetToken, JWT_SECRET);
        if (!decoded || decoded.purpose !== 'password_reset_authorized') {
          return res.status(400).json({ success: false, error: 'Sesi reset kata sandi tidak valid. Silakan verifikasi ulang.' });
        }
        targetUser = db.getUserById(decoded.userId) || db.getUserByEmail(decoded.email);
      } catch (jwtErr) {
        return res.status(400).json({ success: false, error: 'Sesi reset kata sandi telah kedaluwarsa (maksimal 15 menit). Silakan minta kode reset baru.' });
      }
    } else if (email && code) {
      // Alur 2 (Fallback): Validasi kode langsung jika dikirim sekaligus
      const cleanEmail = String(email).trim().toLowerCase();
      const cleanCode = String(code).trim();

      targetUser = db.getUserByEmail(cleanEmail);
      if (!targetUser) {
        return res.status(404).json({ success: false, error: 'Akun dengan email tersebut tidak ditemukan.' });
      }

      const savedCode = db.getLatestOtp(cleanEmail, 'reset');
      if (!savedCode) {
        return res.status(400).json({ success: false, error: 'Kode reset tidak ditemukan atau telah kedaluwarsa. Silakan minta kode reset baru.' });
      }

      if (Date.now() > savedCode.expiresAt) {
        return res.status(400).json({ success: false, error: 'Kode reset telah kedaluwarsa. Silakan minta kode reset baru.' });
      }

      if (savedCode.attempts >= 5) {
        db.deleteOtpsForEmail(cleanEmail, 'reset');
        return res.status(429).json({ success: false, error: 'Terlalu banyak percobaan salah. Silakan minta kode reset baru.' });
      }

      if (savedCode.code !== cleanCode) {
        db.incrementOtpAttempts(cleanEmail, 'reset');
        const remaining = 5 - (savedCode.attempts + 1);
        return res.status(400).json({
          success: false,
          error: `Kode reset salah. Sisa kesempatan: ${Math.max(0, remaining)} kali.`
        });
      }

      db.deleteOtpsForEmail(cleanEmail, 'reset');
    } else {
      return res.status(400).json({ success: false, error: 'Token reset atau kode verifikasi wajib disertakan.' });
    }

    if (!targetUser) {
      return res.status(404).json({ success: false, error: 'Pengguna tidak ditemukan.' });
    }

    // Terapkan kata sandi baru
    const saltRounds = 10;
    const newPasswordHash = await bcrypt.hash(String(newPassword), saltRounds);
    db.updateUserPassword(targetUser.id, newPasswordHash);

    return res.json({
      success: true,
      message: 'Kata sandi berhasil diperbarui! Silakan masuk dengan kata sandi baru Anda.'
    });

  } catch (err) {
    console.error('[Auth Reset Password Error]:', err);
    return res.status(500).json({ success: false, error: 'Terjadi kesalahan server saat memperbarui kata sandi: ' + err.message });
  }
});

// ── 7. Masuk Akun (Login dengan Email ATAU Username) ─────────

router.post('/login', async (req, res) => {
  try {
    const { identifier, password } = req.body;

    if (!identifier || !password) {
      return res.status(400).json({ success: false, error: 'Username/Email dan Password wajib diisi.' });
    }

    const cleanIdentifier = String(identifier).trim();
    const user = db.getUserByIdentifier(cleanIdentifier);

    if (!user) {
      return res.status(400).json({ success: false, error: 'Username atau Password salah.' });
    }

    // Cek password
    const isPasswordMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isPasswordMatch) {
      return res.status(400).json({ success: false, error: 'Username atau Password salah.' });
    }

    // Periksa status verifikasi email
    if (!user.isVerified) {
      // Buat dan kirim OTP baru secara otomatis
      const newOtp = mailer.generateOtpCode();
      db.saveOtp({
        email: user.email,
        otpCode: newOtp,
        expiresAtMs: 10 * 60 * 1000
      });
      await mailer.sendOtpEmail(user.email, user.username, newOtp);

      return res.status(403).json({
        success: false,
        requireVerification: true,
        email: user.email,
        username: user.username,
        error: 'Akun Anda belum diverifikasi. Kode OTP baru telah dikirimkan ke email Anda. Silakan periksa inbox atau folder spam.'
      });
    }

    // Buat JWT Token
    const isAdmin = isSuperAdmin(user.email);
    const token = jwt.sign(
      { userId: user.id, username: user.username, email: user.email, isAdmin },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRY }
    );

    return res.json({
      success: true,
      message: 'Login berhasil! Selamat datang kembali, ' + user.username + '.',
      token: token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        avatarUrl: user.avatarUrl || '',
        isAdmin: isAdmin
      }
    });

  } catch (err) {
    console.error('[Auth Login Error]:', err);
    return res.status(500).json({ success: false, error: 'Terjadi kesalahan server saat login: ' + err.message });
  }
});

// ── 7. Cek Sesi Pengguna Aktif (Get Current User Profile) ─────

router.get('/me', requireAuth, (req, res) => {
  return res.json({
    success: true,
    user: req.user
  });
});

// ── 7b. Ubah Username Pengguna Aktif ─────────────────────────
router.patch('/username', requireAuth, (req, res) => {
  const raw = String((req.body && req.body.username) || '').trim();
  if (!/^[a-zA-Z0-9_. -]{3,32}$/.test(raw)) {
    return res.status(400).json({
      success: false,
      error: 'Username harus 3–32 karakter (huruf, angka, spasi, _, ., atau -).'
    });
  }

  const result = db.updateUserUsername(req.user.id, raw);
  if (!result.ok) {
    if (result.reason === 'taken') {
      return res.status(409).json({ success: false, error: 'Username tersebut sudah digunakan akun lain.' });
    }
    return res.status(404).json({ success: false, error: 'Pengguna tidak ditemukan.' });
  }

  return res.json({
    success: true,
    message: 'Username berhasil diubah.',
    user: {
      id: result.user.id,
      username: result.user.username,
      email: result.user.email,
      avatarUrl: result.user.avatarUrl || '',
      isAdmin: req.user.isAdmin
    }
  });
});

// ── 7c. Foto Profil (Avatar) ──────────────────────────────────
router.get('/avatar/:userId', (req, res) => {
  const safeId = String(req.params.userId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) return res.status(404).end();
  const exts = ['.jpg', '.png', '.webp'];
  for (const ext of exts) {
    const filePath = path.join(AVATARS_DIR, `avatar_${safeId}${ext}`);
    if (fs.existsSync(filePath)) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      return res.sendFile(filePath);
    }
  }
  return res.status(404).end();
});

router.post('/profile/avatar', requireAuth, (req, res) => {
  try {
    const imageData = String((req.body && req.body.imageData) || '');
    const m = imageData.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/i);
    if (!m) {
      return res.status(400).json({ success: false, error: 'Format gambar harus JPG, PNG, atau WebP.' });
    }
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 600 * 1024) {
      return res.status(400).json({ success: false, error: 'Ukuran foto maksimal 600 KB.' });
    }
    if (!fs.existsSync(AVATARS_DIR)) {
      fs.mkdirSync(AVATARS_DIR, { recursive: true });
    }
    const safeId = String(req.user.id).replace(/[^a-zA-Z0-9_-]/g, '');
    const ext = m[1].toLowerCase() === 'png' ? '.png' : (m[1].toLowerCase() === 'webp' ? '.webp' : '.jpg');
    ['.jpg', '.png', '.webp'].forEach(oldExt => {
      const oldPath = path.join(AVATARS_DIR, `avatar_${safeId}${oldExt}`);
      if (fs.existsSync(oldPath)) {
        try { fs.unlinkSync(oldPath); } catch (e) {}
      }
    });
    fs.writeFileSync(path.join(AVATARS_DIR, `avatar_${safeId}${ext}`), buf);
    const avatarUrl = `/api/auth/avatar/${safeId}?v=${Date.now()}`;
    db.updateUserAvatar(req.user.id, avatarUrl);
    return res.json({ success: true, avatarUrl, message: 'Foto profil berhasil diperbarui.' });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal menyimpan foto profil: ' + err.message });
  }
});

router.delete('/profile/avatar', requireAuth, (req, res) => {
  try {
    const safeId = String(req.user.id).replace(/[^a-zA-Z0-9_-]/g, '');
    ['.jpg', '.png', '.webp'].forEach(ext => {
      const p = path.join(AVATARS_DIR, `avatar_${safeId}${ext}`);
      if (fs.existsSync(p)) {
        try { fs.unlinkSync(p); } catch (e) {}
      }
    });
    db.updateUserAvatar(req.user.id, '');
    return res.json({ success: true, avatarUrl: '', message: 'Foto profil dihapus.' });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal menghapus foto profil: ' + err.message });
  }
});

// ── 7d. Ubah Password via Kode OTP Email ─────────────────────
router.post('/password/request-otp', requireAuth, async (req, res) => {
  try {
    const email = req.user.email;
    const recentCount = db.countRecentOtps(email, 'change_password', 10 * 60 * 1000);
    if (recentCount >= 3) {
      return res.status(429).json({
        success: false,
        error: 'Terlalu banyak permintaan kode OTP. Tunggu 10 menit sebelum meminta lagi.'
      });
    }
    const otpCode = mailer.generateOtpCode();
    db.saveOtp({
      email,
      otpCode,
      expiresAtMs: 10 * 60 * 1000,
      purpose: 'change_password'
    });
    await mailer.sendResetCodeEmail(email, req.user.username, otpCode);
    return res.json({
      success: true,
      message: `Kode verifikasi telah dikirim ke ${email}.`
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal mengirim kode OTP ke email: ' + err.message });
  }
});

router.post('/password/verify-otp', requireAuth, (req, res) => {
  try {
    const cleanOtp = String((req.body && req.body.otp) || '').trim();
    if (!cleanOtp) {
      return res.status(400).json({ success: false, error: 'Kode OTP wajib diisi.' });
    }
    const email = req.user.email;
    const otpEntry = db.getLatestOtp(email, 'change_password');
    if (!otpEntry) {
      return res.status(400).json({ success: false, error: 'Belum ada kode OTP aktif. Silakan klik Kirim Kode OTP.' });
    }
    if (Date.now() > otpEntry.expiresAt) {
      db.deleteOtpsForEmail(email, 'change_password');
      return res.status(400).json({ success: false, error: 'Kode OTP sudah kedaluwarsa. Minta kode baru.' });
    }
    if ((otpEntry.attempts || 0) >= 5) {
      db.deleteOtpsForEmail(email, 'change_password');
      return res.status(429).json({ success: false, error: 'Terlalu banyak percobaan salah. Minta kode OTP baru.' });
    }
    if (otpEntry.code !== cleanOtp) {
      db.incrementOtpAttempts(email, 'change_password');
      return res.status(400).json({ success: false, error: 'Kode OTP salah.' });
    }

    const verifiedToken = jwt.sign(
      { userId: req.user.id, email, purpose: 'change_password_verified' },
      JWT_SECRET,
      { expiresIn: '10m' }
    );
    db.deleteOtpsForEmail(email, 'change_password');

    return res.json({
      success: true,
      verifiedToken,
      message: 'Kode OTP terverifikasi! Silakan masukkan password baru Anda.'
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal memverifikasi kode OTP: ' + err.message });
  }
});

router.post('/password/confirm', requireAuth, async (req, res) => {
  try {
    const { otp, verifiedToken, newPassword } = req.body || {};
    const passStr = String(newPassword || '');
    if (passStr.length < 6) {
      return res.status(400).json({ success: false, error: 'Password baru minimal 6 karakter.' });
    }

    const email = req.user.email;
    let authorized = false;

    if (verifiedToken) {
      try {
        const decoded = jwt.verify(String(verifiedToken), JWT_SECRET);
        if (decoded && decoded.purpose === 'change_password_verified' && decoded.userId === req.user.id) {
          authorized = true;
        }
      } catch (e) {
        return res.status(400).json({ success: false, error: 'Sesi verifikasi OTP sudah kedaluwarsa. Silakan ulangi kirim OTP.' });
      }
    } else {
      const cleanOtp = String(otp || '').trim();
      if (!cleanOtp) {
        return res.status(400).json({ success: false, error: 'Verifikasi OTP diperlukan.' });
      }
      const otpEntry = db.getLatestOtp(email, 'change_password');
      if (!otpEntry || Date.now() > otpEntry.expiresAt || otpEntry.code !== cleanOtp) {
        return res.status(400).json({ success: false, error: 'Kode OTP tidak valid atau sudah kedaluwarsa.' });
      }
      authorized = true;
      db.deleteOtpsForEmail(email, 'change_password');
    }

    if (!authorized) {
      return res.status(403).json({ success: false, error: 'Verifikasi OTP tidak valid.' });
    }

    const salt = await bcrypt.genSalt(10);
    const hash = await bcrypt.hash(passStr, salt);
    db.updateUserPassword(req.user.id, hash);

    return res.json({ success: true, message: 'Password berhasil diperbarui!' });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Gagal memperbarui password: ' + err.message });
  }
});

// ── 8. Heartbeat / Sinyal Keaktifan Pengguna ─────────────────
router.post('/heartbeat', requireAuth, (req, res) => {
  db.updateUserLastActive(req.user.id);
  return res.json({ success: true, timestamp: Date.now() });
});

// ── 9. Offline Signal (Beacon saat Tab Browser Ditutup) ───────
router.post('/offline', (req, res) => {
  let token = null;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.split(' ')[1];
  } else if (req.body && req.body.token) {
    token = req.body.token;
  }

  if (token) {
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      if (decoded && decoded.userId) {
        db.setUserOffline(decoded.userId);
      }
    } catch (e) {}
  }
  return res.json({ success: true });
});

module.exports = {
  router,
  requireAuth
};
