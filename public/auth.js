/**
 * ArduiBlok — Client Authentication & OTP Verification Controller (public/auth.js)
 * Manages Auth Overlay, Login, Sign Up, 6-Digit OTP auto-advance, and user session badge.
 */

(function(root) {
  'use strict';

  const STORAGE_KEY_TOKEN = 'arduiblok_token';
  const STORAGE_KEY_USER = 'arduiblok_user';

  let currentUser = null;
  let authToken = null;
  let pendingEmail = '';
  let otpCountdownTimer = null;
  let resendCooldownTimer = null;

  // DOM Elements cache
  let authOverlay, authAlert;
  let authViewLogin, authViewRegister, authViewOtp, authViewForgot, authViewResetCode, authViewNewPassword;
  let formLogin, formRegister, panelOtpVerification, formForgot, panelResetCode, formNewPassword;
  let loginIdentifier, loginPassword, btnSubmitLogin;
  let registerUsername, registerEmail, registerPassword, registerPasswordConfirm, btnSubmitRegister;
  let forgotIdentifier, btnSubmitForgot;
  let resetTargetEmailText, resetCountdown, btnResendReset, btnSubmitVerifyReset;
  let resetPasswordNew, resetPasswordConfirm, btnSubmitNewPassword;
  let otpInputsGroup, otpBoxes = [], otpTargetEmailText, otpCountdown, btnResendOtp, btnSubmitOtp;
  let resetCodeBoxes = [], resetCountdownTimer = null, resetResendCooldownTimer = null;
  let resetPendingEmail = '';
  let resetAuthorizedToken = null;
  let userProfileWrapper, btnUserMenu, userAvatarInitial, userNameLabel;
  let userDropdownMenu, dropdownAvatar, dropdownUsername, dropdownEmail, btnLogout;

  // ── Helper: Alert Messages ──────────────────────────────────
  function showAlert(message, type = 'error') {
    if (!authAlert) return;
    authAlert.textContent = message;
    authAlert.className = 'auth-alert ' + (type === 'success' ? 'success' : (type === 'warning' ? 'warning' : 'error'));
    authAlert.classList.remove('hidden');
  }

  function hideAlert() {
    if (authAlert) authAlert.classList.add('hidden');
  }

  function setButtonLoading(btn, isLoading, originalText = '') {
    if (!btn) return;
    btn.disabled = isLoading;
    if (isLoading) {
      btn.dataset.originalText = btn.dataset.originalText || btn.innerHTML;
      btn.innerHTML = '<span class="loading-spinner-sm"></span> <span>Memproses...</span>';
    } else if (btn.dataset.originalText) {
      btn.innerHTML = btn.dataset.originalText;
    }
  }

  // ── Modern View Switcher (Login vs Sign Up vs OTP vs Forgot vs ResetCode vs NewPassword) ──
  function showView(target) {
    hideAlert();

    // Pastikan semua view disembunyikan secara ketat
    if (authViewLogin) authViewLogin.classList.add('hidden');
    if (authViewRegister) authViewRegister.classList.add('hidden');
    if (authViewOtp) authViewOtp.classList.add('hidden');
    if (authViewForgot) authViewForgot.classList.add('hidden');
    if (authViewResetCode) authViewResetCode.classList.add('hidden');
    if (authViewNewPassword) authViewNewPassword.classList.add('hidden');

    if (target === 'login') {
      if (authViewLogin) authViewLogin.classList.remove('hidden');
      if (loginIdentifier) {
        setTimeout(() => loginIdentifier.focus(), 50);
      }
    } else if (target === 'register') {
      if (authViewRegister) authViewRegister.classList.remove('hidden');
      if (registerUsername) {
        setTimeout(() => registerUsername.focus(), 50);
      }
    } else if (target === 'otp') {
      if (authViewOtp) authViewOtp.classList.remove('hidden');
      clearOtpInputs();
      if (otpBoxes[0]) {
        setTimeout(() => otpBoxes[0].focus(), 50);
      }
    } else if (target === 'forgot') {
      if (authViewForgot) authViewForgot.classList.remove('hidden');
      if (forgotIdentifier) {
        setTimeout(() => forgotIdentifier.focus(), 50);
      }
    } else if (target === 'resetCode') {
      if (authViewResetCode) authViewResetCode.classList.remove('hidden');
      clearResetCodeInputs();
      if (resetCodeBoxes[0]) {
        setTimeout(() => resetCodeBoxes[0].focus(), 50);
      }
    } else if (target === 'newPassword') {
      if (authViewNewPassword) authViewNewPassword.classList.remove('hidden');
      if (resetPasswordNew) {
        resetPasswordNew.value = '';
        setTimeout(() => resetPasswordNew.focus(), 50);
      }
      if (resetPasswordConfirm) {
        resetPasswordConfirm.value = '';
      }
    }
  }

  // ── OTP Boxes Auto-Advance & Paste Logic ───────────────────
  function initOtpBoxes() {
    otpBoxes = [
      document.getElementById('otpBox1'),
      document.getElementById('otpBox2'),
      document.getElementById('otpBox3'),
      document.getElementById('otpBox4'),
      document.getElementById('otpBox5'),
      document.getElementById('otpBox6')
    ].filter(Boolean);

    otpBoxes.forEach(function(box, index) {
      // Auto-advance ke kotak berikutnya saat 1 digit diketik
      box.addEventListener('input', function(e) {
        const val = e.target.value.replace(/[^0-9]/g, '');
        e.target.value = val ? val.charAt(val.length - 1) : '';
        if (e.target.value && index < otpBoxes.length - 1) {
          otpBoxes[index + 1].focus();
          otpBoxes[index + 1].select();
        }
        hideAlert();
      });

      // Navigasi Backspace ke kotak sebelumnya
      box.addEventListener('keydown', function(e) {
        if (e.key === 'Backspace' && !e.target.value && index > 0) {
          otpBoxes[index - 1].focus();
        } else if (e.key === 'ArrowLeft' && index > 0) {
          otpBoxes[index - 1].focus();
        } else if (e.key === 'ArrowRight' && index < otpBoxes.length - 1) {
          otpBoxes[index + 1].focus();
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (btnSubmitOtp) btnSubmitOtp.click();
        }
      });

      // Dukungan Paste (contoh: salin kode 6 digit sekaligus)
      box.addEventListener('paste', function(e) {
        e.preventDefault();
        const pasted = (e.clipboardData || window.clipboardData).getData('text');
        const digits = pasted.replace(/[^0-9]/g, '').slice(0, 6);
        if (digits.length > 0) {
          for (let i = 0; i < otpBoxes.length; i++) {
            otpBoxes[i].value = digits[i] || '';
          }
          const nextFocus = Math.min(digits.length, otpBoxes.length - 1);
          otpBoxes[nextFocus].focus();
        }
      });
    });
  }

  function getEnteredOtp() {
    return otpBoxes.map(b => b.value.trim()).join('');
  }

  function clearOtpInputs() {
    otpBoxes.forEach(b => { if (b) b.value = ''; });
  }

  // ── Reset Code Boxes (auto-advance, backspace, paste) ───────
  function initResetCodeBoxes() {
    resetCodeBoxes = [
      document.getElementById('resetCodeBox1'),
      document.getElementById('resetCodeBox2'),
      document.getElementById('resetCodeBox3'),
      document.getElementById('resetCodeBox4'),
      document.getElementById('resetCodeBox5'),
      document.getElementById('resetCodeBox6')
    ].filter(Boolean);

    resetCodeBoxes.forEach(function(box, index) {
      box.addEventListener('input', function(e) {
        const val = e.target.value.replace(/[^0-9]/g, '');
        e.target.value = val ? val.charAt(val.length - 1) : '';
        if (e.target.value && index < resetCodeBoxes.length - 1) {
          resetCodeBoxes[index + 1].focus();
          resetCodeBoxes[index + 1].select();
        }
        hideAlert();
      });

      box.addEventListener('keydown', function(e) {
        if (e.key === 'Backspace' && !e.target.value && index > 0) {
          resetCodeBoxes[index - 1].focus();
        } else if (e.key === 'ArrowLeft' && index > 0) {
          resetCodeBoxes[index - 1].focus();
        } else if (e.key === 'ArrowRight' && index < resetCodeBoxes.length - 1) {
          resetCodeBoxes[index + 1].focus();
        }
      });

      box.addEventListener('paste', function(e) {
        e.preventDefault();
        const pasted = (e.clipboardData || window.clipboardData).getData('text');
        const digits = pasted.replace(/[^0-9]/g, '').slice(0, 6);
        if (digits.length > 0) {
          for (let i = 0; i < resetCodeBoxes.length; i++) {
            resetCodeBoxes[i].value = digits[i] || '';
          }
          const nextFocus = Math.min(digits.length, resetCodeBoxes.length - 1);
          resetCodeBoxes[nextFocus].focus();
        }
      });
    });
  }

  function getEnteredResetCode() {
    return resetCodeBoxes.map(b => b.value.trim()).join('');
  }

  function clearResetCodeInputs() {
    resetCodeBoxes.forEach(b => { if (b) b.value = ''; });
  }

  // ── Reset Code Timers ───────────────────────────────────────
  function startResetCountdown(durationSeconds = 600) {
    if (resetCountdownTimer) clearInterval(resetCountdownTimer);
    let remaining = durationSeconds;

    function renderTime() {
      const mins = Math.floor(remaining / 60);
      const secs = remaining % 60;
      if (resetCountdown) {
        resetCountdown.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      }
      if (remaining <= 0) {
        clearInterval(resetCountdownTimer);
        showAlert('Kode reset telah kedaluwarsa. Silakan klik "Kirim Ulang Kode".', 'warning');
      }
      remaining--;
    }

    renderTime();
    resetCountdownTimer = setInterval(renderTime, 1000);
  }

  function startResetResendCooldown(cooldownSeconds = 45) {
    if (resetResendCooldownTimer) clearInterval(resetResendCooldownTimer);
    if (!btnResendReset) return;

    let remaining = cooldownSeconds;
    btnResendReset.disabled = true;

    function renderCooldown() {
      btnResendReset.textContent = `Kirim Ulang (${remaining}s)`;
      if (remaining <= 0) {
        clearInterval(resetResendCooldownTimer);
        btnResendReset.disabled = false;
        btnResendReset.textContent = 'Kirim Ulang Kode';
      }
      remaining--;
    }

    renderCooldown();
    resetResendCooldownTimer = setInterval(renderCooldown, 1000);
  }

  // ── API Calls: Lupa Password Tahap 1 (Minta Kode Reset) ─────
  async function handleForgotPassword() {
    hideAlert();
    const identifier = (forgotIdentifier.value || '').trim();

    if (!identifier) {
      showAlert('Mohon isi email atau username Anda.');
      return;
    }

    setButtonLoading(btnSubmitForgot, true);

    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier })
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        showAlert(data.error || 'Gagal meminta kode reset.');
        return;
      }

      if (data.email) {
        // Akun terdaftar: pindah ke tampilan verifikasi 6 digit kode reset
        resetPendingEmail = data.email;
        if (resetTargetEmailText) resetTargetEmailText.textContent = data.email;
        showView('resetCode');
        showAlert(data.message || 'Kode reset telah dikirim ke email Anda.', 'success');
        startResetCountdown(600);
        startResetResendCooldown(45);
      } else {
        // Email tidak terdaftar: pesan terdisamarkan, tetap tampilkan sukses
        showAlert(data.message || 'Jika email terdaftar, kode reset telah dikirim.', 'success');
      }

    } catch (err) {
      showAlert('Gagal terhubung ke server: ' + err.message);
    } finally {
      setButtonLoading(btnSubmitForgot, false);
    }
  }

  // ── API Calls: Lupa Password Tahap 2 (Verifikasi 6 Digit Kode Reset) ──
  async function handleVerifyResetCode() {
    hideAlert();

    const code = getEnteredResetCode();
    if (code.length < 6) {
      showAlert('Mohon masukkan lengkap 6 digit kode reset dari email Anda.');
      return;
    }

    if (!resetPendingEmail) {
      showAlert('Sesi reset tidak ditemukan. Silakan masukkan email kembali.');
      showView('forgot');
      return;
    }

    setButtonLoading(btnSubmitVerifyReset, true);

    try {
      const res = await fetch('/api/auth/verify-reset-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: resetPendingEmail, code })
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        showAlert(data.error || 'Kode verifikasi tidak valid.');
        if (data.error && data.error.indexOf('Sisa kesempatan') !== -1) {
          clearResetCodeInputs();
          if (resetCodeBoxes[0]) resetCodeBoxes[0].focus();
        }
        return;
      }

      // Kode valid! Simpan token otorisasi reset
      resetAuthorizedToken = data.resetToken;

      // Hentikan timer kode reset
      if (resetCountdownTimer) clearInterval(resetCountdownTimer);

      // Beralih ke tampilan baru: Form Masukkan Kata Sandi Baru
      showView('newPassword');
      showAlert(data.message || 'Kode terverifikasi! Silakan buat kata sandi baru Anda.', 'success');

    } catch (err) {
      showAlert('Gagal terhubung ke server: ' + err.message);
    } finally {
      setButtonLoading(btnSubmitVerifyReset, false);
    }
  }

  // ── API Calls: Lupa Password Tahap 3 (Simpan Kata Sandi Baru) ─
  async function handleSaveNewPassword() {
    hideAlert();

    const newPassword = (resetPasswordNew ? resetPasswordNew.value : '');
    const confirmPassword = (resetPasswordConfirm ? resetPasswordConfirm.value : '');

    if (!newPassword || newPassword.length < 6) {
      showAlert('Kata sandi baru minimal terdiri dari 6 karakter.');
      if (resetPasswordNew) resetPasswordNew.focus();
      return;
    }

    if (newPassword !== confirmPassword) {
      showAlert('Konfirmasi kata sandi tidak cocok. Mohon periksa kembali.');
      if (resetPasswordConfirm) resetPasswordConfirm.focus();
      return;
    }

    if (!resetAuthorizedToken) {
      showAlert('Otorisasi reset telah kedaluwarsa. Silakan minta kode verifikasi baru.');
      showView('forgot');
      return;
    }

    setButtonLoading(btnSubmitNewPassword, true);

    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resetToken: resetAuthorizedToken, newPassword })
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        showAlert(data.error || 'Gagal memperbarui kata sandi.');
        return;
      }

      // Berhasil 100%! Bersihkan state reset & kembali ke form login
      resetAuthorizedToken = null;
      resetPendingEmail = '';
      if (resetPasswordNew) resetPasswordNew.value = '';
      if (resetPasswordConfirm) resetPasswordConfirm.value = '';

      showView('login');
      if (loginPassword) loginPassword.value = '';
      showAlert('Kata sandi berhasil diperbarui! Silakan masuk dengan kata sandi baru Anda.', 'success');

    } catch (err) {
      showAlert('Gagal terhubung ke server: ' + err.message);
    } finally {
      setButtonLoading(btnSubmitNewPassword, false);
    }
  }

  // ── API Calls: Kirim Ulang Kode Reset ───────────────────────
  async function handleResendResetCode() {
    hideAlert();
    if (!resetPendingEmail) {
      showAlert('Email akun tidak ditemukan. Silakan minta kode reset dari awal.');
      showView('forgot');
      return;
    }

    btnResendReset.disabled = true;

    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: resetPendingEmail })
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        showAlert(data.error || 'Gagal mengirim ulang kode reset.');
        btnResendReset.disabled = false;
        return;
      }

      clearResetCodeInputs();
      if (resetCodeBoxes[0]) {
        resetCodeBoxes[0].focus();
      }
      showAlert(data.message || 'Kode reset baru telah dikirimkan ke email Anda.', 'success');
      startResetCountdown(600);
      startResetResendCooldown(45);

    } catch (err) {
      showAlert('Gagal terhubung ke server: ' + err.message);
      btnResendReset.disabled = false;
    }
  }

  // ── OTP Timers ──────────────────────────────────────────────
  function startOtpCountdown(durationSeconds = 600) {
    if (otpCountdownTimer) clearInterval(otpCountdownTimer);
    let remaining = durationSeconds;

    function renderTime() {
      const mins = Math.floor(remaining / 60);
      const secs = remaining % 60;
      if (otpCountdown) {
        otpCountdown.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      }
      if (remaining <= 0) {
        clearInterval(otpCountdownTimer);
        showAlert('Kode OTP telah kedaluwarsa. Silakan klik "Kirim Ulang Kode".', 'warning');
      }
      remaining--;
    }

    renderTime();
    otpCountdownTimer = setInterval(renderTime, 1000);
  }

  function startResendCooldown(cooldownSeconds = 45) {
    if (resendCooldownTimer) clearInterval(resendCooldownTimer);
    if (!btnResendOtp) return;

    let remaining = cooldownSeconds;
    btnResendOtp.disabled = true;

    function renderCooldown() {
      btnResendOtp.textContent = `Kirim Ulang (${remaining}s)`;
      if (remaining <= 0) {
        clearInterval(resendCooldownTimer);
        btnResendOtp.disabled = false;
        btnResendOtp.textContent = 'Kirim Ulang Kode';
      }
      remaining--;
    }

    renderCooldown();
    resendCooldownTimer = setInterval(renderCooldown, 1000);
  }

  // ── API Calls: Login ────────────────────────────────────────
  async function handleLogin() {
    hideAlert();
    const identifier = (loginIdentifier.value || '').trim();
    const password = (loginPassword.value || '');

    if (!identifier || !password) {
      showAlert('Mohon isi username/email dan password.');
      return;
    }

    setButtonLoading(btnSubmitLogin, true);

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password })
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        // Jika akun belum terverifikasi, langsung alihkan ke layar OTP
        if (data.requireVerification && data.email) {
          pendingEmail = data.email;
          if (otpTargetEmailText) otpTargetEmailText.textContent = data.email;
          showView('otp');
          showAlert(data.error || 'Akun Anda belum terverifikasi. Kami telah mengirimkan kode OTP baru ke email Anda.', 'warning');
          startOtpCountdown(600);
          startResendCooldown(45);
          return;
        }
        showAlert(data.error || 'Login gagal. Periksa kembali data Anda.');
        return;
      }

      // Login Sukses
      onAuthSuccess(data.token, data.user);

    } catch (err) {
      showAlert('Gagal terhubung ke server: ' + err.message);
    } finally {
      setButtonLoading(btnSubmitLogin, false);
    }
  }

  // ── API Calls: Register ─────────────────────────────────────
  async function handleRegister() {
    hideAlert();
    const username = (registerUsername.value || '').trim();
    const email = (registerEmail.value || '').trim().toLowerCase();
    const password = (registerPassword.value || '');
    const passwordConfirm = (registerPasswordConfirm ? registerPasswordConfirm.value : '');

    if (!username || !email || !password) {
      showAlert('Semua kolom pendaftaran wajib diisi.');
      return;
    }

    if (username.length < 3) {
      showAlert('Username minimal terdiri dari 3 karakter.');
      return;
    }

    if (password.length < 6) {
      showAlert('Password minimal terdiri dari 6 karakter.');
      return;
    }

    if (passwordConfirm && password !== passwordConfirm) {
      showAlert('Konfirmasi password tidak cocok dengan password yang dimasukkan.');
      if (registerPasswordConfirm) registerPasswordConfirm.focus();
      return;
    }

    setButtonLoading(btnSubmitRegister, true);

    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, email, password })
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        showAlert(data.error || 'Pendaftaran gagal.');
        return;
      }

      // Pendaftaran sukses -> buka layar OTP
      pendingEmail = data.email || email;
      if (otpTargetEmailText) otpTargetEmailText.textContent = pendingEmail;
      showView('otp');
      showAlert(data.message || 'Kode OTP verifikasi telah dikirimkan ke email Anda.', 'success');
      startOtpCountdown(600);
      startResendCooldown(45);

    } catch (err) {
      showAlert('Gagal terhubung ke server: ' + err.message);
    } finally {
      setButtonLoading(btnSubmitRegister, false);
    }
  }

  // ── API Calls: Verify OTP ───────────────────────────────────
  async function handleVerifyOtp() {
    hideAlert();
    const otp = getEnteredOtp();

    if (otp.length < 6) {
      showAlert('Mohon masukkan lengkap 6 digit kode OTP.');
      return;
    }

    setButtonLoading(btnSubmitOtp, true);

    try {
      const res = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: pendingEmail, otp })
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        showAlert(data.error || 'Verifikasi OTP gagal.');
        return;
      }

      // Verifikasi sukses
      if (otpCountdownTimer) clearInterval(otpCountdownTimer);
      if (resendCooldownTimer) clearInterval(resendCooldownTimer);
      onAuthSuccess(data.token, data.user);

    } catch (err) {
      showAlert('Gagal terhubung ke server: ' + err.message);
    } finally {
      setButtonLoading(btnSubmitOtp, false);
    }
  }

  // ── API Calls: Resend OTP ───────────────────────────────────
  async function handleResendOtp() {
    if (!pendingEmail) {
      showAlert('Alamat email tujuan tidak ditemukan.');
      return;
    }

    hideAlert();
    btnResendOtp.disabled = true;

    try {
      const res = await fetch('/api/auth/resend-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: pendingEmail })
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        showAlert(data.error || 'Gagal mengirim ulang OTP.');
        btnResendOtp.disabled = false;
        return;
      }

      clearOtpInputs();
      if (otpBoxes[0]) {
        otpBoxes[0].focus();
      }
      showAlert(data.message || 'Kode OTP baru telah dikirimkan ke email Anda. Silakan periksa inbox atau folder spam.', 'success');
      startOtpCountdown(600);
      startResendCooldown(45);

    } catch (err) {
      showAlert('Gagal menghubungi server: ' + err.message);
      btnResendOtp.disabled = false;
    }
  }

  // ── Sesi & Penyimpanan Lokal ────────────────────────────────
  let heartbeatInterval = null;

  function startHeartbeat() {
    stopHeartbeat();
    sendHeartbeat();
    heartbeatInterval = setInterval(sendHeartbeat, 35000); // Kirim ping setiap 35 detik
  }

  function stopHeartbeat() {
    if (heartbeatInterval) {
      clearInterval(heartbeatInterval);
      heartbeatInterval = null;
    }
  }

  async function sendHeartbeat() {
    if (!authToken) return;
    try {
      await fetch('/api/auth/heartbeat', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + authToken }
      });
    } catch (e) {
      // Abaikan error jaringan saat heartbeat
    }
  }

  function sendOfflineSignal() {
    if (!authToken) return;
    try {
      const data = JSON.stringify({ token: authToken });
      const blob = new Blob([data], { type: 'application/json' });
      navigator.sendBeacon('/api/auth/offline', blob);
    } catch (e) {
      try {
        fetch('/api/auth/offline', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: authToken }),
          keepalive: true
        });
      } catch (err) {}
    }
  }

  function onAuthSuccess(token, user) {
    authToken = token;
    currentUser = user;
    localStorage.setItem(STORAGE_KEY_TOKEN, token);
    localStorage.setItem(STORAGE_KEY_USER, JSON.stringify(user));

    updateUserNavbar();
    hideAuthModal();
    startHeartbeat();

    // Notifikasi selamat datang
    console.log(`[Auth] Pengguna aktif: ${user.username} (${user.email})`);
  }

  function renderAvatarContainer(el, avatarUrl, initial) {
    if (!el) return;
    if (avatarUrl) {
      el.innerHTML = '';
      const img = document.createElement('img');
      img.src = avatarUrl;
      img.alt = initial || 'Avatar';
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;';
      img.onerror = function() {
        el.textContent = initial || '?';
      };
      el.appendChild(img);
    } else {
      el.textContent = initial || '?';
    }
  }

  function updateUserNavbar() {
    if (!userNameLabel || !userAvatarInitial) return;

    const adminDropdownSection = document.getElementById('adminDropdownSection');

    if (currentUser) {
      const initial = (currentUser.username || 'U').charAt(0).toUpperCase();
      renderAvatarContainer(userAvatarInitial, currentUser.avatarUrl, initial);
      userNameLabel.textContent = currentUser.username;
      renderAvatarContainer(dropdownAvatar, currentUser.avatarUrl, initial);
      if (dropdownUsername) dropdownUsername.textContent = currentUser.username;
      if (dropdownEmail) dropdownEmail.textContent = currentUser.email;

      const profileAvatarPreview = document.getElementById('profileAvatarPreview');
      if (profileAvatarPreview) {
        renderAvatarContainer(profileAvatarPreview, currentUser.avatarUrl, initial);
      }

      // Hanya tampilkan tombol Panel Admin jika akun terverifikasi sebagai Superadmin
      if (currentUser.isAdmin && adminDropdownSection) {
        adminDropdownSection.classList.remove('hidden');
      } else if (adminDropdownSection) {
        adminDropdownSection.classList.add('hidden');
      }
    } else {
      userAvatarInitial.textContent = '?';
      userNameLabel.textContent = 'Masuk';
      if (dropdownAvatar) dropdownAvatar.textContent = '?';
      if (dropdownUsername) dropdownUsername.textContent = 'Pengguna';
      if (dropdownEmail) dropdownEmail.textContent = '';
      if (userDropdownMenu) userDropdownMenu.classList.add('hidden');
      if (adminDropdownSection) adminDropdownSection.classList.add('hidden');
      const adminModal = document.getElementById('modalAdminServer');
      if (adminModal) adminModal.classList.add('hidden');
      const cloudModal = document.getElementById('cloudProjectsModal');
      if (cloudModal) cloudModal.classList.add('hidden');
      const profileModal = document.getElementById('userProfileModal');
      if (profileModal) profileModal.classList.add('hidden');
    }
  }

  function showAuthModal(initialView = 'login') {
    if (authOverlay) {
      authOverlay.classList.remove('hidden');
      showView(initialView);
    }
  }

  function hideAuthModal() {
    if (authOverlay) {
      authOverlay.classList.add('hidden');
    }
    if (otpCountdownTimer) clearInterval(otpCountdownTimer);
    if (resendCooldownTimer) clearInterval(resendCooldownTimer);
    if (resetCountdownTimer) clearInterval(resetCountdownTimer);
    if (resetResendCooldownTimer) clearInterval(resetResendCooldownTimer);
    resetPendingEmail = '';
    resetAuthorizedToken = null;
  }

  function logout() {
    sendOfflineSignal();
    stopHeartbeat();

    authToken = null;
    currentUser = null;
    try {
      localStorage.removeItem(STORAGE_KEY_TOKEN);
      localStorage.removeItem(STORAGE_KEY_USER);
      sessionStorage.removeItem(STORAGE_KEY_TOKEN);
      sessionStorage.removeItem(STORAGE_KEY_USER);
    } catch (e) {
      console.warn('[Auth] Gagal membersihkan storage:', e);
    }

    if (userDropdownMenu) userDropdownMenu.classList.add('hidden');
    updateUserNavbar();
    showAuthModal('login');
    showAlert('Anda telah keluar dari akun.', 'warning');
  }

  // ── Verifikasi Token Saat Web Dibuka ────────────────────────
  async function checkExistingSession() {
    const savedToken = localStorage.getItem(STORAGE_KEY_TOKEN);
    if (!savedToken) {
      showAuthModal('login');
      return;
    }

    try {
      const res = await fetch('/api/auth/me', {
        headers: { 'Authorization': 'Bearer ' + savedToken }
      });
      const data = await res.json();

      if (res.ok && data.success && data.user) {
        authToken = savedToken;
        currentUser = data.user;
        localStorage.setItem(STORAGE_KEY_USER, JSON.stringify(data.user));
        updateUserNavbar();
        hideAuthModal();
        startHeartbeat();
      } else {
        // Token tidak valid atau kedaluwarsa
        logout();
      }
    } catch (err) {
      console.warn('[Auth] Gagal verifikasi token me:', err.message);
      // Gunakan data cache jika offline
      const cached = localStorage.getItem(STORAGE_KEY_USER);
      if (cached) {
        try {
          currentUser = JSON.parse(cached);
          authToken = savedToken;
          updateUserNavbar();
          hideAuthModal();
          startHeartbeat();
          return;
        } catch (e) {}
      }
      showAuthModal('login');
    }
  }

  // Listener event jendela browser untuk deteksi aktif/tutup tab
  if (typeof window !== 'undefined') {
    window.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && authToken) {
        sendHeartbeat();
      }
    });

    window.addEventListener('beforeunload', () => {
      sendOfflineSignal();
    });
  }

  // ── Inisialisasi Event Listener DOM ─────────────────────────
  function init() {
    authOverlay = document.getElementById('authOverlay');
    authAlert = document.getElementById('authAlert');

    authViewLogin = document.getElementById('authViewLogin');
    authViewRegister = document.getElementById('authViewRegister');
    authViewOtp = document.getElementById('authViewOtp');
    authViewForgot = document.getElementById('authViewForgot');
    authViewResetCode = document.getElementById('authViewResetCode');
    authViewNewPassword = document.getElementById('authViewNewPassword');

    formLogin = document.getElementById('formLogin');
    formRegister = document.getElementById('formRegister');
    panelOtpVerification = document.getElementById('panelOtpVerification');
    formForgot = document.getElementById('formForgot');
    panelResetCode = document.getElementById('panelResetCode');
    formNewPassword = document.getElementById('formNewPassword');

    loginIdentifier = document.getElementById('loginIdentifier');
    loginPassword = document.getElementById('loginPassword');
    btnSubmitLogin = document.getElementById('btnSubmitLogin');

    registerUsername = document.getElementById('registerUsername');
    registerEmail = document.getElementById('registerEmail');
    registerPassword = document.getElementById('registerPassword');
    registerPasswordConfirm = document.getElementById('registerPasswordConfirm');
    btnSubmitRegister = document.getElementById('btnSubmitRegister');

    forgotIdentifier = document.getElementById('forgotIdentifier');
    btnSubmitForgot = document.getElementById('btnSubmitForgot');

    resetTargetEmailText = document.getElementById('resetTargetEmailText');
    resetCountdown = document.getElementById('resetCountdown');
    btnResendReset = document.getElementById('btnResendReset');
    btnSubmitVerifyReset = document.getElementById('btnSubmitVerifyReset');

    resetPasswordNew = document.getElementById('resetPasswordNew');
    resetPasswordConfirm = document.getElementById('resetPasswordConfirm');
    btnSubmitNewPassword = document.getElementById('btnSubmitNewPassword');

    otpInputsGroup = document.getElementById('otpInputsGroup');
    otpTargetEmailText = document.getElementById('otpTargetEmailText');
    otpCountdown = document.getElementById('otpCountdown');
    btnResendOtp = document.getElementById('btnResendOtp');
    btnSubmitOtp = document.getElementById('btnSubmitOtp');

    userProfileWrapper = document.getElementById('userProfileWrapper');
    btnUserMenu = document.getElementById('btnUserMenu');
    userAvatarInitial = document.getElementById('userAvatarInitial');
    userNameLabel = document.getElementById('userNameLabel');

    userDropdownMenu = document.getElementById('userDropdownMenu');
    dropdownAvatar = document.getElementById('dropdownAvatar');
    dropdownUsername = document.getElementById('dropdownUsername');
    dropdownEmail = document.getElementById('dropdownEmail');
    btnLogout = document.getElementById('btnLogout');

    initOtpBoxes();
    initResetCodeBoxes();

    // View Navigation Links
    const linkToRegister = document.getElementById('linkToRegister') || document.getElementById('linkSwitchToRegister');
    const linkToLogin = document.getElementById('linkToLogin') || document.getElementById('linkSwitchToLogin');
    const linkBackToLoginFromOtp = document.getElementById('linkBackToLoginFromOtp') || document.getElementById('linkBackToRegister');
    const linkForgotPassword = document.getElementById('linkForgotPassword');
    const linkBackToLoginFromForgot = document.getElementById('linkBackToLoginFromForgot');
    const linkBackToLoginFromResetCode = document.getElementById('linkBackToLoginFromResetCode');
    const linkBackToLoginFromNewPwd = document.getElementById('linkBackToLoginFromNewPwd');

    if (linkToRegister) linkToRegister.addEventListener('click', (e) => { e.preventDefault(); showView('register'); });
    if (linkToLogin) linkToLogin.addEventListener('click', (e) => { e.preventDefault(); showView('login'); });
    if (linkBackToLoginFromOtp) linkBackToLoginFromOtp.addEventListener('click', (e) => { e.preventDefault(); showView('login'); });
    if (linkForgotPassword) linkForgotPassword.addEventListener('click', (e) => { e.preventDefault(); showView('forgot'); });
    if (linkBackToLoginFromForgot) linkBackToLoginFromForgot.addEventListener('click', (e) => { e.preventDefault(); showView('login'); });
    if (linkBackToLoginFromResetCode) linkBackToLoginFromResetCode.addEventListener('click', (e) => { e.preventDefault(); showView('login'); });
    if (linkBackToLoginFromNewPwd) linkBackToLoginFromNewPwd.addEventListener('click', (e) => { e.preventDefault(); showView('login'); });

    // Fallback Tab Switches jika ada
    const tabAuthLogin = document.getElementById('tabAuthLogin');
    const tabAuthRegister = document.getElementById('tabAuthRegister');
    if (tabAuthLogin) tabAuthLogin.addEventListener('click', () => showView('login'));
    if (tabAuthRegister) tabAuthRegister.addEventListener('click', () => showView('register'));

    // Form Submits
    if (formLogin) {
      formLogin.addEventListener('submit', (e) => { e.preventDefault(); handleLogin(); });
    }
    if (formRegister) {
      formRegister.addEventListener('submit', (e) => { e.preventDefault(); handleRegister(); });
    }
    if (formForgot) {
      formForgot.addEventListener('submit', (e) => { e.preventDefault(); handleForgotPassword(); });
    }
    if (btnSubmitOtp) {
      btnSubmitOtp.addEventListener('click', handleVerifyOtp);
    }
    if (btnResendOtp) {
      btnResendOtp.addEventListener('click', handleResendOtp);
    }
    if (btnSubmitVerifyReset) {
      btnSubmitVerifyReset.addEventListener('click', handleVerifyResetCode);
    }
    if (btnResendReset) {
      btnResendReset.addEventListener('click', handleResendResetCode);
    }
    if (formNewPassword) {
      formNewPassword.addEventListener('submit', (e) => { e.preventDefault(); handleSaveNewPassword(); });
    }

    // Toggle Password Visibility
    const toggleLoginPwd = document.getElementById('toggleLoginPwd');
    const toggleRegisterPwd = document.getElementById('toggleRegisterPwd');
    const toggleRegisterConfirmPwd = document.getElementById('toggleRegisterConfirmPwd');
    const toggleResetNewPwd = document.getElementById('toggleResetNewPwd');
    const toggleResetConfirmPwd = document.getElementById('toggleResetConfirmPwd');

    if (toggleLoginPwd && loginPassword) {
      toggleLoginPwd.addEventListener('click', () => {
        const isPwd = loginPassword.type === 'password';
        loginPassword.type = isPwd ? 'text' : 'password';
        toggleLoginPwd.textContent = isPwd ? '🙈' : '👁️';
      });
    }
    if (toggleRegisterPwd && registerPassword) {
      toggleRegisterPwd.addEventListener('click', () => {
        const isPwd = registerPassword.type === 'password';
        registerPassword.type = isPwd ? 'text' : 'password';
        toggleRegisterPwd.textContent = isPwd ? '🙈' : '👁️';
      });
    }
    if (toggleRegisterConfirmPwd && registerPasswordConfirm) {
      toggleRegisterConfirmPwd.addEventListener('click', () => {
        const isPwd = registerPasswordConfirm.type === 'password';
        registerPasswordConfirm.type = isPwd ? 'text' : 'password';
        toggleRegisterConfirmPwd.textContent = isPwd ? '🙈' : '👁️';
      });
    }
    if (toggleResetNewPwd && resetPasswordNew) {
      toggleResetNewPwd.addEventListener('click', () => {
        const isPwd = resetPasswordNew.type === 'password';
        resetPasswordNew.type = isPwd ? 'text' : 'password';
        toggleResetNewPwd.textContent = isPwd ? '🙈' : '👁️';
      });
    }
    if (toggleResetConfirmPwd && resetPasswordConfirm) {
      toggleResetConfirmPwd.addEventListener('click', () => {
        const isPwd = resetPasswordConfirm.type === 'password';
        resetPasswordConfirm.type = isPwd ? 'text' : 'password';
        toggleResetConfirmPwd.textContent = isPwd ? '🙈' : '👁️';
      });
    }

    // User Profile Dropdown
    if (btnUserMenu && userDropdownMenu) {
      btnUserMenu.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!currentUser) {
          showAuthModal('login');
          return;
        }
        userDropdownMenu.classList.toggle('hidden');
      });

      userDropdownMenu.addEventListener('click', (e) => {
        e.stopPropagation();
      });

      document.addEventListener('click', (e) => {
        if (userDropdownMenu && !userDropdownMenu.classList.contains('hidden') && !userDropdownMenu.contains(e.target) && !btnUserMenu.contains(e.target)) {
          userDropdownMenu.classList.add('hidden');
        }
      });
    }

    if (btnLogout) {
      btnLogout.addEventListener('click', (e) => {
        if (e) {
          e.preventDefault();
          e.stopPropagation();
        }
        logout();
      });
    }

    // Periksa status sesi login saat startup
    checkExistingSession();

    const profileModal = document.getElementById('userProfileModal');
    const btnOpenProfileModal = document.getElementById('btnOpenProfileModal');
    const btnCloseProfileModal = document.getElementById('btnCloseProfileModal');
    const btnCloseProfileFooter = document.getElementById('btnCloseProfileFooter');
    const profileAlertBanner = document.getElementById('profileAlertBanner');
    const profileUsernameInput = document.getElementById('profileUsernameInput');
    const profileEmailDisplay = document.getElementById('profileEmailDisplay');
    const profileRoleSubtitle = document.getElementById('profileRoleSubtitle');
    const profileAvatarInput = document.getElementById('profileAvatarInput');
    const btnRemoveProfileAvatar = document.getElementById('btnRemoveProfileAvatar');
    const btnSaveProfileUsername = document.getElementById('btnSaveProfileUsername');
    const btnToggleProfilePassSection = document.getElementById('btnToggleProfilePassSection');
    const profilePassFlowContainer = document.getElementById('profilePassFlowContainer');
    const profilePassStepSend = document.getElementById('profilePassStepSend');
    const profilePassStepVerifyOtp = document.getElementById('profilePassStepVerifyOtp');
    const profilePassStepNewPass = document.getElementById('profilePassStepNewPass');
    const profilePassEmailHint = document.getElementById('profilePassEmailHint');
    const btnCancelProfilePass = document.getElementById('btnCancelProfilePass');
    const btnRequestProfilePassOtp = document.getElementById('btnRequestProfilePassOtp');
    const btnVerifyProfilePassOtp = document.getElementById('btnVerifyProfilePassOtp');
    const btnResendProfilePassOtp = document.getElementById('btnResendProfilePassOtp');
    const profileOtpInput = document.getElementById('profileOtpInput');
    const profileNewPassInput = document.getElementById('profileNewPassInput');
    const profileConfirmPassInput = document.getElementById('profileConfirmPassInput');
    const btnSaveProfileNewPass = document.getElementById('btnSaveProfileNewPass');
    let verifiedPassToken = '';

    function resetProfilePassFlow() {
      verifiedPassToken = '';
      if (profilePassFlowContainer) profilePassFlowContainer.classList.add('hidden');
      if (profilePassStepSend) profilePassStepSend.classList.remove('hidden');
      if (profilePassStepVerifyOtp) profilePassStepVerifyOtp.classList.add('hidden');
      if (profilePassStepNewPass) profilePassStepNewPass.classList.add('hidden');
      if (btnToggleProfilePassSection) btnToggleProfilePassSection.classList.remove('hidden');
      if (profileOtpInput) profileOtpInput.value = '';
      if (profileNewPassInput) profileNewPassInput.value = '';
      if (profileConfirmPassInput) profileConfirmPassInput.value = '';
    }

    function showProfileAlert(msg, isError) {
      if (!profileAlertBanner) return;
      profileAlertBanner.textContent = msg;
      profileAlertBanner.classList.remove('hidden');
      if (isError) {
        profileAlertBanner.style.background = 'rgba(239, 68, 68, 0.14)';
        profileAlertBanner.style.border = '1px solid rgba(239, 68, 68, 0.45)';
        profileAlertBanner.style.color = '#ef4444';
      } else {
        profileAlertBanner.style.background = 'rgba(16, 185, 129, 0.14)';
        profileAlertBanner.style.border = '1px solid rgba(16, 185, 129, 0.45)';
        profileAlertBanner.style.color = '#10b981';
      }
    }

    function openProfileModal() {
      if (!authToken || !currentUser || !profileModal) return;
      if (userDropdownMenu) userDropdownMenu.classList.add('hidden');
      if (profileAlertBanner) profileAlertBanner.classList.add('hidden');
      if (profileUsernameInput) profileUsernameInput.value = currentUser.username || '';
      if (profileEmailDisplay) profileEmailDisplay.textContent = currentUser.email || '-';
      if (profilePassEmailHint) profilePassEmailHint.textContent = currentUser.email || '-';
      if (profileRoleSubtitle) {
        profileRoleSubtitle.textContent = currentUser.isAdmin
          ? 'Akun Superadmin — Kelola foto profil, username & password'
          : 'Kelola foto profil, username & password akun Anda';
      }
      resetProfilePassFlow();
      updateUserNavbar();
      profileModal.classList.remove('hidden');
    }

    function closeProfileModal() {
      if (profileModal) profileModal.classList.add('hidden');
    }

    if (btnOpenProfileModal) btnOpenProfileModal.addEventListener('click', openProfileModal);
    if (btnCloseProfileModal) btnCloseProfileModal.addEventListener('click', closeProfileModal);
    if (btnCloseProfileFooter) btnCloseProfileFooter.addEventListener('click', closeProfileModal);

    function resizeImageToAvatarDataUrl(file) {
      return new Promise(function(resolve, reject) {
        const reader = new FileReader();
        reader.onerror = function() { reject(new Error('Gagal membaca file gambar.')); };
        reader.onload = function(ev) {
          const img = new Image();
          img.onerror = function() { reject(new Error('File bukan gambar yang valid.')); };
          img.onload = function() {
            const size = 256;
            const canvas = document.createElement('canvas');
            canvas.width = size;
            canvas.height = size;
            const ctx = canvas.getContext('2d');
            const minSide = Math.min(img.width, img.height);
            const sx = (img.width - minSide) / 2;
            const sy = (img.height - minSide) / 2;
            ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
            resolve(canvas.toDataURL('image/jpeg', 0.85));
          };
          img.src = ev.target.result;
        };
        reader.readAsDataURL(file);
      });
    }

    if (profileAvatarInput) {
      profileAvatarInput.addEventListener('change', async function(e) {
        const file = e.target.files && e.target.files[0];
        profileAvatarInput.value = '';
        if (!file || !authToken || !currentUser) return;
        try {
          showProfileAlert('Mengunggah foto profil...', false);
          const dataUrl = await resizeImageToAvatarDataUrl(file);
          const res = await fetch('/api/auth/profile/avatar', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer ' + authToken
            },
            body: JSON.stringify({ imageData: dataUrl })
          });
          const data = await res.json();
          if (!res.ok || !data.success) {
            throw new Error(data.error || 'Gagal mengunggah foto.');
          }
          currentUser.avatarUrl = data.avatarUrl;
          try { localStorage.setItem('arduiblok_user_data', JSON.stringify(currentUser)); } catch (err) {}
          updateUserNavbar();
          showProfileAlert('Foto profil berhasil diperbarui!', false);
        } catch (err) {
          showProfileAlert(err.message, true);
        }
      });
    }

    if (btnRemoveProfileAvatar) {
      btnRemoveProfileAvatar.addEventListener('click', async function() {
        if (!authToken || !currentUser) return;
        try {
          const res = await fetch('/api/auth/profile/avatar', {
            method: 'DELETE',
            headers: { 'Authorization': 'Bearer ' + authToken }
          });
          const data = await res.json();
          if (!res.ok || !data.success) {
            throw new Error(data.error || 'Gagal menghapus foto.');
          }
          currentUser.avatarUrl = '';
          try { localStorage.setItem('arduiblok_user_data', JSON.stringify(currentUser)); } catch (err) {}
          updateUserNavbar();
          showProfileAlert('Foto profil dihapus.', false);
        } catch (err) {
          showProfileAlert(err.message, true);
        }
      });
    }

    if (btnSaveProfileUsername) {
      btnSaveProfileUsername.addEventListener('click', async function() {
        if (!authToken || !currentUser || !profileUsernameInput) return;
        const clean = profileUsernameInput.value.trim();
        if (!clean) {
          showProfileAlert('Username tidak boleh kosong.', true);
          return;
        }
        try {
          const res = await fetch('/api/auth/username', {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer ' + authToken
            },
            body: JSON.stringify({ username: clean })
          });
          const data = await res.json();
          if (!res.ok || !data.success) {
            throw new Error(data.error || 'Gagal mengubah username.');
          }
          currentUser.username = data.user.username;
          try { localStorage.setItem('arduiblok_user_data', JSON.stringify(currentUser)); } catch (err) {}
          updateUserNavbar();
          showProfileAlert('Username berhasil diubah menjadi: ' + currentUser.username, false);
        } catch (err) {
          showProfileAlert(err.message, true);
        }
      });
    }

    if (btnToggleProfilePassSection) {
      btnToggleProfilePassSection.addEventListener('click', function() {
        if (profilePassFlowContainer) profilePassFlowContainer.classList.remove('hidden');
        if (profilePassStepSend) profilePassStepSend.classList.remove('hidden');
        btnToggleProfilePassSection.classList.add('hidden');
      });
    }

    if (btnCancelProfilePass) {
      btnCancelProfilePass.addEventListener('click', resetProfilePassFlow);
    }

    async function handleSendProfilePassOtp(triggerBtn) {
      if (!authToken || !currentUser) return;
      if (triggerBtn) triggerBtn.disabled = true;
      try {
        showProfileAlert('Mengirim kode verifikasi ke email...', false);
        const res = await fetch('/api/auth/password/request-otp', {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + authToken }
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Gagal mengirim kode OTP.');
        }
        if (profilePassStepSend) profilePassStepSend.classList.add('hidden');
        if (profilePassStepVerifyOtp) profilePassStepVerifyOtp.classList.remove('hidden');
        if (profilePassStepNewPass) profilePassStepNewPass.classList.add('hidden');
        showProfileAlert(data.message || 'Kode OTP terkirim ke email Anda. Masukkan kode lalu klik Verifikasi OTP.', false);
        if (profileOtpInput) profileOtpInput.focus();
      } catch (err) {
        showProfileAlert(err.message, true);
      } finally {
        if (triggerBtn) triggerBtn.disabled = false;
      }
    }

    if (btnVerifyProfilePassOtp) {
      btnVerifyProfilePassOtp.addEventListener('click', async function() {
        if (!authToken || !currentUser) return;
        const otp = profileOtpInput ? profileOtpInput.value.trim() : '';
        if (!otp) {
          showProfileAlert('Masukkan kode OTP yang dikirim ke email Anda.', true);
          return;
        }
        btnVerifyProfilePassOtp.disabled = true;
        try {
          const res = await fetch('/api/auth/password/verify-otp', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer ' + authToken
            },
            body: JSON.stringify({ otp })
          });
          const data = await res.json();
          if (!res.ok || !data.success || !data.verifiedToken) {
            throw new Error(data.error || 'Kode OTP tidak valid.');
          }
          verifiedPassToken = data.verifiedToken;
          if (profilePassStepVerifyOtp) profilePassStepVerifyOtp.classList.add('hidden');
          if (profilePassStepNewPass) profilePassStepNewPass.classList.remove('hidden');
          showProfileAlert(data.message || 'OTP terverifikasi! Silakan masukkan password baru.', false);
          if (profileNewPassInput) profileNewPassInput.focus();
        } catch (err) {
          showProfileAlert(err.message, true);
        } finally {
          btnVerifyProfilePassOtp.disabled = false;
        }
      });
    }

    if (btnRequestProfilePassOtp) {
      btnRequestProfilePassOtp.addEventListener('click', function() {
        handleSendProfilePassOtp(btnRequestProfilePassOtp);
      });
    }

    if (btnResendProfilePassOtp) {
      btnResendProfilePassOtp.addEventListener('click', function() {
        handleSendProfilePassOtp(btnResendProfilePassOtp);
      });
    }

    if (btnSaveProfileNewPass) {
      btnSaveProfileNewPass.addEventListener('click', async function() {
        if (!authToken || !currentUser) return;
        const p1 = profileNewPassInput ? profileNewPassInput.value : '';
        const p2 = profileConfirmPassInput ? profileConfirmPassInput.value : '';
        if (!verifiedPassToken) {
          showProfileAlert('Silakan verifikasi kode OTP terlebih dahulu.', true);
          return;
        }
        if (p1.length < 6) {
          showProfileAlert('Password baru minimal 6 karakter.', true);
          return;
        }
        if (p1 !== p2) {
          showProfileAlert('Konfirmasi password tidak cocok.', true);
          return;
        }
        btnSaveProfileNewPass.disabled = true;
        try {
          const res = await fetch('/api/auth/password/confirm', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer ' + authToken
            },
            body: JSON.stringify({ verifiedToken: verifiedPassToken, newPassword: p1 })
          });
          const data = await res.json();
          if (!res.ok || !data.success) {
            throw new Error(data.error || 'Gagal memperbarui password.');
          }
          resetProfilePassFlow();
          showProfileAlert('Password berhasil diperbarui!', false);
        } catch (err) {
          showProfileAlert(err.message, true);
        } finally {
          btnSaveProfileNewPass.disabled = false;
        }
      });
    }

    // Item Pilih Server & Cek Update khusus APK Android
    const hasAndroidUiBridge = !!(window.ArduiBlokAndroidUI && typeof window.ArduiBlokAndroidUI.openServerSelector === 'function');
    const androidServerDropdownSection = document.getElementById('androidServerDropdownSection');
    const btnOpenAndroidServerSelector = document.getElementById('btnOpenAndroidServerSelector');
    const loginAndroidServerWrap = document.getElementById('loginAndroidServerWrap');
    const btnLoginSwitchServer = document.getElementById('btnLoginSwitchServer');

    if (hasAndroidUiBridge) {
      if (androidServerDropdownSection) androidServerDropdownSection.classList.remove('hidden');
      if (loginAndroidServerWrap) loginAndroidServerWrap.classList.remove('hidden');
    }
    if (btnOpenAndroidServerSelector) {
      btnOpenAndroidServerSelector.addEventListener('click', function(e) {
        e.preventDefault();
        e.stopPropagation();
        if (userDropdownMenu) userDropdownMenu.classList.add('hidden');
        if (window.ArduiBlokAndroidUI && window.ArduiBlokAndroidUI.openServerSelector) {
          window.ArduiBlokAndroidUI.openServerSelector();
        }
      });
    }
    if (btnLoginSwitchServer) {
      btnLoginSwitchServer.addEventListener('click', function(e) {
        e.preventDefault();
        if (window.ArduiBlokAndroidUI && window.ArduiBlokAndroidUI.openServerSelector) {
          window.ArduiBlokAndroidUI.openServerSelector();
        }
      });
    }
  }

  // Export module
  root.ArduiBlokAuth = {
    init,
    showAuthModal,
    hideAuthModal,
    logout,
    getToken: () => authToken,
    getUser: () => currentUser,
    isLoggedIn: () => !!authToken
  };

  // Jalankan saat DOM siap
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})(typeof window !== 'undefined' ? window : this);
