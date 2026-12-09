import os
import re
import json
import uuid
import shutil
import base64
import tarfile
import platform
import threading
import subprocess
import urllib.request
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

# Muat file .env di folder yang sama jika ada (tanpa butuh python-dotenv)
_env_file = os.path.join(BASE_DIR, ".env")
if os.path.exists(_env_file):
    with open(_env_file, "r", encoding="utf-8") as _ef:
        for _line in _ef:
            _line = _line.strip()
            if not _line or _line.startswith("#") or "=" not in _line:
                continue
            _k, _v = _line.split("=", 1)
            os.environ.setdefault(_k.strip(), _v.strip().strip('"').strip("'"))

BIN_DIR = os.path.join(BASE_DIR, "bin")
ARDUINO_CLI = os.path.join(BIN_DIR, "arduino-cli")
DATA_DIR = os.path.join(BASE_DIR, "arduino-data")
DOWNLOADS_DIR = os.path.join(BASE_DIR, "arduino-downloads")
USER_DIR = os.path.join(BASE_DIR, "arduino-user")
LIBS_DIR = os.path.join(BASE_DIR, "libraries")
CACHE_ROOT = os.path.join(BASE_DIR, "build_cache")
TMP_ROOT = os.path.join(BASE_DIR, "tmp_sketches")

PORT = int(os.environ.get("PORT") or os.environ.get("SERVER_PORT") or "3001")
COMPILE_KEY = os.environ.get("REMOTE_COMPILE_KEY", "").strip()
COMPILE_JOBS = os.environ.get("COMPILE_JOBS", "2").strip() or "2"
ENABLE_ESP32 = os.environ.get("ENABLE_ESP32", "true").strip().lower() in ("true", "1", "yes")
installed_cores = {"avr": False, "esp8266": False, "esp32": False}

for d in (BIN_DIR, DATA_DIR, DOWNLOADS_DIR, USER_DIR, LIBS_DIR, CACHE_ROOT, TMP_ROOT):
    os.makedirs(d, exist_ok=True)

ARDUINO_ENV = os.environ.copy()
ARDUINO_ENV["ARDUINO_DIRECTORIES_DATA"] = DATA_DIR
ARDUINO_ENV["ARDUINO_DIRECTORIES_DOWNLOADS"] = DOWNLOADS_DIR
ARDUINO_ENV["ARDUINO_DIRECTORIES_USER"] = USER_DIR

compile_lock = threading.Lock()
setup_ready = False
setup_error = None


def get_cli_archive_url():
    arch = platform.machine().lower()
    if arch in ("x86_64", "amd64"):
        suffix = "Linux_64bit.tar.gz"
    elif arch in ("aarch64", "arm64"):
        suffix = "Linux_ARM64.tar.gz"
    elif arch.startswith("armv7"):
        suffix = "Linux_ARMv7.tar.gz"
    else:
        suffix = "Linux_64bit.tar.gz"
    return f"https://downloads.arduino.cc/arduino-cli/arduino-cli_latest_{suffix}"


def run_cli(args, timeout=300):
    return subprocess.run(
        [ARDUINO_CLI] + args,
        env=ARDUINO_ENV,
        capture_output=True,
        text=True,
        timeout=timeout,
    )


def bootstrap_arduino_cli():
    global setup_ready, setup_error
    try:
        if not os.path.exists(ARDUINO_CLI):
            url = get_cli_archive_url()
            tgz_path = os.path.join(BASE_DIR, "arduino-cli.tar.gz")
            print(f"[worker] Mengunduh arduino-cli dari {url}...")
            urllib.request.urlretrieve(url, tgz_path)
            with tarfile.open(tgz_path, "r:gz") as tf:
                tf.extractall(BIN_DIR)
            os.remove(tgz_path)
            os.chmod(ARDUINO_CLI, 0o755)

        print("[worker] Menyiapkan konfigurasi & core Arduino AVR + ESP8266 + ESP32...")
        run_cli(["config", "init", "--overwrite"], timeout=60)
        run_cli([
            "config", "add", "board_manager.additional_urls",
            "https://arduino.esp8266.com/stable/package_esp8266com_index.json",
            "https://espressif.github.io/arduino-esp32/package_esp32_index.json"
        ], timeout=60)
        run_cli(["core", "update-index"], timeout=180)

        cores_res = run_cli(["core", "list"], timeout=60)
        installed_text = cores_res.stdout or ""
        if "arduino:avr" not in installed_text:
            print("[worker] Menginstall core arduino:avr...")
            r = run_cli(["core", "install", "arduino:avr"], timeout=600)
            if r.returncode != 0:
                raise RuntimeError(r.stderr or r.stdout)
        installed_cores["avr"] = True

        if "esp8266:esp8266" not in installed_text:
            print("[worker] Menginstall core esp8266:esp8266 (tunggu 1-2 menit)...")
            r = run_cli(["core", "install", "esp8266:esp8266"], timeout=900)
            if r.returncode != 0:
                raise RuntimeError(r.stderr or r.stdout)
        installed_cores["esp8266"] = True

        if ENABLE_ESP32:
            if "esp32:esp32" not in installed_text:
                print("[worker] Menginstall core esp32:esp32 (tunggu beberapa menit)...")
                r = run_cli(["core", "install", "esp32:esp32"], timeout=1200)
                if r.returncode != 0:
                    print(f"[worker] Peringatan gagal install esp32:esp32: {r.stderr or r.stdout}")
                else:
                    installed_cores["esp32"] = True
            else:
                installed_cores["esp32"] = True

        setup_ready = True
        print(f"[worker] SIAP! Cores: {installed_cores}")
    except Exception as exc:
        setup_error = str(exc)
        print(f"[worker] ERROR bootstrap: {setup_error}")


class CompileHandler(BaseHTTPRequestHandler):
    def _send_json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            self._send_json(200, {
                "ok": setup_ready,
                "ready": setup_ready,
                "error": setup_error,
                "cores": installed_cores,
                "arch": platform.machine()
            })
        elif self.path == "/libraries/list":
            if COMPILE_KEY and (self.headers.get("x-compile-key") or "").strip() != COMPILE_KEY:
                return self._send_json(401, {"success": False, "error": "Unauthorized compile key"})
            libs = sorted([
                name for name in os.listdir(LIBS_DIR)
                if os.path.isdir(os.path.join(LIBS_DIR, name))
            ])
            self._send_json(200, {"success": True, "libraries": libs})
        else:
            self._send_json(404, {"success": False, "error": "Not found"})

    def do_POST(self):
        if self.path == "/libraries/sync":
            if COMPILE_KEY and (self.headers.get("x-compile-key") or "").strip() != COMPILE_KEY:
                return self._send_json(401, {"success": False, "error": "Unauthorized compile key"})
            length = int(self.headers.get("Content-Length") or 0)
            try:
                data = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
                lib_name = os.path.basename(str(data.get("name") or "").strip())
                tar_b64 = data.get("tarBase64", "")
                if not lib_name or not tar_b64:
                    return self._send_json(400, {"success": False, "error": "name dan tarBase64 wajib diisi"})
                target_dir = os.path.join(LIBS_DIR, lib_name)
                if os.path.exists(target_dir):
                    shutil.rmtree(target_dir, ignore_errors=True)
                os.makedirs(target_dir, exist_ok=True)
                tgz_path = os.path.join(TMP_ROOT, f"sync_{uuid.uuid4().hex[:8]}.tar.gz")
                try:
                    with open(tgz_path, "wb") as tf:
                        tf.write(base64.b64decode(tar_b64))
                    with tarfile.open(tgz_path, "r:gz") as tar:
                        for member in tar.getmembers():
                            dest = os.path.abspath(os.path.join(target_dir, member.name))
                            if not dest.startswith(os.path.abspath(target_dir)):
                                continue
                            tar.extract(member, target_dir)
                finally:
                    if os.path.exists(tgz_path):
                        os.remove(tgz_path)
                print(f"[worker] Library tersinkronisasi: {lib_name}")
                return self._send_json(200, {"success": True, "name": lib_name})
            except Exception as exc:
                return self._send_json(500, {"success": False, "error": str(exc)})

        if self.path != "/compile":
            return self._send_json(404, {"success": False, "error": "Not found"})

        if COMPILE_KEY:
            req_key = (self.headers.get("x-compile-key") or "").strip()
            if req_key != COMPILE_KEY:
                return self._send_json(401, {"success": False, "error": "Unauthorized compile key"})

        if not setup_ready:
            msg = setup_error or "Worker sedang menginstall core ESP8266, coba lagi dalam 1 menit."
            return self._send_json(503, {"success": False, "error": msg, "log": msg})

        length = int(self.headers.get("Content-Length") or 0)
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
        except Exception:
            return self._send_json(400, {"success": False, "error": "JSON tidak valid"})

        code = data.get("code", "")
        fqbn = str(data.get("fqbn") or "arduino:avr:uno").strip()
        if not isinstance(code, str) or not code.strip():
            return self._send_json(400, {"success": False, "error": "Field 'code' wajib diisi"})

        sid = "sketch_" + uuid.uuid4().hex[:12]
        sdir = os.path.join(TMP_ROOT, sid)
        odir = os.path.join(TMP_ROOT, sid + "_build")
        cdir = os.path.join(CACHE_ROOT, re.sub(r"[^a-zA-Z0-9_-]", "_", fqbn))
        os.makedirs(sdir, exist_ok=True)
        os.makedirs(odir, exist_ok=True)
        os.makedirs(cdir, exist_ok=True)

        try:
            with open(os.path.join(sdir, sid + ".ino"), "w", encoding="utf-8") as f:
                f.write(code)

            args = [
                "compile",
                "--fqbn", fqbn,
                "--output-dir", odir,
                "--build-cache-path", cdir,
                "--libraries", LIBS_DIR,
                "--jobs", COMPILE_JOBS,
                sdir,
            ]
            with compile_lock:
                proc = run_cli(args, timeout=300)

            if proc.returncode != 0:
                err_log = (proc.stderr or proc.stdout or "Kompilasi gagal").strip()
                return self._send_json(400, {"success": False, "error": err_log, "log": err_log})

            files = os.listdir(odir)
            is_esp32 = fqbn.startswith("esp32:")
            is_esp = fqbn.startswith("esp8266:") or is_esp32
            if is_esp32:
                bin_file = next((fn for fn in files if fn.endswith(".merged.bin")), None) or next(
                    (fn for fn in files if fn.endswith(".bin") and "bootloader" not in fn and "partitions" not in fn), None
                )
            elif is_esp:
                bin_file = next((fn for fn in files if fn.endswith(".bin")), None)
            else:
                bin_file = next((fn for fn in files if fn.endswith(".hex")), None) or next(
                    (fn for fn in files if fn.endswith(".bin")), None
                )
            if not bin_file:
                return self._send_json(400, {
                    "success": False,
                    "error": "Berkas biner output tidak ditemukan.",
                    "log": proc.stdout
                })

            with open(os.path.join(odir, bin_file), "rb") as bf:
                b64 = base64.b64encode(bf.read()).decode("ascii")

            return self._send_json(200, {
                "success": True,
                "hex": b64,
                "binaryType": "bin" if bin_file.endswith(".bin") else "hex",
                "binaryFilename": bin_file,
                "log": proc.stdout,
                "fqbn": fqbn,
            })
        except subprocess.TimeoutExpired:
            return self._send_json(504, {"success": False, "error": "Compile worker timeout (300s)"})
        except Exception as exc:
            return self._send_json(500, {"success": False, "error": str(exc), "log": str(exc)})
        finally:
            shutil.rmtree(sdir, ignore_errors=True)
            shutil.rmtree(odir, ignore_errors=True)

    def log_message(self, format, *args):
        pass


if __name__ == "__main__":
    threading.Thread(target=bootstrap_arduino_cli, daemon=True).start()
    print(f"[worker] HTTP server berjalan di 0.0.0.0:{PORT}")
    httpd = ThreadingHTTPServer(("0.0.0.0", PORT), CompileHandler)
    httpd.serve_forever()
