"""Serve SAARTHI locally and link its three apps (citizen, controller, police).

  python tools/serve.py              → http://localhost:8765 on this computer only
  python tools/serve.py 8766         → another port
  python tools/serve.py 8766 lan     → also reachable from phones on the same Wi-Fi (http://<this PC's IP>:8766)

Opened as plain files the apps still link up between tabs of one browser; the server adds other devices.
It also keeps the street map working: OpenStreetMap's tile servers refuse a page with no web address.
Python standard library only: nothing to install.
"""
import hashlib
import json
import os
import queue
import socket
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from db import open_db  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
LAN = 'lan' in sys.argv[2:]
DB = open_db(ROOT)
TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
         '.svg': 'image/svg+xml', '.png': 'image/png', '.pdf': 'application/pdf', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream',
         '.txt': 'text/plain; charset=utf-8', '.gz': 'application/gzip'}
# Cross-origin isolation lets the offline speech model (Whisper, in vendor/ and models/) use all CPU cores.
# 'credentialless' keeps the map tiles and web fonts from other sites loading as before.
ISOLATE = {'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless'}

# ------------------------------------------------------------------ cloud voice (optional)
# ElevenLabs reads notifications aloud in the citizen app; Deepgram turns all speech into text (controller, citizen, police).
# The keys stay on this computer, in keys.env next to this project (kept out of git), or in environment variables:
#   ELEVENLABS_API_KEY=...   DEEPGRAM_API_KEY=...   (optional: ELEVENLABS_VOICE_ID=..., ELEVENLABS_MODEL=...)
# Read on every request, so a key added while the server runs works straight away. Without keys the apps use
# the browser's voice and the offline speech model instead.
KEYS_FILE = os.path.join(ROOT, 'keys.env')


def keys():
    out = {}
    try:
        with open(KEYS_FILE, encoding='utf-8') as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith('#') and '=' in line:
                    k, v = line.split('=', 1)
                    out[k.strip()] = v.strip().strip('"').strip("'")
    except OSError:
        pass
    for k in ('ELEVENLABS_API_KEY', 'DEEPGRAM_API_KEY', 'ELEVENLABS_VOICE_ID', 'ELEVENLABS_MODEL'):
        if os.environ.get(k) and not out.get(k):
            out[k] = os.environ[k]
    return out


tts_cache = {}  # the same notice read twice costs one request
voices_for = {}  # API key -> {'ids': Indian-accent female voices to try, 'at': when looked up}
free_plan = set()  # API keys whose plan cannot use Voice Library voices through the API


def _eleven_json(url, key):
    req = urllib.request.Request(url, headers={'xi-api-key': key, 'Accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read().decode('utf-8'))


def indian_female_voices(key):
    """Indian-accent female voices: the account's own (My Voices, e.g. one made with Voice Design) first, then
    the ElevenLabs Voice Library (paid plans only)."""
    own, lib = [], []
    try:
        for v in _eleven_json('https://api.elevenlabs.io/v2/voices?page_size=100', key).get('voices', []):
            lab = {str(a).lower(): str(b).lower() for a, b in (v.get('labels') or {}).items()}
            about = f"{' '.join(lab.values())} {v.get('description') or ''} {v.get('name', '')}".lower()
            if 'indian' in about and lab.get('gender', 'female') != 'male' and ' male' not in f' {about}'.replace('female', ''):
                (lib if v.get('category') == 'professional' and v.get('sharing') else own).append(v['voice_id'])
    except (OSError, ValueError, KeyError):
        pass
    if key not in free_plan:
        for q in ('accent=indian', 'search=indian'):
            try:
                for v in _eleven_json(f'https://api.elevenlabs.io/v1/shared-voices?gender=female&language=en&page_size=20&{q}', key).get('voices', []):
                    about = f"{v.get('accent', '')} {v.get('description', '')} {v.get('name', '')}".lower()
                    if 'indian' in about and str(v.get('gender', '')).lower() == 'female':
                        lib.append(v['voice_id'])
            except (OSError, ValueError, KeyError):
                pass
    return list(dict.fromkeys(own)), list(dict.fromkeys(lib))[:4]


design_tried = {}  # API key -> when an Indian voice was last designed or tried (tried again 2 minutes after a failure)
INDIAN_VOICE = {
    'name': 'Saarthi Indian female',
    'description': ('A warm, clear Indian woman in her late twenties with a natural Indian English accent, '
                    'speaking calmly and politely at a steady pace, like a navigation assistant in a car.'),
    'text': ('Traffic alert. Lieutenant Vijyant Thapar Marg is closed near Tulsi Marg because of waterlogging. '
             'There is a way round through Dadri Road. Say yes to take it, or no to keep your route.'),
}


def _eleven_post(url, key, body, timeout=60):
    req = urllib.request.Request(url, data=json.dumps(body).encode('utf-8'), method='POST',
                                 headers={'xi-api-key': key, 'Content-Type': 'application/json', 'Accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode('utf-8'))


def design_indian_voice(key):
    """The account has no Indian-accent female voice of its own: design one with ElevenLabs Voice Design and save it
    under My Voices as "Saarthi Indian female" (the free plan can use its own voices through the API). Once only:
    after that it is found among the account's voices."""
    d = INDIAN_VOICE
    try:
        out = _eleven_post('https://api.elevenlabs.io/v1/text-to-voice/design?output_format=mp3_22050_32', key,
                           {'voice_description': d['description'], 'text': d['text'], 'model_id': 'eleven_multilingual_ttv_v2'}, timeout=90)
        previews = out.get('previews') or []
        if not previews:
            print('  ElevenLabs: Voice Design returned no voice', flush=True)
            return None
        made = _eleven_post('https://api.elevenlabs.io/v1/text-to-voice', key,
                            {'voice_name': d['name'], 'voice_description': d['description'], 'generated_voice_id': previews[0]['generated_voice_id'],
                             'labels': {'accent': 'indian', 'gender': 'female', 'use_case': 'navigation'}})
        print(f'  ElevenLabs: made the voice "{d["name"]}" (Indian accent, female) in your ElevenLabs account; it reads the citizen app from now on', flush=True)
        return made.get('voice_id')
    except urllib.error.HTTPError as e:
        body = e.read()[:300]
        print(f'  ElevenLabs: could not make an Indian voice with Voice Design (error {e.code} {body!r}). '
              'The API key may need the Voice Generation permission, or make one on elevenlabs.io (Voices > Voice Design, '
              'describe an Indian woman) and it will be used.', flush=True)
    except (OSError, ValueError, KeyError) as e:
        print(f'  ElevenLabs: Voice Design: {e}', flush=True)
    return None


def eleven_tts(text):
    """Speech in an Indian-accent female voice. When the account has none it can use (the free plan cannot use
    Voice Library voices through the API), 409: the app then uses the browser's Indian voice instead."""
    k = keys()
    key = k.get('ELEVENLABS_API_KEY')
    if not key:
        return 503, b'no ElevenLabs key', 'text/plain'
    model = k.get('ELEVENLABS_MODEL') or 'eleven_flash_v2_5'  # fast, and speaks Hindi too
    chosen = k.get('ELEVENLABS_VOICE_ID')                     # a voice set in keys.env wins
    tag = hashlib.sha1(f'{chosen}|{model}|{text}'.encode('utf-8')).hexdigest()
    if tag in tts_cache:
        return 200, tts_cache[tag], 'audio/mpeg'
    if chosen:
        tries = [chosen]
    else:
        got = voices_for.get(key)
        if not got or (not got['own'] and time.time() - got['at'] > 120):  # none yet: look again every 2 minutes
            own, lib = indian_female_voices(key)
            got = voices_for[key] = {'ids': own + lib, 'own': set(own), 'at': time.time()}
            print(f'  ElevenLabs: Indian-accent female voices: {len(own)} of your own, {len(lib)} in the Voice Library', flush=True)
        if not got['own'] and time.time() - design_tried.get(key, 0) > 120:  # none of its own: make one, the free plan can use it
            design_tried[key] = time.time()
            vid = design_indian_voice(key)
            if vid:
                got['ids'].insert(0, vid); got['own'].add(vid)
        tries = list(got['ids'])
    for voice in tries:
        if not chosen and key in free_plan and voice not in voices_for[key]['own']:
            continue  # a library voice: not on this plan
        req = urllib.request.Request(
            f'https://api.elevenlabs.io/v1/text-to-speech/{voice}?output_format=mp3_44100_128',
            data=json.dumps({'text': text, 'model_id': model}).encode('utf-8'),
            headers={'xi-api-key': key, 'Content-Type': 'application/json', 'Accept': 'audio/mpeg'}, method='POST')
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                audio = r.read()
        except urllib.error.HTTPError as e:
            body = e.read()[:300]
            if e.code == 401 or e.code >= 500:
                print(f'  ElevenLabs: error {e.code} {body!r}', flush=True)
                return 502, b'ElevenLabs error', 'text/plain'  # a bad key or the service is down: another voice will not help
            if b'free_users' in body or b'paid_plan' in body:
                if key not in free_plan:
                    print('  ElevenLabs: this plan cannot use Voice Library voices through the API. For an Indian voice, make one'
                          ' with Voice Design (name it e.g. "Indian female") or upgrade; until then the browser\'s Indian voice reads.', flush=True)
                free_plan.add(key)
            else:
                print(f'  ElevenLabs: voice {voice}: error {e.code} {body!r}', flush=True)
            if not chosen and voice in voices_for[key]['ids']:
                voices_for[key]['ids'].remove(voice)  # skip it from now on
            continue
        except OSError as e:
            print(f'  ElevenLabs: {e}', flush=True)
            return 502, b'ElevenLabs unreachable', 'text/plain'
        if not chosen:
            ids = voices_for[key]['ids']
            ids.insert(0, ids.pop(ids.index(voice)))  # the voice that works goes first
        if len(tts_cache) > 200:
            tts_cache.clear()
        tts_cache[tag] = audio
        return 200, audio, 'audio/mpeg'
    return 409, b'no Indian-accent voice this ElevenLabs plan can use', 'text/plain'


def deepgram_stt(audio, lang, keyterms):
    key = keys().get('DEEPGRAM_API_KEY')
    if not key:
        return 503, {'error': 'no Deepgram key'}
    hindi = (lang or '').startswith('hi')
    # Nova-3 for English, with the area's road and place names as key terms; Nova-2 for Hindi
    base = [('model', 'nova-2'), ('language', 'hi')] if hindi else [('model', 'nova-3'), ('language', 'en')]
    base += [('smart_format', 'true'), ('punctuate', 'true')]
    tries = [base + [('keyterm', t) for t in keyterms[:60]]] if keyterms and not hindi else []
    tries.append(base)
    err = None
    for params in tries:
        req = urllib.request.Request('https://api.deepgram.com/v1/listen?' + urllib.parse.urlencode(params), data=audio,
                                     headers={'Authorization': f'Token {key}', 'Content-Type': 'audio/wav'}, method='POST')
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                out = json.loads(r.read().decode('utf-8'))
            alt = out['results']['channels'][0]['alternatives'][0]
            return 200, {'text': alt.get('transcript', ''), 'confidence': alt.get('confidence')}
        except urllib.error.HTTPError as e:
            err = f'error {e.code} {e.read()[:200]!r}'
            if e.code != 400:
                break  # a bad key or no credit: trying again will not help
        except (OSError, KeyError, IndexError, ValueError) as e:
            err = str(e)
            break
    print(f'  Deepgram: {err}', flush=True)
    return 502, {'error': 'Deepgram failed'}


# ------------------------------------------------------------------ hub: relay messages between the apps
KEEP = {'advisory', 'advisory-clear', 'report', 'report-update', 'task', 'task-status', 'receipt', 'signal-request', 'signal-reply', 'notice'}
lock = threading.Lock()
# Every start of the server is a fresh demo: no advisories, reports or tasks from before (they stay in the database
# for the History page). `python tools/serve.py 8766 keep` carries on from the last 12 hours instead.
KEEP_OLD = 'keep' in sys.argv[2:]
EPOCH = str(int(time.time() * 1000))  # changes at each start and each reset: browsers drop their copy of older messages
kept = DB.journal() if KEEP_OLD else []  # messages an app opened later needs (advisories, reports, tasks...)
fresh = {}               # presence per sender, traffic per area: only the latest
clients = set()          # one queue per open event stream


def relay(m):
    global kept
    DB.record(m)         # every advisory, report, task, update, action and login goes into the database
    t = m.get('type')
    with lock:
        if t == 'reset':
            global EPOCH
            kept = []; fresh.clear(); EPOCH = str(int(time.time() * 1000))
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
        if url.endswith('/api/epoch'):  # this demo run: a browser holding messages from an older one drops them
            return self._send(200, json.dumps({'epoch': EPOCH}).encode('utf-8'), {'Content-Type': 'application/json', 'Cache-Control': 'no-store'})
        if url.endswith('/api/voice'):  # which cloud voice services have a key (never the keys themselves)
            k = keys()
            out = {'tts': bool(k.get('ELEVENLABS_API_KEY')), 'stt': bool(k.get('DEEPGRAM_API_KEY'))}
            return self._send(200, json.dumps(out).encode('utf-8'), {'Content-Type': 'application/json', 'Cache-Control': 'no-store'})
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
        url = self._path()
        n = int(self.headers.get('Content-Length') or 0)
        if url.endswith('/api/tts'):  # {"text": "..."} -> speech (mp3) from ElevenLabs
            if n > 20_000:
                return self._send(413)
            try:
                text = str(json.loads(self.rfile.read(n).decode('utf-8')).get('text') or '').strip()[:1500]
            except (ValueError, AttributeError):
                return self._send(400)
            if not text:
                return self._send(400)
            code, body, ctype = eleven_tts(text)
            return self._send(code, body, {'Content-Type': ctype, 'Cache-Control': 'no-store'})
        if url.endswith('/api/stt'):  # a WAV recording -> {"text": "..."} from Deepgram; ?lang=en-IN|hi-IN&kt=<name>...
            if n > 8_000_000:
                return self._send(413)
            q = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            code, out = deepgram_stt(self.rfile.read(n), (q.get('lang') or [''])[0], q.get('kt') or [])
            return self._send(code, json.dumps(out, ensure_ascii=False).encode('utf-8'), {'Content-Type': 'application/json', 'Cache-Control': 'no-store'})
        if not url.endswith('/hub'):
            return self._send(404, b'not found')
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
    k = keys()
    print(f"  voice: ElevenLabs {'on' if k.get('ELEVENLABS_API_KEY') else 'off (no key)'}, Deepgram {'on' if k.get('DEEPGRAM_API_KEY') else 'off (no key)'}"
          f"  (keys in {os.path.basename(KEYS_FILE)})", flush=True)
    if LAN:
        for ip in lan_addresses():
            print(f'  on phones (same Wi-Fi): http://{ip}:{PORT}', flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
