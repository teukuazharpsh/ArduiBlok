# 🤖 ArduiBlok — Microcontroller Visual, Text & Line Follower Simulator Studio

<p align="center">
  <img src="public/logo.jpeg" alt="ArduiBlok Robotika Nesklar Logo" width="110" height="110" style="border-radius: 24px; object-fit: contain; background: #fff; padding: 6px; box-shadow: 0 8px 24px rgba(0,0,0,0.12);">
  <br>
  <b>Studio Pemrograman Visual Blok, Editor Teks C++, &amp; Simulator Robot Line Follower Berbasis Web untuk Mikrokontroler Arduino &amp; ESP8266 dengan Cloud Projects, Cloud Compiler, dan Web Serial Flasher 1-Klik.</b>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Platform-Web%20Browser%20%7C%20Android%20OTG-00878a?style=flat-square" alt="Platform">
  <img src="https://img.shields.io/badge/Boards-Arduino%20AVR%20%7C%20ESP8266%20NodeMCU-ff6f00?style=flat-square" alt="Boards">
  <img src="https://img.shields.io/badge/Simulator-AVR8js%20%2B%20Physics%20Engine-8b5cf6?style=flat-square" alt="Simulator">
  <img src="https://img.shields.io/badge/Flasher-Web%20Serial%20(STK500%20%26%20ESP%20ROM)-0ea5e9?style=flat-square" alt="Flasher">
  <img src="https://img.shields.io/badge/Compiler-arduino--cli%20(v1.x)-00979C?style=flat-square&logo=arduino&logoColor=white" alt="arduino-cli">
  <img src="https://img.shields.io/badge/UI-Google%20Blockly%20%2B%20Ace%20IDE-4285F4?style=flat-square&logo=google&logoColor=white" alt="Blockly">
  <img src="https://img.shields.io/badge/Node.js-18%2B%20%7C%2020%2B-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js">
  <img src="https://img.shields.io/badge/License-MIT-blue?style=flat-square" alt="License">
</p>

---

## 🌟 Fitur Unggulan ArduiBlok

### 1. 🤖 Simulator Line Follower 2D Real-Time (`avr8js` + Fisika Motor DC)
Uji logika program Blockly maupun C++ langsung di browser menggunakan emulator mikrokontroler ATmega328P (`avr8js`) sebelum di-upload ke robot fisik:
- **Dua Mode Robot:**
  - **Line Follower Murni:** Mengikuti lintasan hitam/putih dengan array sensor analog/digital yang dapat dikonfigurasi (`S0..Sn`).
  - **Line Follower Pick & Place:** Dilengkapi sensor objek IR depan (default `A5`), animasi rahang capit servo (default Pin `9`), serta dukungan **multi-Box** (`➕ Box`) dan **multi-Drop Zone** (`➕ Drop Zone`).
- **Mesin Fisika Diferensial & Motor DC (`physics.js`):** Preset motor **TT Gearbox (1:48)**, **N20 Micro (1:50)**, dan **N20 High-Speed (1:30)**, simulasi tegangan baterai, drop tegangan driver (**L298N / TB6612 / DRV8833 / AFMotor Shield 74HC595**), gesekan, dan selip ban.
- **Lintasan Bawaan, Upload Gambar/DXF & Kalibrasi Skala 2-Titik:** Unggah gambar lintasan (`.PNG`/`.JPG`/`.SVG`) atau CAD (`.DXF`), ukur jarak 2 titik (`A–B` dalam `meter`/`cm`/`mm`) untuk menyesuaikan skala ukuran track sementara ukuran fisik robot tetap konstan.
- **Desainer Robot Kustom (`.PNG`):** Unggah gambar robot tampak atas (`.PNG`), atur posisi **Roda Kiri/Kanan**, **Sensor** (larik simetris atau bebas per titik), **LED D13**, dan **Capit & IR**, dilengkapi Zoom In/Out, pemilih warna background kanvas, serta panduan arah Panjang & Lebar.
- **Kontrol Lomba & Tampilan Canggih:**
  - **Mode Fullscreen Simulasi** & **Mode Fullscreen Tata Letak** dengan *floating menu* yang dapat digeser-geser.
  - **Floating Serial Monitor Simulasi (`📟 Serial`):** Membaca output `Serial.print()` / `Serial.println()` langsung dari program simulasi secara *real-time* (tanpa port COM) dan mendukung pengiriman input ke `Serial.read()`.
  - **Kamera Ikuti Robot (`🎯 Ikuti Robot / CNC Jog`):** Kamera *zoom-in* dan mengunci robot di tengah layar selama berjalan.
  - **Buka di Tab Baru Live (`sim-view.html`):** Sinkronisasi *real-time* ke tab/monitor kedua via `BroadcastChannel`.
  - **Multi-Checkpoint (`CP 1`, `CP 2`, ...) & Retry CP:** Otomatis mencatat Checkpoint terakhir yang dilewati robot, mengembalikan robot ke Checkpoint tanpa mereset waktu lomba, serta kontrol keyboard (**Panah Atas/Bawah/Kiri/Kanan** untuk geser, **PageUp/PageDown** untuk rotasi).
  - **Undo / Redo (`Ctrl+Z` / `Ctrl+Y`)** & **Auto-Save** posisi track, skala, Start/Finish, Checkpoint, Box, dan Drop Zone di `localStorage` & `IndexedDB`.

### 2. ⚡ Upload Firmware Langsung 1-Klik di Browser (Web Serial Flasher)
Tidak perlu menginstal Arduino IDE, avrdude, maupun Python PyFlasher di komputer pengguna:
- **Arduino AVR (Uno, Nano, Mega, Pro Mini, Leonardo)**: Diprogram langsung melalui protokol **STK500 v1** menggunakan Web Serial API.
- **ESP8266 (NodeMCU / WeMos D1 Mini)**: Diprogram langsung melalui **ESP ROM Bootloader Protocol** (`esptool-js`) pada baud rate 115200 bps dengan auto-reset hardware via sinyal RTS/DTR.
- **Bilah Progres Real-Time & Tombol Cepat Serial Monitor**: Menampilkan persentase (0% ➔ 100%) dan akses langsung ke Serial Monitor setelah upload berhasil.

### 3. ☁️ Cloud Projects (Mode Block & Mode Teks C++)
- Simpan, perbarui, **`➕ Simpan Baru`**, **`📄 File Baru`**, muat ulang, dan hapus proyek langsung ke akun Anda di server.
- Mendukung penuh proyek **Mode Block (Blockly XML)** maupun **Mode Teks (`Ace C++`)** lengkap dengan lencana penanda mode.

### 4. 🔐 Autentikasi OTP, Panel Superadmin & Auto-Backup Google Drive
- **Sistem Akun & Verifikasi OTP:** Registrasi, login JWT, dan reset kata sandi berbasis kode OTP email (`nodemailer`).
- **Panel Superadmin (`server/admin.js` & `public/admin.js`):**
  - Statistik pengguna online/terverifikasi dan ukuran database.
  - **Pembaca Program Cloud Seluruh User:** Superadmin dapat mencari, membaca kode (`👁️ Baca`), menyalin (`📋 Salin`), mengunduh `.ino`, atau langsung memuat program user ke Studio (`🚀 Muat`).
  - **Cadangan & Pemulihan Data (JSON Backup / Restore):** Unduh dan pulihkan database `.json` dari Panel Admin.
  - **Auto-Backup Google Drive (`server/gdrive_backup.js`):** Autentikasi OAuth2 sekali klik di Panel Admin, cukup tempel link folder Google Drive, dan server otomatis mencadangkan database `.json` setiap hari jam **01:00 AM** (dengan *retry* otomatis setiap jam jika gagal hingga berhasil).
  - **OTA Git Updater:** Cek dan terapkan pembaruan kode langsung dari branch GitHub via Panel Admin.

### 5. 📶 Dukungan Penuh Board ESP8266 & Arduino AVR
- **ESP8266:** NodeMCU 1.0 (ESP-12E), LOLIN/Wemos D1 Mini, ESP8266 Generic, lengkap dengan blok WiFi Connect (STA), Hotspot (AP), IP/RSSI, HTTP Client GET/POST, dan *Dynamic Toolbox Filtering*.
- **Arduino AVR:** Uno, Nano (Old/New Bootloader & ATmega168), Mega 2560, Pro Mini, Leonardo.

### 6. 📊 Serial Monitor, Plotter, Library Manager & Mode Ganda
- **Serial Monitor & Serial Plotter Multi-Channel** untuk hardware asli via Web Serial API.
- **Library Manager:** Cari katalog resmi Arduino atau unggah library kustom `.ZIP`.
- **Mode Visual Blockly + Pencarian Blok Cepat** dan **Mode C++ Ace IDE** dengan *live code preview*, format `.tazp`, ekspor `.ino`/`.hex`/`.bin`, serta dukungan **USB OTG Android** dan tema **Terang / Gelap**.

### 7. 🧠 Asisten Coding AI Terintegrasi (Chat, Agent, Memori, `SKILL.md` & Analisis Simulasi)
- **Mode Chat & Mode Agent (`server/ai.js`, `server/ai_agent.js`):** Mendukung endpoint OpenAI-compatible, Gemini, Anthropic, dan Ollama lengkap dengan *streaming* jawaban, panel *reasoning*, serta alat Agent (`read_editor`, `get_compile_log`, `compile`, `propose_patch`).
- **Edit Otomatis & Inline Diff (`public/ai_chat.js`, `public/code_editor.js`):** Tombol salin penuh pada kotak kode, opsi **Edit Otomatis** langsung ke Mode Teks C++, serta sorotan *diff* hijau/merah bergaya Git lengkap dengan tombol **Terima** / **Tolak**.
- **Rendering Markdown Kaya:** Mendukung tabel Markdown, pemformatan **bold** di dalam/sekitar kode *inline*, dan blok kode yang rapi.
- **Memori AI Per-User (`server/ai_memory.js`):** Mengingat preferensi board, proyek, dan riwayat aktivitas pengguna lintas sesi secara ringan (hemat memori STB), dilengkapi drawer **Memori AI (`🧠`)** untuk melihat, mengedit, atau menghapus catatan.
- **Manajemen `SKILL.md` di Panel Admin (`server/ai_skills.js`):** Superadmin dapat membuat, mengedit, mengunggah `.md`, dan mengatur skill AI (`auto` berdasarkan kata kunci atau `always`) langsung dari Panel Admin.
- **Analisis Simulasi Robot & Peta Track ASCII (`public/simulator/sim_ui.js`):** Otomatis menyertakan telemetri simulator, jejak pergerakan robot (`pose`, sensor, PWM, `offTrack`), dan peta track ASCII (overview + zoom sekitar robot) agar model AI berbasis teks tetap dapat menganalisis pergerakan robot dan bentuk lintasan.

---

## 💻 Menjalankan Secara Lokal (Local Development)

### Prasyarat:
1. [Node.js](https://nodejs.org/) versi 18 atau lebih baru.
2. [arduino-cli](https://arduino.github.io/arduino-cli/latest/installation/) terpasang dan ada di PATH sistem.
3. Install platform core & library yang dibutuhkan:
   ```bash
   # Install Core Arduino AVR
   arduino-cli core install arduino:avr

   # Install Core ESP8266
   arduino-cli config add board_manager.additional_urls https://arduino.esp8266.com/stable/package_esp8266com_index.json
   arduino-cli core update-index
   arduino-cli core install esp8266:esp8266

   # Install Library Standar
   arduino-cli lib install Servo
   ```

### Langkah Instalasi:
```bash
# 1. Clone repository
git clone https://github.com/teukuazharpsh/ArduiBlok.git
cd ArduiBlok

# 2. Install dependencies Node.js
npm install

# 3. Konfigurasi .env (opsional untuk OTP Email, Admin, & Google Drive Auto-Backup)
# JWT_SECRET=kunci_rahasia_anda
# ADMIN_EMAIL_HASH=sha256_email_admin
# SMTP_HOST=... SMTP_PORT=... SMTP_USER=... SMTP_PASS=...
# GOOGLE_CLIENT_ID=...
# GOOGLE_CLIENT_SECRET=...
# BACKUP_TZ=Asia/Jakarta

# 4. Jalankan server lokal
npm start
# atau
node server/app.js
```
Buka browser dan akses: `http://localhost:3000`

---

## 🐳 Deployment Menggunakan Docker

Repositori ini dilengkapi dengan `Dockerfile` berbasis Ubuntu Jammy yang menginstal `arduino-cli`, platform `arduino:avr`, platform `esp8266:esp8266`, Python3 toolchain, serta pustaka bawaan:

```bash
# Build Docker Image
docker build -t arduiblok .

# Jalankan Container
docker run -d -p 3000:3000 --name arduiblok-app arduiblok
```

---

## 📁 Struktur Direktori

```text
ArduiBlok/
├── Dockerfile                  # Konfigurasi container Linux + arduino-cli (AVR & ESP8266)
├── .dockerignore               # Filter berkas untuk build Docker
├── .gitignore                  # Filter berkas Git
├── package.json                # Dependensi Express.js, avr8js, & skrip server
├── README.md                   # Dokumentasi resmi proyek ArduiBlok
├── libraries/                  # Library Arduino lokal (mis. MotorDriver)
├── server/
│   ├── app.js                  # Server utama Express + /compile + scheduler backup
│   ├── auth.js                 # Autentikasi JWT, registrasi, & OTP
│   ├── admin.js                # API Superadmin, OTA Git Updater, & Cloud Inspector
│   ├── projects.js             # API Cloud Projects per akun pengguna
│   ├── db.js                   # Penyimpanan JSON lokal (users, otps, projects)
│   ├── mailer.js               # Pengirim email OTP via Nodemailer
│   ├── gdrive_backup.js        # OAuth2 Google Drive & auto-backup harian 01:00 AM
│   ├── ai.js                   # Endpoint chat/agent AI, konteks simulator, & memori
│   ├── ai_agent.js             # Protokol alat Agent coding ArduiBlok
│   ├── ai_provider.js          # Adapter provider AI (OpenAI, Gemini, Anthropic, Ollama)
│   ├── ai_history.js           # Penyimpanan riwayat sesi chat AI per user
│   ├── ai_memory.js            # Memori AI persisten per user lintas sesi
│   ├── ai_skills.js            # Manajemen SKILL.md & progressive disclosure
│   └── ai_log.js               # Logging & metrik penggunaan AI
├── public/                     # Frontend Web Studio
│   ├── index.html              # Layout utama studio, modal simulator, cloud, & admin
│   ├── sim-view.html           # Tampilan live kanvas track di tab baru
│   ├── style.css               # Styling UI modern, tema dark/light, responsif
│   ├── ai_chat.js              # Panel Asisten AI, diff/edit otomatis, & drawer Memori
│   ├── admin.js                # Kontroler Panel Superadmin, Cloud Inspector, & Skills AI
│   ├── auth.js                 # Kontroler UI login, register, & OTP
│   ├── code_editor.js          # Integrasi Ace C++ text code editor
│   ├── serial_flasher.js       # In-browser flasher: STK500 AVR & EspFlasher ESP8266
│   ├── esptool_bundle.js       # Bundel Web Serial ROM Bootloader ESP8266 (esptool-js)
│   ├── serial_monitor.js       # Antarmuka Serial Monitor UART Web Serial
│   ├── serial_plotter.js       # Visualisasi grafik data sensor real-time
│   ├── serial_polyfill.js      # Polyfill WebUSB Serial untuk perangkat mobile Android
│   ├── ch340_driver.js         # Driver & deteksi chip USB Serial CH340 / CP2102
│   ├── device_manager.js       # Smart Device Hub pemilihan port & koneksi mikrokontroler
│   ├── library_manager.js      # Antarmuka pencarian & upload file .ZIP library
│   ├── examples_data.js        # Basis data contoh proyek siap pakai & wiring pin
│   ├── toolbox_search.js       # Algoritma pencarian real-time blok di toolbox
│   ├── blocks/
│   │   ├── arduino_blocks.js   # Definisi blok visual Blockly (I/O, Motor, Sensor, Capit, WiFi)
│   │   └── arduino_generator.js# Generator kode C++ Arduino (.ino) dari susunan blok
│   └── simulator/
│       ├── avr8js_bundle.js    # Bundel emulator AVR8js untuk browser
│       ├── sim_engine.js       # Mesin eksekusi siklus AVR & USART serial bridge
│       ├── physics.js          # Fisika diferensial robot & motor DC
│       ├── track.js            # Manajemen lintasan, gambar/DXF, skala, & lap timer
│       ├── sensors.js          # Array sensor garis analog/digital & offset kustom
│       ├── pin_bridge.js       # Jembatan pin MCU, driver motor, servo, & sensor IR
│       ├── pick_place.js       # Mesin Pick & Place (multi-Box, multi-Drop Zone, capit)
│       ├── robot_designer.js   # Desainer Robot Kustom (.PNG), zoom, background, & capit
│       └── sim_ui.js           # Kontroler UI simulator, fullscreen, jog, CP, & serial HUD
└── temp/                       # Direktori kerja build terisolasi kompilasi sketch
```

---

## 🤝 Kontribusi & Dukungan

Proyek ini dikembangkan oleh **Teuku Azhar** bersama tim **Robotika Nesklar**. Jika Anda menemukan bug, memiliki saran fitur baru, atau ingin berkontribusi, silakan buat [Issue](https://github.com/teukuazharpsh/ArduiBlok/issues) atau ajukan [Pull Request](https://github.com/teukuazharpsh/ArduiBlok/pulls).

---

## 📄 Lisensi

Proyek ini dirilis di bawah lisensi **MIT License** — bebas digunakan, dipelajari, dan dikembangkan untuk kepentingan edukasi, riset, maupun implementasi robotika & IoT.
