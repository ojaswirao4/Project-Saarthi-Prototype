"""Serve SAARTHI locally and link its three apps (citizen, controller, police).

  python tools/serve.py              → http://localhost:8765 on this computer only
  python tools/serve.py 8766         → another port
  python tools/serve.py 8766 lan     → also reachable from phones on the same Wi-Fi (http://<this PC's IP>:8766)

Opened as plain files the apps still link up between tabs of one browser; the server adds other devices.
It also keeps the street map working: OpenStreetMap's tile servers refuse a page with no web address.
Python standard library only: nothing to install.
"""
import json
import os
import queue
import socket
import sys
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from db import open_db  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
LAN = len(sys.argv) > 2 and sys.argv[2] == 'lan'
DB = open_db(ROOT)
TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
         '.svg': 'image/svg+xml', '.png': 'image/png', '.pdf': 'application/pdf', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream',
         '.txt': 'text/plain; charset=utf-8', '.gz': 'application/gzip'}
# Cross-origin isolation lets the offline speech model (Whisper, in vendor/ and models/) use all CPU cores.
# 'credentialless' keeps the map tiles and web fonts from other sites loading as before.
ISOLATE = {'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless'}

# ------------------------------------------------------------------ hub: relay messages between the apps
KEEP = {'advisory', 'advisory-clear', 'report', 'report-update', 'task', 'task-status', 'receipt', 'signal-request', 'signal-reply', 'notice'}
lock = threading.Lock()
kept = DB.journal()      # messages an app opened later needs (advisories, reports, tasks...), from the database
fresh = {}               # presence per sender, traffic per area: only the latest
clients = set()          # one queue per open event stream


def relay(m):
    global kept
    DB.record(m)         # every advisory, report, task, update, action and login goes into the database
    t = m.get('type')
    with lock:
        if t == 'reset':
            kept = []; fresh.clear()
        elif t in KEEP:
            kept.append(m)
            if len(kept) > 400:
                kept = kept[-400:]
        elif t == 'presence':
            fresh['p:' + str(m.get('from'))] = m
        elif t == 'bye':
            fresh.pop('p:' + str(m.get('from')), None)
        elif t == 'traffic':
            fresh['t:' + str(m.get('area'))] = m
        line = f'data: {json.dumps(m, ensure_ascii=False)}\n\n'.encode('utf-8')
        for q in list(clients):
            q.put(line)


class Handler(BaseHTTPRequestHandler):
    server_version = 'SAARTHI'

    def log_message(self, *a):  # quiet
        pass

    def _path(self):
        return urllib.parse.urlsplit(self.path).path

    def _send(self, code, body=b'', headers=None):
        self.send_response(code)
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        if body and self.command != 'HEAD':
            self.wfile.write(body)

    def do_GET(self):
        url = self._path()
        if url.endswith('/hub/stream'):
            return self._stream()
        if url.endswith('/api/history'):  # the History page: ?role=controller|citizen|police&name=...
            q = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            try:
                out = DB.history((q.get('role') or [None])[0], (q.get('name') or [None])[0])
                return self._send(200, json.dumps(out, ensure_ascii=False).encode('utf-8'), {'Content-Type': 'application/json', 'Cache-Control': 'no-store'})
            except Exception as e:  # noqa: BLE001
                return self._send(500, str(e).encode('utf-8'))
        self._static(url)

    def do_HEAD(self):
        self._static(self._path())

    def do_POST(self):
        if not self._path().endswith('/hub'):
            return self._send(404, b'not found')
        n = int(self.headers.get('Content-Length') or 0)
        if n > 1_000_000:
            return self._send(413)
        try:
            relay(json.loads(self.rfile.read(n).decode('utf-8')))
            self._send(204)
        except (ValueError, AttributeError):
            self._send(400)

    def _stream(self):
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Connection', 'keep-alive')
        self.end_headers()
        q = queue.Queue()
        with lock:
            backlog = kept + list(fresh.values())
            clients.add(q)
        try:
            self.wfile.write(b'retry: 2000\n\n')
            for m in backlog:
                self.wfile.write(f'data: {json.dumps(m, ensure_ascii=False)}\n\n'.encode('utf-8'))
            self.wfile.flush()
            while True:
                try:
                    self.wfile.write(q.get(timeout=20))
                except queue.Empty:
                    self.wfile.write(b': ping\n\n')
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass
        finally:
            with lock:
                clients.discard(q)

    def _static(self, url):
        p = os.path.normpath(os.path.join(ROOT, urllib.parse.unquote(url).lstrip('/')))
        if os.path.isdir(p):
            p = os.path.join(p, 'index.html')
        if not p.startswith(ROOT) or not os.path.isfile(p):
            return self._send(404, b'not found')
        big = url.startswith('/models/') or url.startswith('/vendor/')  # the speech models: let the browser keep them
        size = os.path.getsize(p)
        self.send_response(200)
        self.send_header('Content-Type', TYPES.get(os.path.splitext(p)[1].lower(), 'application/octet-stream'))
        self.send_header('Cache-Control', 'max-age=604800' if big else 'no-store')
        self.send_header('Content-Length', str(size))
        for k, v in ISOLATE.items():
            self.send_header(k, v)
        self.end_headers()
        if self.command == 'HEAD':
            return
        try:
            with open(p, 'rb') as f:
                while True:
                    chunk = f.read(1 << 16)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False


def lan_addresses():
    out = set()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if not ip.startswith('127.'):
                out.add(ip)
    except OSError:
        pass
    return sorted(out)


if __name__ == '__main__':
    try:
        srv = Server(('0.0.0.0' if LAN else '127.0.0.1', PORT), Handler)
    except OSError:
        print(f'Port {PORT} is already in use: SAARTHI (or another program) is already running there.')
        print(f'Open http://localhost:{PORT} in the browser, or start on another port: python tools/serve.py {PORT + 1}')
        sys.exit(1)
    print(f'SAARTHI: http://localhost:{PORT}  (Ctrl+C to stop)', flush=True)
    print(f'  database: {DB.file}', flush=True)
    if LAN:
        for ip in lan_addresses():
            print(f'  on phones (same Wi-Fi): http://{ip}:{PORT}', flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
