#!/usr/bin/env python3
"""Local preview server and URL rewriter for the site template.

What it does (all read-only, no network calls at serving time):
  * Serves public/ as the web root; `.php` responses are sent as text/html.
  * Resolves `/album-detail.php?code=X` to `public/album-detail.php__code=X.html`.
  * Intercepts local preview API requests and projects replies from the
    canonical section files in data/content/ (plus the embedded random quote).
  * Answers POST endpoints with harmless local stubs so the JS never throws.
  * Rewrites absolute URLs in HTML/JS/CSS/JSON on the fly using the exact
    URL->file map from manifest.json, so even truncated weavatar hashes and
    the long Google Fonts css2 URL resolve correctly.
  * Supports HTTP Range for the captured .mp4 so video still plays locally.

Usage:
    python serve.py                 # http://127.0.0.1:8788/
    python serve.py --port 9000
"""
from __future__ import annotations

import argparse
import json
import mimetypes
import random
import re
import sys
import urllib.parse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / "public"
DATA = ROOT / "data"
MANIFEST = ROOT / "manifest.json"

EXTERNAL_HOSTS = (
    "fonts.googleapis.com", "fonts.gstatic.com", "static.geetest.com",
    "weavatar.com", "cdn.jsdelivr.net", "unpkg.com", "cdnjs.cloudflare.com",
)
SAME_HOSTS = ("loveylove.cn", "www.loveylove.cn")

# ---------------------------------------------------------------- URL map ---
URLMAP: dict[str, str] = {}
if MANIFEST.exists():
    for row in json.loads(MANIFEST.read_text(encoding="utf-8")).get("resources", []):
        f = row.get("file")
        if not f or not f.startswith("public/"):
            continue
        local = "/" + f[len("public/"):]
        u = row["url"]
        URLMAP[u] = local
        # HTML attribute values carry &amp; instead of & in some captures
        if "&amp;" in u:
            URLMAP[u.replace("&amp;", "&")] = local
        if "&" in u and "&amp;" not in u:
            URLMAP[u.replace("&", "&amp;")] = local
# longest first so a short prefix never eats a longer exact match
SORTED_URLS = sorted(URLMAP, key=len, reverse=True)

EXT_MAP = {
    ".php": "text/html; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".xml": "application/xml; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".ico": "image/x-icon",
    ".avif": "image/avif",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".eot": "application/vnd.ms-fontobject",
    ".otf": "font/otf",
    ".mp3": "audio/mpeg",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".ogg": "audio/ogg",
    ".wav": "audio/wav",
}
TEXT_EXT = {".php", ".html", ".htm", ".css", ".js", ".mjs", ".json", ".xml", ".txt", ".svg"}

ABS_URL_RE = re.compile(r"https?://[^\s\"'<>)\\]+")


def rewrite(text: str) -> str:
    """Rewrite absolute URLs to local site paths, in-place on a text body."""
    for u in SORTED_URLS:
        if u in text:
            text = text.replace(u, URLMAP[u])
    # anything left over: same-origin or a captured CDN
    def sub(m):
        raw = m.group(0).rstrip("'\");,")
        tail = m.group(0)[len(raw):]
        try:
            p = urllib.parse.urlsplit(raw)
        except ValueError:
            return m.group(0)
        host = p.netloc.lower().split(":")[0]
        path = p.path or "/"
        query = ("?" + p.query) if p.query else ""
        frag = ("#" + p.fragment) if p.fragment else ""
        if host in SAME_HOSTS:
            return path + query + frag + tail
        if host in EXTERNAL_HOSTS:
            return ("/" + host + path + query + frag + tail)
        return m.group(0)
    text = ABS_URL_RE.sub(sub, text)
    # protocol-relative same-origin
    text = re.sub(r"//(?:www\.)?loveylove\.cn/", "/", text)
    return text


def safe(s: str) -> str:
    return re.sub(r"[^A-Za-z0-9._=-]", "_", s)


def resolve_file(path: str, query: str) -> Path | None:
    """Map a request path (+ query) to a real file inside public/."""
    rel = urllib.parse.unquote(path).lstrip("/")
    if not rel:
        rel = "index.html"
    if ".." in rel.split("/"):
        return None
    base = (PUBLIC / rel)

    # Query-suffixed page: /album-detail.php?code=X -> album-detail.php__code=X.html
    # MUST run before the plain-file check, because the no-arg stub also exists.
    if query:
        stem = rel
        for q in (query, query.replace("&amp;", "&")):
            for suffix in (safe(q), "q_" + __import__("hashlib").sha256(q.encode()).hexdigest()[:12]):
                c = PUBLIC / (stem + "__" + suffix + ".html")
                if c.is_file():
                    return c
        # prefix fallback (covers short_seg truncation of long query hashes)
        parent = base.parent
        name = base.name
        if parent.is_dir():
            for f in sorted(parent.iterdir()):
                if f.is_file() and f.name.startswith(name[:36] + "__"):
                    return f

    if base.is_file():
        return base
    if base.is_dir():
        for ix in ("index.html", "index.php", "admin_login.php"):
            c = base / ix
            if c.is_file():
                return c
    # trailing-slash or extension-less route saved as a top-level <name>.html
    trimmed = rel.rstrip("/")
    if trimmed and not Path(trimmed).suffix:
        c = PUBLIC / (trimmed + ".html")
        if c.is_file():
            return c
    return None


def content_type(path: str) -> str:
    ext = Path(path).suffix.lower()
    return EXT_MAP.get(ext, mimetypes.guess_type(path)[0] or "application/octet-stream")


# ------------------------------------------------------------- API layer ---
def _preview_api_data() -> dict:
    """Rebuild preview responses from canonical content instead of old captures."""
    scripts_dir = ROOT.parent / "scripts"
    if str(scripts_dir) not in sys.path:
        sys.path.insert(0, str(scripts_dir))
    from static_content import apply_snapshot
    api_data = {}
    quote_path = DATA / "random_quote.json"
    if quote_path.is_file():
        api_data["random_quote"] = json.loads(quote_path.read_text(encoding="utf-8"))
    return apply_snapshot(api_data)


EMPTY_PHOTOS = {"code": 200, "msg": "offline", "data": {
    "album": {}, "photos": [], "counts": {"total": 0, "image": 0, "video": 0},
    "pagination": {"page": 1, "per_page": 20, "total": 0, "total_pages": 1, "has_more": False}}}


def api_get(path: str, q: dict[str, list[str]]) -> tuple[str, bytes] | None:
    """Return (content_type, body) for a local read-only API, else None."""
    one = lambda k, d="": (q.get(k) or [d])[0]
    j = "application/json; charset=utf-8"
    def reply(payload):
        return j, json.dumps(payload, ensure_ascii=False).encode()

    api_data = _preview_api_data()
    simple = {
        "/services/chat-data.php": "chat-data",
        "/services/moments.php": "moments",
        "/services/timeline.php": "timeline",
        "/services/random_quote.php": "random_quote",
    }
    if path in simple:
        return reply(api_data[simple[path]])
    if path == "/services/random_album.php":
        albums = api_data["site-content"].get("albums", [])
        pool = [str(a.get("code") if a.get("code") is not None else a.get("id"))
                for a in albums if isinstance(a, dict) and not a.get("hidden")
                and (a.get("code") is not None or a.get("id") is not None)]
        return reply({"code": 200, "img_code": random.choice(pool)} if pool else {"code": 404, "msg": "暂无可用相册"})
    if path == "/services/random_article.php":
        articles = api_data["site-content"].get("articles", [])
        pool = [str(a.get("id")) for a in articles if isinstance(a, dict) and a.get("id") is not None]
        return reply({"code": 200, "id": random.choice(pool)} if pool else {"code": 404, "msg": "暂无可用文章"})
    if path == "/services/weather.php":
        # Offline preview never contacts Open-Meteo; the production Worker uses
        # weatherPayload() with the live location instead of this stub.
        return reply({"code": 204, "msg": "本地预览未连接天气服务", "data": None})
    if path in ("/services/interaction.php", "/services/info-service.php"):
        # Read-only legacy probes; interactive calls are answered by api_post().
        return reply({"code": 200, "msg": "ok", "data": {"items": []}})
    if path == "/services/message-list.php":
        if one("action") == "replies":
            payload = api_data.get("replies_" + one("parent_id"))
        else:
            payload = api_data["messages-list-all"]
        return reply(payload or {"code": 200, "data": {"items": [], "pagination": {"has_more": False}}})
    if path == "/services/photo-list.php":
        return reply(api_data.get(f"photos_{one('code')}_p{one('page', '1')}") or EMPTY_PHOTOS)
    if path == "/assets/map-api.php":
        mod = one("module")
        key = "map_album_photos_" + one("code") if mod == "album_photos" else "map_" + mod
        return reply(api_data.get(key) or {"photos": [], "code": 200})
    # Unknown preview endpoints fall through to static routing.
    return None


def api_post(path: str, q: dict[str, list[str]], body: bytes) -> tuple[str, bytes]:
    """Harmless local stubs. Nothing leaves this machine."""
    one = lambda k, d="": (q.get(k) or [d])[0]
    try:
        form = {k: v[0] for k, v in urllib.parse.parse_qs(body.decode("utf-8", "replace")).items()}
    except Exception:
        form = {}
    j = "application/json; charset=utf-8"
    out = {"code": 200, "msg": "offline-preview: 本地预览未连接线上服务", "data": {}}
    if path == "/services/interaction.php":
        out["data"] = {"liked": False, "like_count": 0, "view_count": 0}
    elif path == "/services/info-service.php":
        act = form.get("action", one("action"))
        if act == "qq":
            out = {"Status": True, "data": {"qq_hash": "", "avatar": "/Style/img/file-placeholder.svg"}}
        elif act == "geo":
            out = {"Status": True, "city": "本地", "lat": 24.911986, "lng": 102.79899}
        else:
            out = {"Status": True, "randomContent": "愿你所念皆如愿，所行皆坦途。", "data": None}
    elif path == "/services/message.php":
        out = {"code": 200, "msg": "本地镜像：留言仅在内存中展示，未写入线上数据库", "data": {"id": 0}}
    elif path == "/services/lovelist-search.php":
        out = {"code": 200, "data": []}
    elif path in ("/services/access-beacon.php", "/services/message-list.php"):
        out = {"code": 200, "data": {}}
    elif "login" in path or "password-reset" in path or "mail_send" in path:
        out = {"code": 403, "msg": "本地镜像不提供后台鉴权"}
    return j, json.dumps(out, ensure_ascii=False).encode()


class Handler(SimpleHTTPRequestHandler):
    server_version = "LikeGirlOffline/1.0"

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(PUBLIC), **kw)

    def log_message(self, fmt, *args):
        if "-v" in __import__("sys").argv:
            super().log_message(fmt, *args)

    def _respond(self, method: str):
        p = urllib.parse.urlsplit(self.path)
        path, query = p.path, p.query
        q = urllib.parse.parse_qs(query, keep_blank_values=True)
        length = int(self.headers.get("Content-Length") or 0)
        post_body = self.rfile.read(length) if method == "POST" and length else b""
        if "Range" in self.headers and method != "POST":
            pass  # handled below for static files

        ct, body, status = None, b"", 200
        if method == "POST" and (path.startswith("/services/") or path.startswith("/assets/")
                                 or path.startswith("/panel/") or "login" in path):
            ct, body = api_post(path, q, post_body)
        else:
            hit = api_get(path, q)
            if hit:
                ct, body = hit
            else:
                f = resolve_file(path, query)
                if f is None:
                    self.send_error(404, "Not found in offline site")
                    return
                ct, body = content_type(str(f)), f.read_bytes()
                if method != "POST" and "Range" in self.headers:
                    self._range_response(f, ct)
                    return
        if Path(urllib.parse.urlsplit(self.path).path).suffix.lower() in TEXT_EXT or \
           (ct and ct.startswith(("text/", "application/json", "application/javascript", "application/xml", "image/svg"))):
            try:
                body = rewrite(body.decode("utf-8")).encode("utf-8")
            except (UnicodeDecodeError, Exception):
                pass
        self.send_response(status)
        self.send_header("Content-Type", ct)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Offline-Site", "loveylove.cn")
        self.end_headers()
        if method != "HEAD":
            self.wfile.write(body)

    def _range_response(self, f: Path, ct: str):
        size = f.stat().st_size
        m = re.match(r"bytes=(\d*)-(\d*)", self.headers.get("Range", ""))
        if not m:
            return
        start = int(m.group(1)) if m.group(1) else 0
        end = int(m.group(2)) if m.group(2) else size - 1
        end = min(end, size - 1)
        if start > end or start >= size:
            self.send_response(416)
            self.send_header("Content-Range", f"bytes */{size}")
            self.end_headers()
            return
        with f.open("rb") as fh:
            fh.seek(start)
            chunk = fh.read(end - start + 1)
        self.send_response(206)
        self.send_header("Content-Type", ct)
        self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(len(chunk)))
        self.end_headers()
        self.wfile.write(chunk)

    def do_GET(self):
        self._respond("GET")

    def do_HEAD(self):
        self._respond("HEAD")

    def do_POST(self):
        self._respond("POST")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8788)
    ap.add_argument("--bind", default="127.0.0.1")
    ap.add_argument("-v", action="store_true", help="verbose request log")
    args = ap.parse_args()
    if not PUBLIC.is_dir():
        sys.exit("public/ not found — is the site template checked out?")
    srv = ThreadingHTTPServer((args.bind, args.port), Handler)
    print(f"Offline replica of https://loveylove.cn/")
    print(f"  root    : {PUBLIC}")
    print(f"  data    : {DATA}  ({len(list(DATA.glob('*.json')))} captured API responses)")
    print(f"  urlmap  : {len(URLMAP)} exact URL rewrites")
    print(f"  serving : http://{args.bind}:{args.port}/")
    print("  POST endpoints are stubbed locally; nothing is sent to the live site.")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nbye")
        srv.shutdown()


if __name__ == "__main__":
    main()
