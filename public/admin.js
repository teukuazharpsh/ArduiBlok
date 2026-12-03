/**
 * ArduiBlok — Superadmin Server Panel Controller (public/admin.js)
 * Manages server statistics, database backup downloads, and restore operations.
 */

(function(root) {
  'use strict';

  let modalAdminServer, btnCloseAdminModal, btnCancelAdminModal, btnMaximizeAdminModal;
  let btnOpenAdminPanel, btnDownloadBackup, btnRestoreBackup, fileRestoreInput;
  let adminAlertBanner, adminUserSearchInput, adminUsersTableBody;
  let statTotalUsers, statOnlineUsers, statVerifiedUsers, statUnverifiedUsers, statDbSize, statUptime;
  let updaterBranchSelect, updaterActiveBranch, updaterStatusBadge, updaterLocalCommit, updaterLocalDate;
  let updaterRemoteCol, updaterRemoteCommit, updaterBehindCount, updaterCommitMessage;
  let btnCheckUpdate, btnApplyUpdate, updaterLogBox, updaterLogContent, btnCloseUpdaterLog;
  let cachedUpdateInfo = null;
  let adminRefreshInterval = null;

  let cachedUsers = [];

  function init() {
    modalAdminServer = document.getElementById('modalAdminServer');
    btnCloseAdminModal = document.getElementById('btnCloseAdminModal');
    btnCancelAdminModal = document.getElementById('btnCancelAdminModal');
    btnMaximizeAdminModal = document.getElementById('btnMaximizeAdminModal');
    btnOpenAdminPanel = document.getElementById('btnOpenAdminPanel');
    btnDownloadBackup = document.getElementById('btnDownloadBackup');
    btnRestoreBackup = document.getElementById('btnRestoreBackup');
    fileRestoreInput = document.getElementById('fileRestoreInput');
    adminAlertBanner = document.getElementById('adminAlertBanner');
    adminUserSearchInput = document.getElementById('adminUserSearchInput');
    adminUsersTableBody = document.getElementById('adminUsersTableBody');

    statTotalUsers = document.getElementById('statTotalUsers');
    statOnlineUsers = document.getElementById('statOnlineUsers');
    statVerifiedUsers = document.getElementById('statVerifiedUsers');
    statUnverifiedUsers = document.getElementById('statUnverifiedUsers');
    statDbSize = document.getElementById('statDbSize');
    statUptime = document.getElementById('statUptime');

    updaterBranchSelect = document.getElementById('updaterBranchSelect');
    updaterActiveBranch = document.getElementById('updaterActiveBranch');
    updaterStatusBadge = document.getElementById('updaterStatusBadge');
    updaterLocalCommit = document.getElementById('updaterLocalCommit');
    updaterLocalDate = document.getElementById('updaterLocalDate');
    updaterRemoteCol = document.getElementById('updaterRemoteCol');
    updaterRemoteCommit = document.getElementById('updaterRemoteCommit');
    updaterBehindCount = document.getElementById('updaterBehindCount');
    updaterCommitMessage = document.getElementById('updaterCommitMessage');
    btnCheckUpdate = document.getElementById('btnCheckUpdate');
    btnApplyUpdate = document.getElementById('btnApplyUpdate');
    updaterLogBox = document.getElementById('updaterLogBox');
    updaterLogContent = document.getElementById('updaterLogContent');
    btnCloseUpdaterLog = document.getElementById('btnCloseUpdaterLog');

    // Event: Maximize / Restore Layar Panel
    if (btnMaximizeAdminModal) {
      btnMaximizeAdminModal.addEventListener('click', toggleMaximizeAdminModal);
    }
    restoreMaximizeState();

    // Event: Buka Modal Admin dari Dropdown
    if (btnOpenAdminPanel) {
      btnOpenAdminPanel.addEventListener('click', function(e) {
        e.preventDefault();
        e.stopPropagation();
        const userMenu = document.getElementById('userDropdownMenu');
        if (userMenu) userMenu.classList.add('hidden');
        openAdminModal();
      });
    }

    // Event: Tutup Modal Admin
    if (btnCloseAdminModal) btnCloseAdminModal.addEventListener('click', closeAdminModal);
    if (btnCancelAdminModal) btnCancelAdminModal.addEventListener('click', closeAdminModal);

    // Tutup saat klik di luar kontainer modal
    if (modalAdminServer) {
      modalAdminServer.addEventListener('click', function(e) {
        if (e.target === modalAdminServer) {
          closeAdminModal();
        }
      });
    }

    // Event: Unduh Backup
    if (btnDownloadBackup) {
      btnDownloadBackup.addEventListener('click', handleDownloadBackup);
    }

    // Event: Pulihkan Data (Restore)
    if (btnRestoreBackup) {
      btnRestoreBackup.addEventListener('click', handleRestoreBackup);
    }

    // Event: Filter Pencarian Pengguna
    if (adminUserSearchInput) {
      adminUserSearchInput.addEventListener('input', function() {
        renderUsersTable(adminUserSearchInput.value);
      });
    }

    // Event: OTA Git Updater
    if (updaterBranchSelect) {
      updaterBranchSelect.addEventListener('change', () => {
        loadUpdateStatus(updaterBranchSelect.value, false);
      });
    }
    if (btnCheckUpdate) {
      btnCheckUpdate.addEventListener('click', handleCheckUpdate);
    }
    if (btnApplyUpdate) {
      btnApplyUpdate.addEventListener('click', handleApplyUpdate);
    }
    if (btnCloseUpdaterLog && updaterLogBox) {
      btnCloseUpdaterLog.addEventListener('click', () => {
        updaterLogBox.classList.add('hidden');
      });
    }

    // Event: Google Drive Auto-Backup
    const btnGdConnect = document.getElementById('btnGdriveConnect');
    const btnGdDisconnect = document.getElementById('btnGdriveDisconnect');
    const btnGdSaveFolder = document.getElementById('btnGdriveSaveFolder');
    const btnGdBackupNow = document.getElementById('btnGdriveBackupNow');
    const chkGdEnabled = document.getElementById('chkGdriveEnabled');

    if (btnGdConnect) btnGdConnect.addEventListener('click', handleGdriveConnect);
    if (btnGdDisconnect) btnGdDisconnect.addEventListener('click', handleGdriveDisconnect);
    if (btnGdSaveFolder) btnGdSaveFolder.addEventListener('click', handleGdriveSaveFolder);
    if (btnGdBackupNow) btnGdBackupNow.addEventListener('click', handleGdriveBackupNow);
    if (chkGdEnabled) chkGdEnabled.addEventListener('change', handleGdriveSaveFolder);

    window.addEventListener('message', (ev) => {
      if (ev && ev.data && ev.data.type === 'arduiblok_gdrive_connected') {
        showAlert('Google Drive berhasil terhubung: ' + (ev.data.email || ''), 'success');
        loadGdriveStatus();
      }
    });
  }

  function getAuthHeader() {
    const token = root.ArduiBlokAuth && root.ArduiBlokAuth.getToken ? root.ArduiBlokAuth.getToken() : null;
    return token ? { 'Authorization': `Bearer ${token}` } : {};
  }

  function showAlert(msg, type = 'success') {
    if (!adminAlertBanner) return;
    adminAlertBanner.className = `admin-alert ${type}`;
    adminAlertBanner.textContent = msg;
    adminAlertBanner.classList.remove('hidden');

    setTimeout(() => {
      if (adminAlertBanner) adminAlertBanner.classList.add('hidden');
    }, 5000);
  }

  function hideAlert() {
    if (adminAlertBanner) adminAlertBanner.classList.add('hidden');
  }

  function toggleMaximizeAdminModal() {
    if (!modalAdminServer) return;
    const container = modalAdminServer.querySelector('.admin-modal-container');
    if (!container) return;
    const isMax = container.classList.toggle('is-maximized');
    updateMaximizeIcons(isMax);
    try {
      localStorage.setItem('arduiblok_admin_maximized', isMax ? 'true' : 'false');
    } catch (e) {}
  }

  function updateMaximizeIcons(isMax) {
    if (!btnMaximizeAdminModal) return;
    const iconMax = btnMaximizeAdminModal.querySelector('.admin-icon-maximize');
    const iconRes = btnMaximizeAdminModal.querySelector('.admin-icon-restore');
    if (iconMax && iconRes) {
      if (isMax) {
        iconMax.classList.add('hidden');
        iconRes.classList.remove('hidden');
        btnMaximizeAdminModal.title = 'Kecilkan Tampilan Panel';
      } else {
        iconMax.classList.remove('hidden');
        iconRes.classList.add('hidden');
        btnMaximizeAdminModal.title = 'Perbesar Layar Penuh (Maximize)';
      }
    }
  }

  function restoreMaximizeState() {
    try {
      const saved = localStorage.getItem('arduiblok_admin_maximized') === 'true';
      if (!modalAdminServer) return;
      const container = modalAdminServer.querySelector('.admin-modal-container');
      if (container) {
        if (saved) {
          container.classList.add('is-maximized');
        } else {
          container.classList.remove('is-maximized');
        }
        updateMaximizeIcons(saved);
      }
    } catch (e) {}
  }

  function formatRelativeTime(isoString) {
    if (!isoString) return 'Belum pernah';
    const timeMs = new Date(isoString).getTime();
    if (isNaN(timeMs)) return '-';
    const diffSec = Math.floor((Date.now() - timeMs) / 1000);
    if (diffSec < 60) return 'Baru saja';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)} mnt lalu`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} jam lalu`;
    if (diffSec < 172800) return 'Kemarin';
    return new Date(isoString).toLocaleDateString('id-ID', {
      day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'
    });
  }

  async function openAdminModal() {
    if (!modalAdminServer) return;
    hideAlert();
    restoreMaximizeState();
    modalAdminServer.classList.remove('hidden');
    await loadServerStats();
    await loadUsersList();
    await loadBranchesList();
    await loadGdriveStatus();

    // Auto-refresh data setiap 20 detik selama modal admin terbuka
    if (adminRefreshInterval) clearInterval(adminRefreshInterval);
    adminRefreshInterval = setInterval(async () => {
      if (modalAdminServer && !modalAdminServer.classList.contains('hidden')) {
        await loadServerStats();
        await loadUsersList(true);
      }
    }, 20000);
  }

  function closeAdminModal() {
    if (adminRefreshInterval) {
      clearInterval(adminRefreshInterval);
      adminRefreshInterval = null;
    }
    if (modalAdminServer) {
      modalAdminServer.classList.add('hidden');
    }
  }

  // ── 1. Ambil Statistik Server ────────────────────────────────
  async function loadServerStats() {
    try {
      const res = await fetch('/api/admin/stats', {
        headers: getAuthHeader()
      });
      if (!res.ok) {
        throw new Error('Gagal memuat statistik server (Status ' + res.status + ')');
      }
      const data = await res.json();
      if (!data.success || !data.stats) return;

      const s = data.stats;
      if (statTotalUsers) statTotalUsers.textContent = s.totalUsers || 0;
      if (statOnlineUsers) statOnlineUsers.textContent = s.onlineUsers || 0;
      if (statVerifiedUsers) statVerifiedUsers.textContent = s.verifiedUsers || 0;
      if (statUnverifiedUsers) statUnverifiedUsers.textContent = s.unverifiedUsers || 0;
      
      const sizeKb = Math.round((s.dbSizeBytes || 0) / 1024 * 10) / 10;
      if (statDbSize) statDbSize.textContent = `${sizeKb} KB`;

      if (statUptime && s.uptimeSeconds !== undefined) {
        const h = Math.floor(s.uptimeSeconds / 3600);
        const m = Math.floor((s.uptimeSeconds % 3600) / 60);
        statUptime.textContent = `Uptime: ${h} jam ${m} mnt`;
      }
    } catch (err) {
      console.warn('[Admin] Load stats failed:', err.message);
    }
  }

  // ── 2. Ambil Daftar Pengguna ─────────────────────────────────
  async function loadUsersList(isSilent = false) {
    if (!adminUsersTableBody) return;
    if (!isSilent) {
      adminUsersTableBody.innerHTML = '<tr><td colspan="7" style="text-align: center; color: var(--text-secondary); padding: 24px;">Memuat data pengguna...</td></tr>';
    }

    try {
      const res = await fetch('/api/admin/users', {
        headers: getAuthHeader()
      });
      if (!res.ok) {
        throw new Error('Gagal memuat daftar pengguna.');
      }
      const data = await res.json();
      if (data.success && Array.isArray(data.users)) {
        cachedUsers = data.users;
        renderUsersTable(adminUserSearchInput ? adminUserSearchInput.value : '');
      }
    } catch (err) {
      if (!isSilent) {
        adminUsersTableBody.innerHTML = `<tr><td colspan="7" style="text-align: center; color: #ef4444; padding: 24px;">${err.message}</td></tr>`;
      }
    }
  }

  function renderUsersTable(query = '') {
    if (!adminUsersTableBody) return;
    const cleanQ = query.trim().toLowerCase();
    const filtered = cachedUsers.filter(u => {
      if (!cleanQ) return true;
      return (u.username && u.username.toLowerCase().includes(cleanQ)) ||
             (u.email && u.email.toLowerCase().includes(cleanQ));
    });

    if (filtered.length === 0) {
      adminUsersTableBody.innerHTML = '<tr><td colspan="7" style="text-align: center; color: var(--text-secondary); padding: 24px;">Tidak ada pengguna yang cocok.</td></tr>';
      return;
    }

    const currentUserId = root.ArduiBlokAuth && root.ArduiBlokAuth.getUser() ? root.ArduiBlokAuth.getUser().id : null;

    adminUsersTableBody.innerHTML = filtered.map((u, i) => {
      const isSelf = u.id === currentUserId;
      const onlineBadge = u.isOnline
        ? '<span class="badge-online"><span class="online-indicator-dot pulsing"></span> Online</span>'
        : '<span class="badge-offline"><span class="offline-dot"></span> Offline</span>';

      const statusBadge = u.isVerified
        ? '<span class="badge-verified">✅ Terverifikasi</span>'
        : '<span class="badge-unverified">⏳ Belum OTP</span>';

      const lastActiveFormatted = u.isOnline
        ? '<span style="color: #34d399; font-weight: 600; font-size: 11px;">Sedang aktif</span>'
        : (u.lastActiveAt ? `<span style="color: #94a3b8; font-size: 11px;">${formatRelativeTime(u.lastActiveAt)}</span>` : '<span style="color: #64748b; font-size: 11px;">Belum aktif</span>');

      const actionBtn = isSelf
        ? '<span style="color: #64748b; font-size: 11px; font-weight: 600; font-style: italic;">(Akun Anda)</span>'
        : `<button class="btn-del-user" data-id="${u.id}" data-name="${u.username || u.email}">Hapus</button>`;

      return `
        <tr>
          <td style="text-align: center; color: #64748b; font-weight: 600;">${i + 1}</td>
          <td><span style="font-weight: 600; color: #ffffff;">${escapeHtml(u.username || '-')}</span></td>
          <td><span style="font-family: 'JetBrains Mono', Consolas, monospace; font-size: 12px; color: #93c5fd;">${escapeHtml(u.email || '-')}</span></td>
          <td style="text-align: center;">${onlineBadge}</td>
          <td style="text-align: center;">${statusBadge}</td>
          <td>${lastActiveFormatted}</td>
          <td style="text-align: center;">${actionBtn}</td>
        </tr>
      `;
    }).join('');

    // Pasang listener hapus pengguna
    const delButtons = adminUsersTableBody.querySelectorAll('.btn-del-user');
    delButtons.forEach(btn => {
      btn.addEventListener('click', function(e) {
        const id = this.getAttribute('data-id');
        const name = this.getAttribute('data-name');
        handleDeleteUser(id, name);
      });
    });
  }

  async function handleDeleteUser(userId, name) {
    if (!confirm(`Apakah Anda yakin ingin menghapus akun "${name}"? Tindakan ini tidak dapat dibatalkan.`)) {
      return;
    }

    try {
      const res = await fetch(`/api/admin/users/${userId}`, {
        method: 'DELETE',
        headers: getAuthHeader()
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Gagal menghapus pengguna.');
      }
      showAlert(`Pengguna "${name}" berhasil dihapus.`, 'success');
      await loadServerStats();
      await loadUsersList();
    } catch (err) {
      showAlert(err.message, 'error');
    }
  }

  // ── 3. Unduh Cadangan Data (Backup) ──────────────────────────
  async function handleDownloadBackup() {
    hideAlert();
    try {
      const res = await fetch('/api/admin/backup', {
        headers: getAuthHeader()
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Gagal mengunduh file backup server.');
      }

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      const nowStr = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `arduiblok_db_backup_${nowStr}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);

      showAlert('Cadangan data berhasil diunduh ke komputer Anda!', 'success');
    } catch (err) {
      showAlert('Gagal backup data: ' + err.message, 'error');
    }
  }

  // ── 4. Pulihkan Data ke Server (Restore) ─────────────────────
  async function handleRestoreBackup() {
    hideAlert();
    if (!fileRestoreInput || !fileRestoreInput.files || fileRestoreInput.files.length === 0) {
      showAlert('Mohon pilih file cadangan (.json) terlebih dahulu sebelum memulihkan.', 'error');
      return;
    }

    const file = fileRestoreInput.files[0];
    if (!file.name.toLowerCase().endsWith('.json')) {
      showAlert('Format file tidak valid. Harap pilih file berekstensi .json.', 'error');
      return;
    }

    const confirmed = confirm(
      '⚠️ PERINGATAN PEMULIHAN DATA:\n\n' +
      'Memulihkan data akan MENIMPA seluruh akun dan database saat ini di server Railway dengan data dari file backup yang dipilih.\n\n' +
      'Apakah Anda benar-benar yakin ingin melanjutkan pemulihan?'
    );

    if (!confirmed) return;

    btnRestoreBackup.disabled = true;
    btnRestoreBackup.textContent = 'Memulihkan...';

    const reader = new FileReader();
    reader.onload = async function(e) {
      try {
        let parsed;
        try {
          parsed = JSON.parse(e.target.result);
        } catch (jsonErr) {
          throw new Error('File tidak dapat dibaca sebagai format JSON yang valid.');
        }

        const res = await fetch('/api/admin/restore', {
          method: 'POST',
          headers: {
            ...getAuthHeader(),
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(parsed)
        });

        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Gagal memulihkan database.');
        }

        showAlert(data.message || 'Data server berhasil dipulihkan!', 'success');
        fileRestoreInput.value = '';
        await loadServerStats();
        await loadUsersList();
      } catch (err) {
        showAlert('Pemulihan gagal: ' + err.message, 'error');
      } finally {
        btnRestoreBackup.disabled = false;
        btnRestoreBackup.textContent = 'Mulai Pulihkan Data';
      }
    };

    reader.onerror = function() {
      showAlert('Gagal membaca file dari komputer.', 'error');
      btnRestoreBackup.disabled = false;
      btnRestoreBackup.textContent = 'Mulai Pulihkan Data';
    };

    reader.readAsText(file);
  }

  // ── 5. Ambil Daftar Branch & Status Pembaruan Git OTA ───────
  async function loadBranchesList() {
    if (!updaterBranchSelect) return;
    try {
      const res = await fetch('/api/admin/update/branches', { headers: getAuthHeader() });
      if (!res.ok) throw new Error('Status ' + res.status);
      const data = await res.json();
      if (!data.success || !Array.isArray(data.branches)) return;

      const current = data.currentBranch || 'main';
      updaterBranchSelect.innerHTML = data.branches.map(b => {
        const isCurrent = b === current;
        return `<option value="${escapeHtml(b)}"${isCurrent ? ' selected' : ''}>${escapeHtml(b)}${isCurrent ? ' (Aktif)' : ''}</option>`;
      }).join('');

      await loadUpdateStatus(updaterBranchSelect.value || current, true);
    } catch (err) {
      console.warn('[Admin Updater] Load branches failed:', err.message);
      await loadUpdateStatus('main', true);
    }
  }

  async function loadUpdateStatus(targetBranch = '', isSilent = false) {
    if (!updaterStatusBadge) return;

    const branchToInspect = targetBranch || (updaterBranchSelect ? updaterBranchSelect.value : '') || 'main';

    if (!isSilent) {
      updaterStatusBadge.className = 'updater-badge badge-checking';
      updaterStatusBadge.innerHTML = '<span class="updater-spinner-sm"></span> Memeriksa GitHub...';
    }

    try {
      const res = await fetch(`/api/admin/update/status?branch=${encodeURIComponent(branchToInspect)}`, {
        headers: getAuthHeader()
      });
      if (!res.ok) throw new Error('Status ' + res.status);

      const data = await res.json();
      if (!data.success || !data.update) return;

      const u = data.update;
      cachedUpdateInfo = u;

      if (updaterActiveBranch) updaterActiveBranch.textContent = u.currentBranch || '-';
      if (updaterLocalCommit) updaterLocalCommit.textContent = u.localHash || '-';
      if (updaterLocalDate) updaterLocalDate.textContent = u.localDate ? `(${u.localDate})` : '';

      if (updaterCommitMessage) {
        updaterCommitMessage.textContent = u.isSameBranch
          ? (u.localMessage || '-')
          : `[${u.targetBranch}] ${u.remoteMessage || '-'}`;
      }

      if (u.fetchError) {
        updaterStatusBadge.className = 'updater-badge badge-offline';
        updaterStatusBadge.textContent = '⚠️ Gagal Cek GitHub';
        if (updaterRemoteCol) updaterRemoteCol.style.display = 'none';
        if (btnApplyUpdate) btnApplyUpdate.disabled = true;
        return u;
      }

      if (!u.isSameBranch) {
        // Target branch berbeda dari branch aktif
        updaterStatusBadge.className = 'updater-badge badge-update-available';
        updaterStatusBadge.innerHTML = `🔀 Branch Berbeda (${escapeHtml(u.targetBranch)})`;

        if (updaterRemoteCol) updaterRemoteCol.style.display = 'flex';
        if (updaterRemoteCommit) updaterRemoteCommit.textContent = u.remoteHash || '-';
        if (updaterBehindCount) updaterBehindCount.textContent = 'Klik Beralih';

        if (btnApplyUpdate) {
          btnApplyUpdate.disabled = false;
          btnApplyUpdate.className = 'btn btn-compile admin-action-btn';
          btnApplyUpdate.innerHTML = `<svg class="svg-icon" viewBox="0 0 24 24"><polyline points="16 3 21 3 21 8"></polyline><line x1="4" y1="20" x2="21" y2="3"></line><polyline points="21 16 21 21 16 21"></polyline><line x1="15" y1="15" x2="21" y2="21"></line><line x1="4" y1="4" x2="9" y2="9"></line></svg><span>Beralih ke "${escapeHtml(u.targetBranch)}" & Muat Ulang</span>`;
          btnApplyUpdate.title = `Beralih ke branch ${u.targetBranch} dan restart server`;
        }
      } else if (u.hasUpdate) {
        // Branch sama & ada update commit baru di GitHub
        updaterStatusBadge.className = 'updater-badge badge-update-available';
        updaterStatusBadge.innerHTML = `⬇️ ${u.commitsBehind} Pembaruan Tersedia`;

        if (updaterRemoteCol) updaterRemoteCol.style.display = 'flex';
        if (updaterRemoteCommit) updaterRemoteCommit.textContent = u.remoteHash || '-';
        if (updaterBehindCount) updaterBehindCount.textContent = `${u.commitsBehind} commit baru`;

        if (btnApplyUpdate) {
          btnApplyUpdate.disabled = false;
          btnApplyUpdate.className = 'btn btn-compile admin-action-btn';
          btnApplyUpdate.innerHTML = '<svg class="svg-icon" viewBox="0 0 24 24"><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path></svg><span>Terapkan Pembaruan Sekarang</span>';
          btnApplyUpdate.title = `Tarik ${u.commitsBehind} pembaruan terbaru dari GitHub`;
        }
      } else {
        // Branch sama & sudah versi terbaru
        updaterStatusBadge.className = 'updater-badge badge-up-to-date';
        updaterStatusBadge.textContent = '✅ Versi Terbaru (Up to Date)';
        if (updaterRemoteCol) updaterRemoteCol.style.display = 'none';

        if (btnApplyUpdate) {
          btnApplyUpdate.disabled = true;
          btnApplyUpdate.className = 'btn btn-secondary admin-action-btn';
          btnApplyUpdate.innerHTML = '<svg class="svg-icon" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"></polyline></svg><span>Versi Branch Sudah Paling Baru</span>';
          btnApplyUpdate.title = 'Tidak ada commit pembaruan baru di GitHub';
        }
      }

      return u;
    } catch (err) {
      console.warn('[Admin Updater] Check failed:', err.message);
      if (updaterStatusBadge) {
        updaterStatusBadge.className = 'updater-badge badge-offline';
        updaterStatusBadge.textContent = '⚠️ Gagal Cek Status';
      }
    }
  }

  async function handleCheckUpdate() {
    hideAlert();
    if (btnCheckUpdate) {
      btnCheckUpdate.disabled = true;
      btnCheckUpdate.innerHTML = '<span class="updater-spinner-sm"></span> <span>Memeriksa...</span>';
    }

    try {
      const targetBranch = updaterBranchSelect ? updaterBranchSelect.value : '';
      const u = await loadUpdateStatus(targetBranch, false);
      if (u) {
        if (!u.isSameBranch) {
          showAlert(`Branch "${u.targetBranch}" siap dipasang. Klik tombol "Beralih ke ${u.targetBranch} & Muat Ulang".`, 'warning');
        } else if (u.hasUpdate) {
          showAlert(`Ditemukan ${u.commitsBehind} commit pembaruan baru di branch "${u.targetBranch}"! Klik "Terapkan Pembaruan Sekarang".`, 'warning');
        } else if (u.fetchError) {
          showAlert('Tidak dapat terhubung ke remote GitHub: ' + u.fetchError, 'error');
        } else {
          showAlert(`ArduiBlok branch "${u.currentBranch}" sudah menggunakan versi paling baru dari GitHub.`, 'success');
        }
      }
    } catch (err) {
      showAlert('Gagal memeriksa pembaruan: ' + err.message, 'error');
    } finally {
      if (btnCheckUpdate) {
        btnCheckUpdate.disabled = false;
        btnCheckUpdate.innerHTML = '<svg class="svg-icon" viewBox="0 0 24 24"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/></svg><span>Periksa Pembaruan</span>';
      }
    }
  }

  async function handleApplyUpdate() {
    hideAlert();
    const targetBranch = (updaterBranchSelect ? updaterBranchSelect.value : '') || (cachedUpdateInfo && cachedUpdateInfo.targetBranch) || 'main';
    const currentBranch = (cachedUpdateInfo && cachedUpdateInfo.currentBranch) || 'main';
    const isSwitch = targetBranch !== currentBranch;

    const confirmMsg = isSwitch
      ? `🔀 KONFIRMASI BERALIH BRANCH ARDUIBLOK:\n\n` +
        `Sistem akan beralih dari branch "${currentBranch}" ke branch "${targetBranch}", menarik kode terbaru via git pull, dan memuat ulang server secara otomatis.\n\n` +
        `Lanjutkan beralih ke branch "${targetBranch}"?`
      : `🚀 KONFIRMASI PEMBARUAN ARDUIBLOK (OTA UPDATER):\n\n` +
        `Sistem akan menarik kode terbaru dari GitHub branch "${currentBranch}" via git pull dan memuat ulang server secara otomatis.\n\n` +
        `Lanjutkan pembaruan sekarang?`;

    const confirmed = confirm(confirmMsg);
    if (!confirmed) return;

    if (btnApplyUpdate) {
      btnApplyUpdate.disabled = true;
      btnApplyUpdate.innerHTML = `<span class="updater-spinner-sm"></span> <span>${isSwitch ? 'Beralih Branch...' : 'Menarik Pembaruan...'}</span>`;
    }

    if (updaterLogBox) updaterLogBox.classList.remove('hidden');
    if (updaterLogContent) {
      updaterLogContent.textContent = isSwitch
        ? `[OTA] Beralih dari "${currentBranch}" ke "${targetBranch}"...\n`
        : `[OTA] Menghubungi server dan menjalankan git pull origin ${currentBranch}...\n`;
    }

    try {
      const res = await fetch('/api/admin/update/apply', {
        method: 'POST',
        headers: {
          ...getAuthHeader(),
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ targetBranch })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Gagal menerapkan pembaruan.');
      }

      if (updaterLogContent) {
        if (data.checkoutLog) updaterLogContent.textContent += `[OTA] Checkout:\n${data.checkoutLog}\n`;
        updaterLogContent.textContent += `[OTA] Git Pull:\n${data.pullLog || '(sukses)'}\n\n[OTA] Dependencies:\n${data.npmLog || '(up to date)'}\n\n`;
      }

      // Mulai hitung mundur reload browser
      let countdown = 6;
      showAlert(`Pembaruan sukses (${data.newHash})! Server memuat ulang. Halaman disegarkan dalam ${countdown} detik...`, 'success');

      const cdTimer = setInterval(() => {
        countdown--;
        if (countdown > 0) {
          showAlert(`Pembaruan sukses (${data.newHash})! Server memuat ulang. Halaman disegarkan dalam ${countdown} detik...`, 'success');
          if (updaterLogContent) updaterLogContent.textContent += `[OTA] Menyambung ulang dalam ${countdown} detik...\n`;
        } else {
          clearInterval(cdTimer);
          window.location.reload();
        }
      }, 1000);

    } catch (err) {
      showAlert('Pembaruan gagal: ' + err.message, 'error');
      if (updaterLogContent) updaterLogContent.textContent += `\n[ERROR] ${err.message}\n`;
      if (btnApplyUpdate) {
        btnApplyUpdate.disabled = false;
        btnApplyUpdate.innerHTML = isSwitch
          ? `<span>Beralih ke "${escapeHtml(targetBranch)}" & Muat Ulang</span>`
          : '<span>Terapkan Pembaruan Sekarang</span>';
      }
    }
  }

  function renderGdriveStatus(st) {
    const elConn = document.getElementById('gdriveConnStatus');
    const elLast = document.getElementById('gdriveLastBackupInfo');
    const btnConnect = document.getElementById('btnGdriveConnect');
    const btnDisconnect = document.getElementById('btnGdriveDisconnect');
    const btnBackupNow = document.getElementById('btnGdriveBackupNow');
    const inpFolder = document.getElementById('inputGdriveFolder');
    const chkEnabled = document.getElementById('chkGdriveEnabled');

    if (!st) return;
    if (elConn) {
      if (!st.oauthConfigured) {
        elConn.innerHTML = 'Status: <b>Belum dikonfigurasi</b> (Tambahkan <code>GOOGLE_CLIENT_ID</code> &amp; <code>GOOGLE_CLIENT_SECRET</code> di <code>.env</code>, Redirect URI: <code>' + escapeHtml(st.redirectUri || '') + '</code>)';
      } else if (st.connected) {
        elConn.innerHTML = 'Status: <b style="color:#10b981;">Terhubung (' + escapeHtml(st.connectedEmail || 'Google Drive') + ')</b>';
      } else {
        elConn.textContent = 'Status: Belum terhubung ke Google Drive. Klik tombol Hubungkan lalu tempel link folder.';
      }
    }
    if (btnConnect) btnConnect.classList.toggle('hidden', Boolean(st.connected));
    if (btnDisconnect) btnDisconnect.classList.toggle('hidden', !st.connected);
    if (btnBackupNow) btnBackupNow.disabled = !st.connected || !st.folderId;
    if (inpFolder && !inpFolder.matches(':focus')) {
      inpFolder.value = st.folderInput || st.folderId || '';
    }
    if (chkEnabled) chkEnabled.checked = Boolean(st.enabled);
    if (elLast) {
      let infoTxt = '';
      if (st.lastSuccessAt) {
        infoTxt = '✅ Sukses terakhir: ' + escapeHtml(st.lastSuccessFile || '') + ' (' + formatRelativeTime(st.lastSuccessAt) + ')';
      } else {
        infoTxt = 'Belum ada riwayat backup ke Google Drive.';
      }
      if (st.lastError) {
        infoTxt += ' | ⚠️ Error terakhir: ' + escapeHtml(st.lastError);
      }
      elLast.textContent = infoTxt;
    }
  }

  async function loadGdriveStatus() {
    try {
      const res = await fetch('/api/admin/gdrive/status', { headers: getAuthHeader() });
      const data = await res.json();
      if (res.ok && data.success) renderGdriveStatus(data.status);
    } catch (e) {}
  }

  async function handleGdriveConnect() {
    try {
      const res = await fetch('/api/admin/gdrive/auth-url', { headers: getAuthHeader() });
      const data = await res.json();
      if (!res.ok || !data.success || !data.url) {
        showAlert(data.error || 'Gagal membuat URL login Google.', 'error');
        return;
      }
      window.open(data.url, 'arduiblok_gdrive_oauth', 'width=540,height=660');
    } catch (e) {
      showAlert('Gagal menghubungi server: ' + e.message, 'error');
    }
  }

  async function handleGdriveDisconnect() {
    if (!confirm('Putuskan koneksi Google Drive untuk auto-backup?')) return;
    try {
      const res = await fetch('/api/admin/gdrive/disconnect', {
        method: 'POST',
        headers: getAuthHeader()
      });
      const data = await res.json();
      if (res.ok && data.success) {
        renderGdriveStatus(data.status);
        showAlert('Koneksi Google Drive diputuskan.', 'success');
      }
    } catch (e) {}
  }

  async function handleGdriveSaveFolder() {
    const inp = document.getElementById('inputGdriveFolder');
    const chk = document.getElementById('chkGdriveEnabled');
    try {
      const res = await fetch('/api/admin/gdrive/folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
        body: JSON.stringify({
          folderInput: inp ? inp.value : '',
          enabled: chk ? chk.checked : true
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        renderGdriveStatus(data.status);
        showAlert('Pengaturan folder & jadwal Google Drive disimpan.', 'success');
      } else {
        showAlert(data.error || 'Gagal menyimpan folder.', 'error');
      }
    } catch (e) {
      showAlert('Gagal menyimpan folder: ' + e.message, 'error');
    }
  }

  async function handleGdriveBackupNow() {
    const btn = document.getElementById('btnGdriveBackupNow');
    if (btn) btn.disabled = true;
    try {
      const res = await fetch('/api/admin/gdrive/backup-now', {
        method: 'POST',
        headers: getAuthHeader()
      });
      const data = await res.json();
      if (data.status) renderGdriveStatus(data.status);
      if (res.ok && data.success) {
        showAlert('Backup berhasil diunggah ke Google Drive: ' + data.result.fileName, 'success');
      } else {
        showAlert(data.error || 'Gagal mengunggah ke Google Drive.', 'error');
      }
    } catch (e) {
      showAlert('Gagal mengunggah ke Google Drive: ' + e.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Inisialisasi
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  root.ArduiBlokAdmin = {
    openAdminModal,
    closeAdminModal
  };

})(typeof window !== 'undefined' ? window : this);
