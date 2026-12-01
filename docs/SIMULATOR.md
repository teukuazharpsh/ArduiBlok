# Simulator Robot Line Follower ArduiBlok

Dokumentasi teknis modul **Simulator Robot Line Follower** pada ArduiBlok untuk papan mikrokontroler **ATmega328P** (**Arduino Uno** dan **Arduino Nano ATmega328P**).

---

## 1. Arsitektur Sistem

Simulator berjalan **100% di sisi peramban** menggunakan emulator AVR **avr8js** (`avr8js@0.21.1` yang dibundel ke `public/simulator/avr8js_bundle.js`). Server Express (`server/app.js`) hanya bertugas mengkompilasi sketsa `.ino` menjadi Intel HEX melalui endpoint `POST /compile`.

```text
[Blockly / Ace Editor] ──(POST /compile)──▶ [arduino-cli] ──(.hex Base64)──┐
                                                                             ▼
┌────────────────────────────── Loop 1 ms (16.000 siklus) ───────────────────┴──────┐
│                                                                                   │
│  [SimEngine (avr8js)] ──(Pin GPIO & PWM)──▶ [PinBridge] ──(Duty & Dir)──▶ [RobotPhysics]
│         ▲                                                                        │
│         │ (ADC 0-1023 / Digital 0-1)                                             ▼ (Pose x,y,θ)
│  [SensorArray] ◀──────(Rata-rata Luminans)────── [TrackManager (Offscreen Canvas)]
│                                                                                   │
└───────────────────────────────┬───────────────────────────────────────────────────┘
                                ▼
               [SimUI Canvas + Telemetri + Serial Monitor/Plotter]
```

### Berkas Utama
- `public/simulator/avr8js_bundle.js` — Bundel IIFE `avr8js` (`window.AVR8JS`).
- `public/simulator/sim_engine.js` — Parser Intel HEX, CPU ATmega328P 16 MHz (`Port B/C/D`, `Timer 0/1/2`, `ADC`, `USART0`), loop potongan tetap `1 ms`, kontrol kecepatan (`0.25x`–`4x`), dan jembatan ke `ArduiBlokSerial` / `ArduiBlokPlotter`.
- `public/simulator/physics.js` — Model fisika terpisah (`dt = 1 ms`): kinematika diferensial, motor DC (back-EMF, tahanan, rasio & efisiensi gigi, inersia terpantul, gesekan kering & viskos, sag baterai opsional), dan batas gaya lateral ban (selip).
- `public/simulator/track.js` — Renderer lintasan luring skala milimeter, 5 lintasan bawaan, unggah gambar kustom, sampling luminans bercak, dan deteksi garis finish / penghitung lap.
- `public/simulator/sensors.js` — Larik sensor terkonfigurasi, derau Gaussian opsional, keluaran analog (`0–1023`) atau digital (`0/1` dengan ambang & histeresis), polaritas garis, dan deteksi keluar jalur.
- `public/simulator/pin_bridge.js` — Pelacak duty PWM berbasis waktu tepi CPU (`4 ms` rolling window), dekoder driver motor (`L298N`, `TB6612`, `DRV8833`, `PWM_DIR`, `AFMOTOR_SHIELD` `74HC595`), dan parser metadata `// @ARDUIBLOK_ROBOT`.
- `public/simulator/sim_ui.js` — Kontroler modal simulator, kanvas, telemetri, panel konfigurasi, dan penerjemah galat kompilasi Bahasa Indonesia.

---

## 2. Tipe Driver Motor yang Didukung

1. **L298N (`EN` + `IN1`/`IN2`)** — Default: Kiri (`EN=5, IN1=7, IN2=8`), Kanan (`EN=6, IN1=9, IN2=10`).
2. **TB6612 (`PWM` + `IN1`/`IN2` + `STBY`)** — Pin `STBY` default `D4` (isi `-1` jika `STBY` langsung ke VCC).
3. **DRV8833 (2 PWM per motor)** — Mengukur selisih duty PWM antara `IN1` dan `IN2`.
4. **PWM + DIR** — Satu pin PWM kecepatan dan satu pin digital arah (`HIGH` maju, `LOW` mundur).
5. **AFMotor / MotorDriver Shield (`74HC595`)** — Untuk kode yang memakai `#include <AFMotor.h>` atau `#include <MotorDriver.h>`:
   - Shift register `74HC595` otomatis di-decode pada pin `LATCH=D12`, `CLK=D4`, `ENABLE=D7`, `DATA=D8`.
   - Pilih kanal motor kiri/kanan pada panel **Driver & Pin** (`M1=D11`, `M2=D3`, `M3=D6`, `M4=D5`).

Pada **Mode Blok**, blok kategori **Line Follower** otomatis menyisipkan komentar penanda `// @ARDUIBLOK_ROBOT {...}` di awal kode `.ino` agar konfigurasi pin terisi otomatis saat simulasi dijalankan.

---

## 3. Cara Menambah Lintasan Baru

### Opsi A — Unggah Gambar atau File CAD (`.dxf`) Langsung di UI
Klik tombol **Unggah Track (Gambar/DXF)** pada toolbar simulator:
- **Gambar (`PNG`, `JPG`, `SVG`, `WebP`, `BMP`):** gunakan rasio ~`2200×1400`, garis hitam pekat di atas latar putih terang (atau sebaliknya untuk mode *Garis Terang*).
- **CAD `.DXF` (ASCII):** mendukung entitas `LINE`, `LWPOLYLINE`, `POLYLINE`, `ARC`, dan `CIRCLE`. Skala otomatis disesuaikan ke milimeter kanvas dan garis finish otomatis diletakkan pada segmen pertama.
- **Atur Posisi Awal Robot:** klik dan geser (*drag*) robot langsung di kanvas saat jeda, atau isi koordinat `X`, `Y`, `Sudut θ°` lalu klik **Set Posisi Start**.

### Opsi B — Menambah Preset Lintasan Bawaan di Kode
1. Buka `public/simulator/track.js`.
2. Tambahkan entri metadata baru di objek `TRACK_PRESETS` (isi `id`, `name`, `widthMm`, `heightMm`, `lineWidthMm`, `startPose`, dan `finishLine`).
3. Tambahkan titik-titik lintasan `[xMm, yMm]` di fungsi `getTrackWaypoints(trackId)` (gunakan `sampleSmoothLoop(...)` untuk kurva halus atau array poligon untuk sudut tajam).
4. Tambahkan `<option value="id_baru">Nama Lintasan</option>` pada `#simTrackSelect` di `public/index.html`.

---

## 4. Kalibrasi Parameter dengan Robot Asli

1. **Geometri Rangka & Sensor:**
   - Ukur **Diameter Roda (mm)**, **Lebar Roda `W` (mm)** (jarak pusat tapak ban kiri ke kanan), **Massa (kg)**, serta **Jarak Antar Sensor** dan **Offset Depan** dari sumbu poros roda ke larik sensor.
2. **Tegangan & Driver:**
   - Isi **Tegangan Baterai (V)** sesuai baterai penuh (mis. `7.4` V untuk LiPo 2S).
   - Isi **Drop Driver (V)**: `~1.4 V` untuk driver BJT (`L298N` / `L293D`), `~0.2 V` untuk driver MOSFET (`TB6612` / `DRV8833`).
3. **Kecepatan & Traksi:**
   - Pilih preset dasar (`Motor TT Gearbox` atau `Motor N20`).
   - Jika robot di simulator terlalu cepat dibanding robot asli, naikkan `viscousFriction` atau periksa `wheelDiameterMm` & `gearRatio`.
   - Jika robot asli sering tergelincir di lantai licin, turunkan **Koefisien Gesek Ban (`μ`)** (mis. dari `0.75` ke `0.45`).
4. **Ambang & Derau Sensor:**
   - Gunakan panel telemetri sensor atau **Serial Plotter** untuk melihat nilai `ADC` di atas garis vs lantai, lalu atur **Ambang Digital** di tengah keduanya dan aktifkan **Derau Gaussian** bila ingin menguji ketahanan filter/PID.

---

## 5. Daftar Keterbatasan

- **Papan yang didukung:** Hanya **Arduino Uno** dan **Arduino Nano (ATmega328P)** @ 16 MHz. Papan lain (`Nano ATmega168`, `Mega 2560`, `Pro Mini`, `Leonardo`, dan `ESP8266`) dinonaktifkan.
- **Periferal yang belum disimulasikan penuh:**
  - Komunikasi perangkat eksternal I2C/TWI (mis. LCD I2C, OLED SSD1306, MPU6050) dan SPI eksternal (mis. SD Card, RFID RC522).
  - Watchdog timer, EEPROM eksternal, dan sleep mode tingkat lanjut.
- **Lingkungan Fisik:**
  - Lintasan dimodelkan 2D datar (tanpa tanjakan/gundukan) dengan deteksi garis finish tetap pada posisi preset.
  - Sensor jarak ultrasonik (`HC-SR04`) atau halangan dinding belum dimodelkan pada modul Line Follower ini.
- **Performa Peramban:**
  - Kecepatan `2x`–`4x` bergantung pada kemampuan CPU perangkat pengguna. Simulator tidak pernah melewatkan siklus AVR; jika perangkat melambat, indikator **Faktor Kecepatan** akan menampilkan kecepatan aktual.
