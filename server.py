#!/usr/bin/env python3
"""Local-only VOXEL Voice Studio server. Uses only the Python standard library."""
from __future__ import annotations

import json
import mimetypes
import os
import socket
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WEB_ROOT = ROOT / "web"
DATA_ROOT = ROOT / "data"
MODEL_ROOT = ROOT / "models"
CONFIG_ROOT = ROOT / "config"
SETTINGS_FILE = CONFIG_ROOT / "settings.json"
HOST = "127.0.0.1"
PORT = int(os.environ.get("VOXEL_PORT", "8765"))
MAX_BODY = 64 * 1024
ALLOWED_SETTINGS = {"rvc_backend_url", "monitor_enabled", "selected_voice"}


def read_json(path: Path, fallback):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return fallback


def save_settings(payload: dict) -> dict:
    current = read_json(SETTINGS_FILE, {})
    for key in ALLOWED_SETTINGS:
        if key in payload:
            current[key] = payload[key]
    CONFIG_ROOT.mkdir(parents=True, exist_ok=True)
    SETTINGS_FILE.write_text(json.dumps(current, indent=2), encoding="utf-8")
    return current


def model_inventory() -> list[dict]:
    MODEL_ROOT.mkdir(parents=True, exist_ok=True)
    supported = {".pth", ".index", ".onnx", ".pt"}
    files = []
    for path in sorted(MODEL_ROOT.iterdir()):
        if path.is_file() and path.suffix.lower() in supported:
            files.append({
                "name": path.name,
                "type": path.suffix.lower().lstrip("."),
                "size_bytes": path.stat().st_size,
            })
    return files


def local_backend_health(base_url: str) -> dict:
    """Probe a user-configured loopback RVC bridge; never contacts remote hosts."""
    parsed = urllib.parse.urlparse(base_url.strip())
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        return {"ok": False, "message": "Enter a valid local HTTP/HTTPS backend URL."}
    try:
        ip = socket.gethostbyname(parsed.hostname)
    except OSError:
        return {"ok": False, "message": "The backend host could not be resolved."}
    if ip not in {"127.0.0.1", "::1"}:
        return {"ok": False, "message": "For safety, the RVC bridge must run on this computer (localhost)."}
    url = base_url.rstrip("/") + "/health"
    try:
        request = urllib.request.Request(url, headers={"Accept": "application/json"})
        with urllib.request.urlopen(request, timeout=2.5) as response:
            raw = response.read(16_384).decode("utf-8", errors="replace")
            try:
                payload = json.loads(raw)
            except json.JSONDecodeError:
                payload = {"response": raw[:300]}
            return {"ok": 200 <= response.status < 300, "url": url, "response": payload}
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        return {"ok": False, "url": url, "message": "Could not reach the backend: " + str(exc)[:220]}


class StudioHandler(BaseHTTPRequestHandler):
    server_version = "VOXELStudio/0.1"

    def log_message(self, fmt, *args):
        print("[VOXEL] " + (fmt % args))

    def send_json(self, payload: dict, status: int = 200):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def read_body(self) -> dict:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise ValueError("Invalid Content-Length.")
        if length < 0 or length > MAX_BODY:
            raise ValueError("Request body is too large.")
        raw = self.rfile.read(length)
        value = json.loads(raw.decode("utf-8") or "{}")
        if not isinstance(value, dict):
            raise ValueError("Expected a JSON object.")
        return value

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        route = parsed.path
        if route == "/api/health":
            return self.send_json({"ok": True, "app": "VOXEL Voice Studio", "version": "0.1.0"})
        if route == "/api/status":
            settings = read_json(SETTINGS_FILE, {})
            inventory = model_inventory()
            backend_url = settings.get("rvc_backend_url", "")
            bridge = local_backend_health(backend_url) if backend_url else {
                "ok": False, "message": "No local RVC backend configured."
            }
            return self.send_json({
                "ok": True,
                "audio_mode": "browser-local-dsp",
                "rvc_connected": bool(bridge.get("ok")),
                "rvc_backend_url": backend_url,
                "rvc_status": bridge.get("message", "Health endpoint reachable." if bridge.get("ok") else "Offline"),
                "model_files": len(inventory),
                "models": inventory,
                "note": "A successful health check confirms reachability only, not model loading or inference compatibility.",
            })
        if route == "/api/voices":
            return self.send_json({"voices": read_json(DATA_ROOT / "voices.json", [])})
        if route == "/api/models":
            return self.send_json({"models": model_inventory(), "directory": str(MODEL_ROOT)})
        if route == "/api/settings":
            return self.send_json(read_json(SETTINGS_FILE, {}))
        return self.serve_static(route)

    def do_POST(self):
        route = urllib.parse.urlparse(self.path).path
        try:
            payload = self.read_body()
            if route == "/api/settings":
                return self.send_json({"ok": True, "settings": save_settings(payload)})
            if route == "/api/bridge/check":
                url = str(payload.get("url", "")).strip()
                result = local_backend_health(url)
                if result.get("ok"):
                    settings = read_json(SETTINGS_FILE, {})
                    settings["rvc_backend_url"] = url.rstrip("/")
                    save_settings(settings)
                return self.send_json(result, 200 if result.get("ok") else 400)
            return self.send_json({"ok": False, "error": "Not found."}, 404)
        except (ValueError, json.JSONDecodeError) as exc:
            return self.send_json({"ok": False, "error": str(exc)}, 400)

    def serve_static(self, route: str):
        relative = "index.html" if route in {"", "/"} else route.lstrip("/")
        target = (WEB_ROOT / relative).resolve()
        if WEB_ROOT.resolve() not in target.parents and target != WEB_ROOT.resolve():
            return self.send_json({"ok": False, "error": "Forbidden."}, 403)
        if not target.is_file():
            return self.send_json({"ok": False, "error": "Not found."}, 404)
        content_type = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if content_type in {"text/html", "text/css", "application/javascript"}:
            content_type += "; charset=utf-8"
        body = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        self.wfile.write(body)


def main():
    MODEL_ROOT.mkdir(parents=True, exist_ok=True)
    CONFIG_ROOT.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer((HOST, PORT), StudioHandler)
    print("")
    print("  VOXEL VOICE STUDIO")
    print("  -----------------")
    print("  Open: http://127.0.0.1:" + str(PORT))
    print("  Local-only server. Press Ctrl+C to stop.")
    print("")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[VOXEL] Shutting down...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
