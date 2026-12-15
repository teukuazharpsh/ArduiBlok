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
  let adminAiEnabled, adminAiProtocol, adminAiBaseUrl, adminAiApiKey, btnAdminAiClearKey, adminAiModel;
  let btnAdminAiLoadModels, adminAiSystemPrompt, adminAiScope, adminAiTemperature, adminAiMaxTokens, adminAiReasoningEffort, adminAiConfigStatus;
  let btnAdminAiSave, btnAdminAiTest, adminAiKeyHint, cachedAiConfig = null;
  let adminAiLogBox, btnAdminAiRefreshLog, adminAiDiagBox, btnAdminAiDiagnostics;
  let adminAiSkillsList, adminAiSkillEditor, adminAiSkillSlug, adminAiSkillMode;
  let adminAiSkillDesc, adminAiSkillKeywords, adminAiSkillBody, adminAiSkillStatus;
  let btnAdminAiSkillNew, btnAdminAiSkillUpload, adminAiSkillFile;
  let btnAdminAiSkillSave, btnAdminAiSkillCancel;
  let editingSkillSlug = null;
  let adminAiServerInfo = null;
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
    const btnAdminRestartNode = document.getElementById('btnAdminRestartNode');
    if (btnAdminRestartNode) {
      btnAdminRestartNode.addEventListener('click', handleRestartNodeServer);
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

    // Event: Konfigurasi AI Provider
    adminAiEnabled = document.getElementById('adminAiEnabled');
    adminAiProtocol = document.getElementById('adminAiProtocol');
    adminAiBaseUrl = document.getElementById('adminAiBaseUrl');
    adminAiApiKey = document.getElementById('adminAiApiKey');
    btnAdminAiClearKey = document.getElementById('btnAdminAiClearKey');
    adminAiModel = document.getElementById('adminAiModel');
    btnAdminAiLoadModels = document.getElementById('btnAdminAiLoadModels');
    adminAiSystemPrompt = document.getElementById('adminAiSystemPrompt');
    adminAiScope = document.getElementById('adminAiScope');
    adminAiTemperature = document.getElementById('adminAiTemperature');
    adminAiMaxTokens = document.getElementById('adminAiMaxTokens');
    adminAiReasoningEffort = document.getElementById('adminAiReasoningEffort');
    adminAiConfigStatus = document.getElementById('adminAiConfigStatus');
    btnAdminAiSave = document.getElementById('btnAdminAiSave');
    btnAdminAiTest = document.getElementById('btnAdminAiTest');
    adminAiKeyHint = document.getElementById('adminAiKeyHint');
    adminAiLogBox = document.getElementById('adminAiLogBox');
    btnAdminAiRefreshLog = document.getElementById('btnAdminAiRefreshLog');
    adminAiDiagBox = document.getElementById('adminAiDiagBox');
    btnAdminAiDiagnostics = document.getElementById('btnAdminAiDiagnostics');
    adminAiServerInfo = document.getElementById('adminAiServerInfo');
    adminAiSkillsList = document.getElementById('adminAiSkillsList');
    adminAiSkillEditor = document.getElementById('adminAiSkillEditor');
    adminAiSkillSlug = document.getElementById('adminAiSkillSlug');
    adminAiSkillMode = document.getElementById('adminAiSkillMode');
    adminAiSkillDesc = document.getElementById('adminAiSkillDesc');
    adminAiSkillKeywords = document.getElementById('adminAiSkillKeywords');
    adminAiSkillBody = document.getElementById('adminAiSkillBody');
    adminAiSkillStatus = document.getElementById('adminAiSkillStatus');
    btnAdminAiSkillNew = document.getElementById('btnAdminAiSkillNew');
    btnAdminAiSkillUpload = document.getElementById('btnAdminAiSkillUpload');
    adminAiSkillFile = document.getElementById('adminAiSkillFile');
    btnAdminAiSkillSave = document.getElementById('btnAdminAiSkillSave');
    btnAdminAiSkillCancel = document.getElementById('btnAdminAiSkillCancel');

    if (adminAiProtocol) {
      adminAiProtocol.addEventListener('change', () => {
        if (adminAiBaseUrl) adminAiBaseUrl.placeholder = AI_PROTOCOL_PRESETS[adminAiProtocol.value] || '';
      });
    }
    if (btnAdminAiLoadModels) btnAdminAiLoadModels.addEventListener('click', () => loadAiModels());
    if (btnAdminAiSave) btnAdminAiSave.addEventListener('click', saveAiConfig);
    const btnAdminAiPresetAgent = document.getElementById('btnAdminAiPresetAgent');
    if (btnAdminAiPresetAgent) {
      btnAdminAiPresetAgent.addEventListener('click', function () {
        if (adminAiScope) adminAiScope.value = 'coding';
        if (adminAiTemperature) adminAiTemperature.value = '0.2';
        if (adminAiMaxTokens) adminAiMaxTokens.value = '16384';
        if (adminAiReasoningEffort) adminAiReasoningEffort.value = 'low';
        setAiStatus('Setelan Standar Agent diisi (Temp 0.2, Max Tokens 16384, Reasoning Low). Klik Simpan Konfigurasi untuk menerapkan.');
      });
    }
    if (btnAdminAiTest) btnAdminAiTest.addEventListener('click', testAiConfig);
    if (btnAdminAiClearKey) btnAdminAiClearKey.addEventListener('click', clearAiApiKey);
    if (btnAdminAiRefreshLog) btnAdminAiRefreshLog.addEventListener('click', loadAiLogs);
    if (btnAdminAiDiagnostics) btnAdminAiDiagnostics.addEventListener('click', runAiDiagnostics);
    if (btnAdminAiSkillNew) btnAdminAiSkillNew.addEventListener('click', () => openSkillEditor(null));
    if (btnAdminAiSkillUpload && adminAiSkillFile) {
      btnAdminAiSkillUpload.addEventListener('click', () => adminAiSkillFile.click());
      adminAiSkillFile.addEventListener('change', handleSkillFileUpload);
    }
    if (btnAdminAiSkillSave) btnAdminAiSkillSave.addEventListener('click', saveAiSkill);
    if (btnAdminAiSkillCancel) btnAdminAiSkillCancel.addEventListener('click', closeSkillEditor);

    // Event: Pembaca Program Cloud Seluruh User
    const inpProjSearch = document.getElementById('adminProjectSearchInput');
    const btnClearProjFilter = document.getElementById('btnClearAdminProjectFilter');
    const btnCopyProjCode = document.getElementById('btnAdminCopyCode');
    const btnDlProjIno = document.getElementById('btnAdminDownloadIno');
    const btnLoadProjStudio = document.getElementById('btnAdminLoadToStudio');
    const btnCloseProjViewer = document.getElementById('btnCloseAdminCodeViewer');

    if (inpProjSearch) {
      inpProjSearch.addEventListener('input', () => renderAdminProjectsTable());
    }
    if (btnClearProjFilter) {
      btnClearProjFilter.addEventListener('click', () => {
        selectedProjectUserFilter = null;
        renderAdminProjectsTable();
      });
    }
    if (btnCloseProjViewer) {
      btnCloseProjViewer.addEventListener('click', () => {
        const box = document.getElementById('adminCodeViewerBox');
        if (box) box.classList.add('hidden');
      });
    }
    if (btnCopyProjCode) {
      btnCopyProjCode.addEventListener('click', async () => {
        if (!currentViewedProject) return;
        const code = currentViewedProject.cppCode || '';
        try {
          await navigator.clipboard.writeText(code);
          showAlert('Kode program "' + currentViewedProject.name + '" disalin ke clipboard!', 'success');
        } catch (e) {
          showAlert('Gagal menyalin otomatis. Silakan salin manual dari kotak preview.', 'error');
        }
      });
    }
    if (btnDlProjIno) {
      btnDlProjIno.addEventListener('click', () => {
        if (!currentViewedProject) return;
        downloadProjectAsIno(currentViewedProject);
      });
    }
    if (btnLoadProjStudio) {
      btnLoadProjStudio.addEventListener('click', () => {
        if (!currentViewedProject) return;
        loadProjectIntoStudio(currentViewedProject);
      });
    }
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
    await loadAiConfig();
    loadAiSkills().catch(() => {});
    loadAiServerInfo().catch(() => {});
    loadAiLogs().catch(() => {});
    if (cachedAiConfig && cachedAiConfig.baseUrl && cachedAiConfig.model) {
      loadAiModels(true);
    }
    await loadGdriveStatus();
    await loadAdminProjectsList();

    // Auto-refresh data setiap 20 detik selama modal admin terbuka
    if (adminRefreshInterval) clearInterval(adminRefreshInterval);
    adminRefreshInterval = setInterval(async () => {
      if (modalAdminServer && !modalAdminServer.classList.contains('hidden')) {
        await loadServerStats();
        await loadUsersList(true);
        loadAiLogs().catch(() => {});
        loadAiServerInfo().catch(() => {});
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

      const renameBtn = `<button class="btn-rename-user" data-id="${u.id}" data-name="${escapeHtml(u.username || '')}" style="background: rgba(13,148,136,0.2); color: #2dd4bf; border: 1px solid rgba(20,184,166,0.45); border-radius: 6px; padding: 4px 8px; font-size: 11px; font-weight: 600; cursor: pointer; margin-right: 4px;">Rename</button>`;
      const actionBtn = isSelf
        ? `${renameBtn}<span style="color: #64748b; font-size: 11px; font-weight: 600; font-style: italic;">(Akun Anda)</span>`
        : `${renameBtn}<button class="btn-del-user" data-id="${u.id}" data-name="${escapeHtml(u.username || u.email)}">Hapus</button>`;

      return `
        <tr>
          <td data-label="No" style="text-align: center; color: #64748b; font-weight: 600;">${i + 1}</td>
          <td data-label="Username"><span style="font-weight: 600; color: #ffffff;">${escapeHtml(u.username || '-')}</span></td>
          <td data-label="Email"><span style="font-family: 'JetBrains Mono', Consolas, monospace; font-size: 12px; color: #93c5fd;">${escapeHtml(u.email || '-')}</span></td>
          <td data-label="Keaktifan" style="text-align: center;">${onlineBadge}</td>
          <td data-label="Status OTP" style="text-align: center;">${statusBadge}</td>
          <td data-label="Aktivitas">${lastActiveFormatted}</td>
          <td data-label="Aksi" style="text-align: center;">${actionBtn}</td>
        </tr>
      `;
    }).join('');

    // Pasang listener rename & hapus pengguna
    const renameButtons = adminUsersTableBody.querySelectorAll('.btn-rename-user');
    renameButtons.forEach(btn => {
      btn.addEventListener('click', function() {
        const id = this.getAttribute('data-id');
        const name = this.getAttribute('data-name');
        handleRenameUser(id, name);
      });
    });

    const delButtons = adminUsersTableBody.querySelectorAll('.btn-del-user');
    delButtons.forEach(btn => {
      btn.addEventListener('click', function(e) {
        const id = this.getAttribute('data-id');
        const name = this.getAttribute('data-name');
        handleDeleteUser(id, name);
      });
    });
  }

  async function handleRenameUser(userId, currentName) {
    const nextName = prompt(
      `Ubah username untuk "${currentName}" (3–32 karakter):`,
      currentName || ''
    );
    if (nextName === null) return;
    const clean = nextName.trim();
    if (!clean || clean === currentName) return;

    try {
      const res = await fetch(`/api/admin/users/${userId}/username`, {
        method: 'PATCH',
        headers: {
          ...getAuthHeader(),
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ username: clean })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showAdminAlert(data.error || 'Gagal mengubah username.', 'error');
        return;
      }
      showAdminAlert(data.message || 'Username berhasil diubah.', 'success');
      loadUsersList(true);
    } catch (err) {
      showAdminAlert('Koneksi ke server gagal: ' + err.message, 'error');
    }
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

  let cachedAdminProjects = [];
  let selectedProjectUserFilter = null; // { id, username }
  let currentViewedProject = null;

  async function loadAdminProjectsList() {
    const tbody = document.getElementById('adminProjectsTableBody');
    if (!tbody) return;
    try {
      const res = await fetch('/api/admin/projects', { headers: getAuthHeader() });
      const data = await res.json();
      if (res.ok && data.success) {
        cachedAdminProjects = Array.isArray(data.projects) ? data.projects : [];
        renderAdminProjectsTable();
      }
    } catch (e) {}
  }

  function renderAdminProjectsTable() {
    const tbody = document.getElementById('adminProjectsTableBody');
    const badgeCount = document.getElementById('adminProjectsCountBadge');
    const badgeFilter = document.getElementById('adminProjectUserFilterBadge');
    const btnClear = document.getElementById('btnClearAdminProjectFilter');
    const inpSearch = document.getElementById('adminProjectSearchInput');
    if (!tbody) return;

    const q = (inpSearch ? inpSearch.value : '').trim().toLowerCase();
    let list = cachedAdminProjects;
    if (selectedProjectUserFilter && selectedProjectUserFilter.id) {
      list = list.filter(p => p.userId === selectedProjectUserFilter.id);
      if (badgeFilter) {
        badgeFilter.textContent = 'User: ' + selectedProjectUserFilter.username;
        badgeFilter.classList.remove('hidden');
      }
      if (btnClear) btnClear.classList.remove('hidden');
    } else {
      if (badgeFilter) badgeFilter.classList.add('hidden');
      if (btnClear) btnClear.classList.add('hidden');
    }

    if (q) {
      list = list.filter(p =>
        (p.name || '').toLowerCase().includes(q) ||
        (p.ownerUsername || '').toLowerCase().includes(q) ||
        (p.ownerEmail || '').toLowerCase().includes(q)
      );
    }

    if (badgeCount) badgeCount.textContent = String(list.length);

    if (list.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--text-secondary);padding:24px;">Tidak ada program cloud yang cocok.</td></tr>';
      return;
    }

    tbody.innerHTML = list.map((p, idx) => {
      const modeText = p.mode === 'text' ? '⌨️ Teks' : '🧩 Block';
      const boardText = (p.board || 'arduino_uno').replace(/_/g, ' ');
      const updatedText = formatRelativeTime(p.updatedAt);
      return `<tr>
        <td data-label="No">${idx + 1}</td>
        <td data-label="Pemilik">
          <div><strong>${escapeHtml(p.ownerUsername)}</strong></div>
          <div style="font-size:0.74rem;opacity:0.75;">${escapeHtml(p.ownerEmail)}</div>
        </td>
        <td data-label="Program"><strong>${escapeHtml(p.name)}</strong></td>
        <td data-label="Mode / Board"><span style="font-size:0.78rem;">${modeText}</span><br><span style="font-size:0.72rem;opacity:0.75;">${escapeHtml(boardText)}</span></td>
        <td data-label="Diperbarui" style="font-size:0.78rem;">${escapeHtml(updatedText)}</td>
        <td data-label="Aksi" style="text-align:center;">
          <div style="display:inline-flex;gap:4px;flex-wrap:wrap;justify-content:center;">
            <button type="button" class="btn btn-secondary btn-sm btn-admin-proj-view" data-id="${escapeHtml(p.id)}" title="Baca kode program">👁️ Baca</button>
            <button type="button" class="btn btn-secondary btn-sm btn-admin-proj-copy" data-id="${escapeHtml(p.id)}" title="Salin kode C++">📋 Salin</button>
            <button type="button" class="btn btn-compile btn-sm btn-admin-proj-load" data-id="${escapeHtml(p.id)}" title="Muat ke editor saya">🚀 Muat</button>
          </div>
        </td>
      </tr>`;
    }).join('');

    tbody.querySelectorAll('.btn-admin-proj-view').forEach(btn => {
      btn.addEventListener('click', () => handleAdminViewProject(btn.getAttribute('data-id')));
    });
    tbody.querySelectorAll('.btn-admin-proj-copy').forEach(btn => {
      btn.addEventListener('click', () => handleAdminCopyProject(btn.getAttribute('data-id')));
    });
    tbody.querySelectorAll('.btn-admin-proj-load').forEach(btn => {
      btn.addEventListener('click', () => handleAdminLoadProject(btn.getAttribute('data-id')));
    });
  }

  async function fetchAdminProjectDetail(projectId) {
    const res = await fetch('/api/admin/projects/' + encodeURIComponent(projectId), { headers: getAuthHeader() });
    const data = await res.json();
    if (!res.ok || !data.success || !data.project) {
      throw new Error((data && data.error) || 'Gagal mengambil detail program.');
    }
    return data.project;
  }

  async function handleAdminViewProject(projectId) {
    try {
      const proj = await fetchAdminProjectDetail(projectId);
      currentViewedProject = proj;
      const box = document.getElementById('adminCodeViewerBox');
      const title = document.getElementById('adminCodeViewerTitle');
      const meta = document.getElementById('adminCodeViewerMeta');
      const pre = document.getElementById('adminCodeViewerPre');
      if (title) title.textContent = proj.name || 'Program User';
      if (meta) meta.textContent = 'oleh ' + proj.ownerUsername + ' (' + (proj.mode === 'text' ? 'Mode Teks' : 'Mode Block') + ' • ' + (proj.board || 'arduino_uno') + ')';
      if (pre) pre.textContent = proj.cppCode || '// (Tidak ada kode C++ tersimpan; gunakan tombol Muat ke Studio untuk membuka Blockly XML)';
      if (box) {
        box.classList.remove('hidden');
        box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    } catch (e) {
      showAlert(e.message, 'error');
    }
  }

  async function handleAdminCopyProject(projectId) {
    try {
      const proj = await fetchAdminProjectDetail(projectId);
      const code = proj.cppCode || '';
      if (!code.trim()) {
        showAlert('Proyek ini belum memiliki cppCode; silakan klik Muat ke Studio.', 'error');
        return;
      }
      await navigator.clipboard.writeText(code);
      showAlert('Kode "' + proj.name + '" milik ' + proj.ownerUsername + ' berhasil disalin!', 'success');
    } catch (e) {
      showAlert('Gagal menyalin: ' + e.message, 'error');
    }
  }

  function downloadProjectAsIno(proj) {
    const code = proj.cppCode || '';
    const safeName = (proj.name || 'program_user').replace(/[^a-zA-Z0-9_-]/g, '_');
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = safeName + '.ino';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function handleAdminLoadProject(projectId) {
    try {
      const proj = await fetchAdminProjectDetail(projectId);
      loadProjectIntoStudio(proj);
    } catch (e) {
      showAlert(e.message, 'error');
    }
  }

  function loadProjectIntoStudio(proj) {
    if (!confirm('Muat program "' + proj.name + '" milik ' + proj.ownerUsername + ' ke studio Anda?\n\nWorkspace Anda saat ini akan digantikan sementara oleh program tersebut.')) return;
    const ws = typeof Blockly !== 'undefined' && Blockly.getMainWorkspace ? Blockly.getMainWorkspace() : null;
    let loadedText = false;
    if (proj.mode === 'text' || (proj.cppCode && (!proj.xml || proj.xml.indexOf('<block') === -1))) {
      if (typeof root.setAppMode === 'function') root.setAppMode('text');
      if (root.ArduiBlokEditor && typeof root.ArduiBlokEditor.setValue === 'function') {
        root.ArduiBlokEditor.setValue(proj.cppCode || '', -1);
        loadedText = true;
      }
    } else if (proj.xml && ws) {
      try {
        ws.clear();
        const dom = Blockly.utils.xml.textToDom(proj.xml);
        Blockly.Xml.domToWorkspace(dom, ws);
        if (typeof root.setAppMode === 'function') root.setAppMode('block');
      } catch (e) {
        if (proj.cppCode && root.ArduiBlokEditor) {
          if (typeof root.setAppMode === 'function') root.setAppMode('text');
          root.ArduiBlokEditor.setValue(proj.cppCode, -1);
          loadedText = true;
        }
      }
    }
    const selBoard = document.getElementById('selectBoardType');
    if (selBoard && proj.board) {
      selBoard.value = proj.board;
      selBoard.dispatchEvent(new Event('change'));
    }
    const projNameInp = document.getElementById('projectNameInput');
    if (projNameInp) projNameInp.value = proj.name + ' (' + proj.ownerUsername + ')';
    closeAdminModal();
    showAlert('Program "' + proj.name + '" (' + (loadedText ? 'Mode Teks' : 'Mode Block') + ') dimuat ke studio.', 'success');
  }

  async function handleRestartNodeServer() {
    if (!confirm('Restart service Node.js ArduiBlok di STB sekarang?\n\nKoneksi ke server akan terputus sebentar (~3–5 detik).')) {
      return;
    }
    const btn = document.getElementById('btnAdminRestartNode');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Merestart...';
    }
    try {
      const res = await fetch('/api/admin/restart', {
        method: 'POST',
        headers: getAuthHeader()
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error((data && data.error) || 'Gagal mengirim perintah restart.');
      }
      showAlert('⏳ Service Node STB sedang di-restart, menunggu server aktif kembali...', 'warning');

      let backOnline = false;
      for (let attempt = 0; attempt < 15; attempt++) {
        await new Promise(r => setTimeout(r, 1500));
        try {
          const ping = await fetch('/api/admin/stats', { headers: getAuthHeader(), cache: 'no-store' });
          if (ping.ok) {
            backOnline = true;
            break;
          }
        } catch (e) {}
      }
      if (backOnline) {
        showAlert('✅ Service Node STB berhasil di-restart dan sudah aktif kembali!', 'success');
        loadServerStats();
      } else {
        showAlert('⚠️ Perintah restart sudah dikirim. Silakan refresh halaman jika server belum merespons.', 'warning');
      }
    } catch (err) {
      showAlert('Gagal merestart Node STB: ' + err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '🔄 Restart Node STB';
      }
    }
  }

  // ── 8. Konfigurasi Provider AI (Asisten AI ArduiBlok) ────────
  const AI_PROTOCOL_PRESETS = {
    openai: 'https://api.openai.com/v1',
    anthropic: 'https://api.anthropic.com',
    gemini: 'https://generativelanguage.googleapis.com',
    ollama: 'http://localhost:11434'
  };

  function setAiStatus(msg) {
    if (adminAiConfigStatus) adminAiConfigStatus.textContent = msg || '';
  }

  function renderAiKeyHint(cfg) {
    if (!adminAiKeyHint) return;
    if (!cfg) {
      adminAiKeyHint.textContent = 'Belum dikonfigurasi.';
      return;
    }
    const parts = [];
    if (cfg.hasApiKey) parts.push('Kunci tersimpan: ' + (cfg.apiKeyMasked || '(tersimpan)'));
    if (cfg.updatedBy) parts.push('oleh ' + cfg.updatedBy);
    if (cfg.updatedAt) parts.push('pada ' + formatRelativeTime(cfg.updatedAt));
    adminAiKeyHint.textContent = parts.length ? parts.join(' · ') : 'Belum dikonfigurasi.';
  }

  // Indikator versi kode server AI (deteksi apakah server sudah di-restart)
  async function loadAiServerInfo() {
    if (!adminAiServerInfo) return;
    try {
      const res = await fetch('/api/ai/status', { headers: getAuthHeader() });
      if (!res.ok) throw new Error('Status ' + res.status);
      const data = await res.json();
      const f = data && data.features;
      if (f && f.contextBudget && f.contextRetry) {
        adminAiServerInfo.textContent = 'Server AI: v3 aktif (context budget + retry)';
        adminAiServerInfo.classList.remove('is-warn');
        adminAiServerInfo.classList.add('is-ok');
      } else {
        adminAiServerInfo.textContent = 'Server AI: versi lama — restart server diperlukan';
        adminAiServerInfo.classList.remove('is-ok');
        adminAiServerInfo.classList.add('is-warn');
      }
    } catch (err) {
      adminAiServerInfo.textContent = 'Server AI: tidak dapat diperiksa';
      adminAiServerInfo.classList.remove('is-ok');
      adminAiServerInfo.classList.add('is-warn');
    }
  }

  async function loadAiConfig() {
    try {
      const res = await fetch('/api/admin/ai/config', { headers: getAuthHeader() });
      const data = await res.json();
      if (!res.ok || !data.success || !data.config) {
        throw new Error((data && data.error) || 'Gagal memuat konfigurasi AI (Status ' + res.status + ')');
      }
      const cfg = data.config;
      cachedAiConfig = cfg;
      if (adminAiEnabled) adminAiEnabled.checked = !!cfg.enabled;
      if (adminAiProtocol) adminAiProtocol.value = cfg.protocol || 'openai';
      if (adminAiBaseUrl) {
        adminAiBaseUrl.value = cfg.baseUrl || '';
        adminAiBaseUrl.placeholder = AI_PROTOCOL_PRESETS[(adminAiProtocol && adminAiProtocol.value) || cfg.protocol] || '';
      }
      if (adminAiModel) {
        const current = cfg.model || '';
        adminAiModel.innerHTML = '<option value="">Pilih model...</option>' +
          (current ? '<option value="' + escapeHtml(current) + '">' + escapeHtml(current) + '</option>' : '');
        adminAiModel.value = current;
      }
      if (adminAiSystemPrompt) adminAiSystemPrompt.value = cfg.systemPrompt || '';
      if (adminAiScope) adminAiScope.value = cfg.scope === 'general' ? 'general' : 'coding';
      if (adminAiTemperature) adminAiTemperature.value = cfg.temperature !== undefined ? cfg.temperature : 0.7;
      if (adminAiMaxTokens) adminAiMaxTokens.value = cfg.maxTokens !== undefined ? cfg.maxTokens : 8192;
      adminAiReasoningEffort.value = cfg.reasoningEffort || '';
      if (adminAiApiKey) {
        adminAiApiKey.value = '';
        adminAiApiKey.placeholder = cfg.hasApiKey
          ? 'Tersimpan: ' + (cfg.apiKeyMasked || 'kunci tersimpan')
          : 'Belum ada kunci';
      }
      renderAiKeyHint(cfg);
      setAiStatus('');
    } catch (err) {
      setAiStatus(err.message);
    }
  }

  // Format satu entri log AI menjadi satu baris teks (dipakai log box & diagnostik).
  function formatAiLogLine(entry) {
    let time = '';
    try {
      time = entry.t
        ? new Date(entry.t).toLocaleTimeString('id-ID', { hour12: false })
        : '';
    } catch (e) {
      time = '';
    }
    const level = String(entry.level || 'info').toUpperCase();
    const source = entry.source || '-';
    const message = entry.message || '';
    let line = '[' + time + '] ' + level + ' ' + source + ': ' + message;
    if (entry.status !== undefined && entry.status !== null) line += ' (HTTP ' + entry.status + ')';
    if (entry.code) line += ' [' + entry.code + ']';
    return line;
  }

  async function loadAiLogs() {
    if (!adminAiLogBox) return;
    try {
      const res = await fetch('/api/admin/ai/logs', { headers: getAuthHeader() });
      if (!res.ok) {
        throw new Error('Gagal memuat log (Status ' + res.status + ')');
      }
      const data = await res.json();
      if (!data.success) {
        throw new Error((data && data.error) || 'Gagal memuat log');
      }
      const logs = Array.isArray(data.logs) ? data.logs.slice(-10) : [];
      if (!logs.length) {
        adminAiLogBox.textContent = 'Belum ada log.';
        return;
      }
      adminAiLogBox.textContent = logs.map(formatAiLogLine).join('\n');
    } catch (err) {
      adminAiLogBox.textContent = 'Gagal memuat log: ' + err.message;
    }
  }

  // Diagnostik AI: server, runtime, konfigurasi publik (tanpa API key), DNS, dan 5 log terbaru.
  async function runAiDiagnostics() {
    if (!adminAiDiagBox) return;
    const originalLabel = btnAdminAiDiagnostics ? btnAdminAiDiagnostics.textContent : 'Diagnostik';
    if (btnAdminAiDiagnostics) {
      btnAdminAiDiagnostics.disabled = true;
      btnAdminAiDiagnostics.textContent = 'Memeriksa...';
    }
    adminAiDiagBox.hidden = false;
    adminAiDiagBox.textContent = 'Memeriksa diagnostik AI...';
    try {
      const res = await fetch('/api/admin/ai/diagnostics', { headers: getAuthHeader() });
      const data = await res.json();
      if (!res.ok || !data.success || !data.diagnostics) {
        throw new Error((data && data.error) || 'Diagnostik gagal (Status ' + res.status + ')');
      }

      const diag = data.diagnostics;
      const server = diag.server || {};
      const runtime = diag.runtime || {};
      const features = runtime.features || {};
      const config = diag.config || {};
      const dnsInfo = diag.dns || {};
      const logs = Array.isArray(diag.logs) ? diag.logs.slice(-5) : [];

      const yaTidak = (value) => (value ? 'ya' : 'tidak');
      const addresses = Array.isArray(dnsInfo.addresses) ? dnsInfo.addresses : [];
      const dnsLine = dnsInfo.ok
        ? 'OK (' + addresses.join(', ') + ')'
        : 'GAGAL (' + (dnsInfo.error || 'DNS_ERROR') + ')';

      const lines = [
        'Server: Node ' + (server.node || '-') + ' (' + (server.platform || '-') + '/' + (server.arch || '-') +
          ') · RAM bebas ' + (server.freeMemMB != null ? server.freeMemMB : '-') + 'MB dari ' +
          (server.totalMemMB != null ? server.totalMemMB : '-') + 'MB · uptime ' +
          (server.uptimeSec != null ? server.uptimeSec : '-') + 's',
        'Runtime: fetch=' + yaTidak(runtime.fetch) + ' · contextBudget=' + yaTidak(features.contextBudget) +
          ' · contextRetry=' + yaTidak(features.contextRetry),
        'Provider: protocol=' + (config.protocol || '-') + ' · model=' + (config.model || '-') +
          ' · key=' + (config.hasApiKey ? 'tersimpan' : 'belum ada'),
        'DNS ' + (dnsInfo.host || '-') + ': ' + dnsLine,
        ''
      ];
      if (logs.length) {
        lines.push.apply(lines, logs.map(formatAiLogLine));
      } else {
        lines.push('Belum ada log.');
      }
      adminAiDiagBox.textContent = lines.join('\n');
    } catch (err) {
      adminAiDiagBox.textContent = 'Diagnostik gagal: ' + err.message;
    } finally {
      if (btnAdminAiDiagnostics) {
        btnAdminAiDiagnostics.disabled = false;
        btnAdminAiDiagnostics.textContent = originalLabel || 'Diagnostik';
      }
    }
  }

  async function loadAiModels(isSilent = false) {
    if (btnAdminAiLoadModels) btnAdminAiLoadModels.disabled = true;
    if (!isSilent) setAiStatus('Memuat daftar model...');
    try {
      const body = {
        protocol: adminAiProtocol ? adminAiProtocol.value : undefined,
        baseUrl: adminAiBaseUrl ? adminAiBaseUrl.value.trim() : undefined
      };
      const keyVal = adminAiApiKey ? adminAiApiKey.value.trim() : '';
      if (keyVal) body.apiKey = keyVal;

      const res = await fetch('/api/admin/ai/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
        body: JSON.stringify(body)
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error((data && data.error) || 'Gagal memuat daftar model (Status ' + res.status + ')');
      }
      const models = Array.isArray(data.models) ? data.models : [];
      if (adminAiModel) {
        const current = adminAiModel.value;
        adminAiModel.innerHTML = '<option value="">Pilih model...</option>' +
          models.map(m => '<option value="' + escapeHtml(m) + '">' + escapeHtml(m) + '</option>').join('');
        if (current && models.indexOf(current) !== -1) {
          adminAiModel.value = current;
        }
      }
      setAiStatus(models.length + ' model tersedia.');
    } catch (err) {
      if (!isSilent) setAiStatus(err.message);
    } finally {
      if (btnAdminAiLoadModels) btnAdminAiLoadModels.disabled = false;
      loadAiLogs().catch(() => {});
    }
  }

  async function saveAiConfig() {
    const enabled = adminAiEnabled ? adminAiEnabled.checked : false;
    const baseUrl = adminAiBaseUrl ? adminAiBaseUrl.value.trim() : '';
    if (enabled && !baseUrl) {
      setAiStatus('Base URL wajib diisi saat AI diaktifkan.');
      return;
    }
    const keyVal = adminAiApiKey ? adminAiApiKey.value.trim() : '';
    const body = {
      enabled,
      protocol: adminAiProtocol ? adminAiProtocol.value : 'openai',
      baseUrl,
      model: adminAiModel ? adminAiModel.value : '',
      systemPrompt: adminAiSystemPrompt ? adminAiSystemPrompt.value : '',
      scope: adminAiScope ? adminAiScope.value : 'coding',
      temperature: adminAiTemperature ? parseFloat(adminAiTemperature.value) || 0 : 0.7,
      maxTokens: (function () {
        if (!adminAiMaxTokens) return 8192;
        const parsed = parseInt(adminAiMaxTokens.value, 10);
        return Number.isFinite(parsed) && parsed >= 0 ? parsed : 8192;
      })(),
      reasoningEffort: adminAiReasoningEffort ? adminAiReasoningEffort.value : ''
    };
    if (keyVal) {
      body.apiKey = keyVal;
    } else {
      body.clearApiKey = false;
    }

    if (btnAdminAiSave) btnAdminAiSave.disabled = true;
    setAiStatus('Menyimpan konfigurasi...');
    try {
      const res = await fetch('/api/admin/ai/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
        body: JSON.stringify(body)
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error((data && data.error) || 'Gagal menyimpan konfigurasi (Status ' + res.status + ')');
      }
      cachedAiConfig = data.config || cachedAiConfig;
      renderAiKeyHint(cachedAiConfig);
      if (adminAiApiKey) {
        adminAiApiKey.value = '';
        adminAiApiKey.placeholder = cachedAiConfig && cachedAiConfig.hasApiKey
          ? 'Tersimpan: ' + (cachedAiConfig.apiKeyMasked || 'kunci tersimpan')
          : 'Belum ada kunci';
      }
      setAiStatus('Konfigurasi tersimpan.');
      showAlert('Konfigurasi AI berhasil disimpan.', 'success');
      if (adminAiModel && !adminAiModel.value) {
        loadAiModels(true);
      }
    } catch (err) {
      setAiStatus(err.message);
      showAlert(err.message, 'error');
    } finally {
      if (btnAdminAiSave) btnAdminAiSave.disabled = false;
      loadAiLogs().catch(() => {});
    }
  }

  async function testAiConfig() {
    const originalLabel = btnAdminAiTest ? btnAdminAiTest.textContent : '';
    if (btnAdminAiTest) {
      btnAdminAiTest.disabled = true;
      btnAdminAiTest.textContent = 'Menguji...';
    }
    setAiStatus('Menguji koneksi ke provider AI...');
    try {
      const body = {
        protocol: adminAiProtocol ? adminAiProtocol.value : undefined,
        baseUrl: adminAiBaseUrl ? adminAiBaseUrl.value.trim() : undefined,
        model: adminAiModel ? adminAiModel.value : undefined
      };
      const keyVal = adminAiApiKey ? adminAiApiKey.value.trim() : '';
      if (keyVal) body.apiKey = keyVal;

      const res = await fetch('/api/admin/ai/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
        body: JSON.stringify(body)
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error((data && data.error) || 'Uji koneksi gagal (Status ' + res.status + ')');
      }
      const reply = String(data.reply || '').replace(/\s+/g, ' ').trim();
      const preview = reply.length > 120 ? reply.slice(0, 120) + '…' : reply;
      setAiStatus('Berhasil (' + (data.latencyMs || 0) + ' ms, model ' + (data.model || '-') + '): ' + preview);
    } catch (err) {
      setAiStatus(err.message);
    } finally {
      if (btnAdminAiTest) {
        btnAdminAiTest.disabled = false;
        btnAdminAiTest.textContent = originalLabel;
      }
      loadAiLogs().catch(() => {});
    }
  }

  async function clearAiApiKey() {
    if (!window.confirm('Hapus API key AI yang tersimpan?')) return;
    try {
      const res = await fetch('/api/admin/ai/config/key', {
        method: 'DELETE',
        headers: getAuthHeader()
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error((data && data.error) || 'Gagal menghapus API key (Status ' + res.status + ')');
      }
      cachedAiConfig = data.config || cachedAiConfig;
      if (cachedAiConfig) cachedAiConfig.hasApiKey = false;
      renderAiKeyHint(cachedAiConfig);
      if (adminAiApiKey) {
        adminAiApiKey.value = '';
        adminAiApiKey.placeholder = 'Belum ada kunci';
      }
      setAiStatus('API key AI berhasil dihapus.');
    } catch (err) {
      setAiStatus(err.message);
    }
    loadAiLogs().catch(() => {});
  }

  // ── Manajemen Skills AI (SKILL.md) ──────────────────────────
  function setAiSkillStatus(msg) {
    if (adminAiSkillStatus) adminAiSkillStatus.textContent = msg || '';
  }

  function closeSkillEditor() {
    editingSkillSlug = null;
    if (adminAiSkillEditor) adminAiSkillEditor.hidden = true;
    setAiSkillStatus('');
  }

  function openSkillEditor(skill) {
    if (!adminAiSkillEditor) return;
    editingSkillSlug = skill ? skill.slug : null;
    if (adminAiSkillSlug) {
      adminAiSkillSlug.value = skill ? (skill.slug || '') : '';
      adminAiSkillSlug.disabled = Boolean(skill && skill.slug && !skill._isNew);
    }
    if (adminAiSkillMode) adminAiSkillMode.value = (skill && skill.mode === 'always') ? 'always' : 'auto';
    if (adminAiSkillDesc) adminAiSkillDesc.value = (skill && skill.description) || '';
    if (adminAiSkillKeywords) {
      adminAiSkillKeywords.value = skill && Array.isArray(skill.keywords) ? skill.keywords.join(', ') : '';
    }
    if (adminAiSkillBody) adminAiSkillBody.value = (skill && skill.body) || '';
    setAiSkillStatus('');
    adminAiSkillEditor.hidden = false;
  }

  function parseUploadedSkillMd(rawText, fileName) {
    const text = String(rawText || '').replace(/\r\n/g, '\n');
    const baseSlug = String(fileName || 'custom-skill')
      .replace(/\.[^.]+$/, '')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'custom-skill';
    let name = baseSlug;
    let description = '';
    let keywords = [];
    let mode = 'auto';
    let body = text.trim();

    const fm = text.match(/^---\s*\n([\s\S]*?)\n---\s*(?:\n([\s\S]*))?$/);
    if (fm) {
      fm[1].split('\n').forEach((line) => {
        const idx = line.indexOf(':');
        if (idx === -1) return;
        const k = line.slice(0, idx).trim().toLowerCase();
        const v = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
        if (k === 'name' && v) name = v;
        else if (k === 'description') description = v;
        else if (k === 'keywords') {
          keywords = v.replace(/^\[|\]$/g, '').split(',').map((s) => s.trim()).filter(Boolean);
        } else if (k === 'mode') mode = v.toLowerCase() === 'always' ? 'always' : 'auto';
      });
      body = (fm[2] || '').trim();
    }
    return { slug: name, name, description, keywords, mode, body, _isNew: true };
  }

  function handleSkillFileUpload(e) {
    const file = e.target && e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseUploadedSkillMd(reader.result, file.name);
      openSkillEditor(parsed);
      setAiSkillStatus('File ' + file.name + ' dimuat. Periksa lalu klik Simpan Skill.');
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  async function loadAiSkills() {
    if (!adminAiSkillsList) return;
    try {
      const res = await fetch('/api/admin/ai/skills', { headers: getAuthHeader() });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error((data && data.error) || 'Gagal memuat skill');
      renderAiSkillsList(data.skills || []);
    } catch (err) {
      adminAiSkillsList.innerHTML = '<div style="font-size:0.8rem;opacity:0.75;">Gagal memuat skill: ' + escapeHtml(err.message) + '</div>';
    }
  }

  function renderAiSkillsList(skills) {
    if (!adminAiSkillsList) return;
    if (!skills.length) {
      adminAiSkillsList.innerHTML = '<div style="font-size:0.8rem;opacity:0.75;padding:6px 0;">Belum ada skill terpasang. Klik "+ Buat Skill" atau "Upload .md".</div>';
      return;
    }
    adminAiSkillsList.innerHTML = skills.map((s) => {
      const modeBadge = s.mode === 'always' ? 'always' : 'auto';
      const stateLabel = s.enabled ? 'Aktif' : 'Mati';
      const kw = Array.isArray(s.keywords) && s.keywords.length ? 'Kata kunci: ' + s.keywords.join(', ') : '';
      return (
        '<div class="admin-ai-skill-card' + (s.enabled ? '' : ' is-disabled') + '" data-slug="' + escapeHtml(s.slug) + '">' +
          '<div class="admin-ai-skill-main">' +
            '<div class="admin-ai-skill-title">' +
              '<strong>' + escapeHtml(s.name || s.slug) + '</strong>' +
              '<span class="admin-ai-skill-badge">' + escapeHtml(modeBadge) + '</span>' +
              '<span class="admin-ai-skill-chars">' + escapeHtml(String(s.chars || 0)) + ' char</span>' +
            '</div>' +
            (s.description ? '<div class="admin-ai-skill-desc">' + escapeHtml(s.description) + '</div>' : '') +
            (kw ? '<div class="admin-ai-skill-kw">' + escapeHtml(kw) + '</div>' : '') +
          '</div>' +
          '<div class="admin-ai-skill-actions">' +
            '<button type="button" class="btn btn-secondary admin-action-btn" data-skill-action="toggle" data-enabled="' + (s.enabled ? '0' : '1') + '">' + stateLabel + '</button>' +
            '<button type="button" class="btn btn-secondary admin-action-btn" data-skill-action="edit">Edit</button>' +
            '<button type="button" class="btn btn-secondary admin-action-btn" data-skill-action="delete">Hapus</button>' +
          '</div>' +
        '</div>'
      );
    }).join('');

    adminAiSkillsList.querySelectorAll('[data-skill-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const card = btn.closest('.admin-ai-skill-card');
        const slug = card && card.getAttribute('data-slug');
        if (!slug) return;
        const action = btn.getAttribute('data-skill-action');
        if (action === 'toggle') {
          const next = btn.getAttribute('data-enabled') === '1';
          await fetch('/api/admin/ai/skills/' + encodeURIComponent(slug) + '/toggle', {
            method: 'POST',
            headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: next })
          });
          await loadAiSkills();
        } else if (action === 'edit') {
          const res = await fetch('/api/admin/ai/skills/' + encodeURIComponent(slug), { headers: getAuthHeader() });
          const data = await res.json();
          if (res.ok && data.success && data.skill) openSkillEditor(data.skill);
        } else if (action === 'delete') {
          if (!window.confirm('Hapus skill "' + slug + '"?')) return;
          await fetch('/api/admin/ai/skills/' + encodeURIComponent(slug), {
            method: 'DELETE',
            headers: getAuthHeader()
          });
          if (editingSkillSlug === slug) closeSkillEditor();
          await loadAiSkills();
        }
      });
    });
  }

  async function saveAiSkill() {
    const slug = (adminAiSkillSlug && adminAiSkillSlug.value || '').trim();
    const mode = (adminAiSkillMode && adminAiSkillMode.value) || 'auto';
    const description = (adminAiSkillDesc && adminAiSkillDesc.value || '').trim();
    const keywords = (adminAiSkillKeywords && adminAiSkillKeywords.value || '').trim();
    const body = (adminAiSkillBody && adminAiSkillBody.value || '').trim();

    if (!slug) {
      setAiSkillStatus('Nama/slug skill wajib diisi.');
      return;
    }
    if (!body) {
      setAiSkillStatus('Isi instruksi SKILL.md tidak boleh kosong.');
      return;
    }
    setAiSkillStatus('Menyimpan skill...');
    try {
      const res = await fetch('/api/admin/ai/skills', {
        method: 'POST',
        headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: editingSkillSlug || slug,
          name: slug,
          description,
          keywords,
          mode,
          enabled: true,
          body
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error((data && data.error) || 'Gagal menyimpan skill');
      }
      renderAiSkillsList(data.skills || []);
      closeSkillEditor();
    } catch (err) {
      setAiSkillStatus(err.message);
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
