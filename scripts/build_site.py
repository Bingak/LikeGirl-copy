#!/usr/bin/env python3
"""Stage the committed site template as a Cloudflare Worker deploy package.

Pipeline (all local; no network, no Cloudflare calls):
  1. copy the committed site/public template into a scratch workspace
  2. stage checked-in emoji assets and runtime scripts
  3. import site/serve.py so its URLMAP/rewrite() are reused verbatim
  4. emit deploy/worker/src/api-data.generated.js with all captured API data
  5. copy the rewritten workspace into deploy/worker/assets/

The build has no external archive input: everything it needs is committed
under site/ and assets/.  Map credentials are injected only when
AMAP_WEB_KEY / AMAP_SECURITY_CODE are present in the environment.

Generated assets/api-data are gitignored; only the source files are committed.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
SOURCE_PUBLIC = SITE / "public"
DATA = SITE / "data"
MANIFEST = SITE / "manifest.json"
WORK = ROOT / ".build" / "public"
DEPLOY = ROOT / "deploy"
WORKER = DEPLOY / "worker"
ASSETS = WORKER / "assets"
GENERATED = WORKER / "src" / "api-data.generated.js"

MAP_FIELDS = {
    "amapKey": "AMAP_WEB_KEY",
    "securityJsCode": "AMAP_SECURITY_CODE",
}

# Top-level API inputs that are not projections of canonical content. Everything
# else in API_DATA is emitted by static_content.apply_snapshot(), so retired
# response captures must not be loaded into the deployment bundle.
EMBEDDED_DATA_KEYS = ("chat-data", "random_quote")


def js_literal(value) -> str:
    """JSON is a valid JS object literal; escape the two JS line terminators."""
    return (
        json.dumps(value, ensure_ascii=False, indent=2)
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
    )


def write_album_id_module() -> None:
    """Generate an explicit allowlist from canonical site album records."""
    content_path = DATA / "content" / "albums.json"
    try:
        raw = json.loads(content_path.read_text(encoding="utf-8"))
        albums = raw if isinstance(raw, list) else raw.get("albums", []) if isinstance(raw, dict) else []
        ids = sorted({str(item.get("code") or item.get("id")) for item in albums if isinstance(item, dict) and (item.get("code") or item.get("id"))})
    except (OSError, ValueError, TypeError):
        ids = []
    target = WORKER / "src" / "album-ids.generated.js"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text("// Generated from canonical site content.\nexport const ALBUM_IDS = " + json.dumps(ids, ensure_ascii=False) + ";\n", encoding="utf-8")


def stamp_site_dates(public_dir: Path) -> None:
    """Re-stamp the baked countdown dates from canonical site content.

    Every page carries a server-rendered copy of LG_CONFIG / LGMAP_CONFIG. Those
    copies go stale the moment the owner edits the romance start time in the
    admin, and a stale baked value fights the runtime API value (the day counter
    would flip between two numbers). Rewriting them here keeps the first paint
    consistent with the live data.
    """
    try:
        raw = json.loads((DATA / "content" / "site.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return
    site = raw.get("site") if isinstance(raw, dict) and isinstance(raw.get("site"), dict) else raw
    if not isinstance(site, dict):
        return
    short = str(site.get("startTime") or "").strip()[:16].replace("T", " ")
    if len(short) != 16:
        return
    stamp = short.replace(" ", "T")
    pairs = [
        (re.compile(r'"startTime":"[^"]*"'), '"startTime":"' + stamp + '"'),
        (re.compile(r'"loveStartDate":"[^"]*"'), '"loveStartDate":"' + short + ':00"'),
        (re.compile(r'(id="lgnewui-day-start-date-display"[^>]*>)[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}<'),
         r"\g<1>" + short + "<"),
    ]
    for page in public_dir.rglob("*"):
        if not page.is_file() or page.suffix.lower() not in {".html", ".php"}:
            continue
        text = page.read_text(encoding="utf-8")
        new = text
        for pattern, replacement in pairs:
            new = pattern.sub(replacement, new)
        if new != text:
            page.write_text(new, encoding="utf-8")


def clear_public_snapshots(public_dir: Path) -> None:
    """Empty every container that the runtime hydrator rebuilds from the API.

    The PHP templates were copied from the original site and still ship stale
    server-rendered cards (old albums with 2026-03-12 dates, 84 old checklist
    items, event cards, etc.). Those snapshots flash on screen before
    site-content.js replaces them, so users briefly see the old site's data.
    The API is the single source of truth: strip the baked-in content at build
    time so the page starts empty and only shows current data.
    """
    # (attribute, exact value) of each container whose children are replaced at
    # runtime. Value matching is on the whole attribute; use a regex flag below
    # for class attributes that hold several classes.
    targets = {
        "albums.php": [("class", "lg-masonry-grid")],
        "lovelist.php": [("id", "list_data")],
        "articles.php": [("id", "lgnewui-article-masonry")],
        "index.php": [
            ("class", "lgnewui-events-grid"),
            ("class", "lgnewui-grid lgnewui-loveday-grid"),
            ("class", "lgnewui-mosaic-grid lgnewui-mosaic-count-0"),
            ("class", "lgnewui-home-message-track"),
        ],
        "messages.php": [("id", "lgmsgCardGrid")],
    }
    token = re.compile(r"</?div\b[^>]*>", re.I)
    for filename, containers in targets.items():
        page = public_dir / filename
        if not page.is_file():
            continue
        html = page.read_text(encoding="utf-8")
        for attr, value in containers:
            # class attributes may carry additional classes; match the value as
            # one of the whitespace-separated class names, but require the whole
            # class list to equal the given string when it contains a space.
            if attr == "class" and " " not in value:
                opener = re.compile(
                    r"<div\b(?=[^>]*\bclass=[\x27\x22][^\x27\x22]*\b"
                    + re.escape(value)
                    + r"\b[^\x27\x22]*[\x27\x22])[^>]*>",
                    re.I,
                )
            else:
                opener = re.compile(
                    r"<div\b(?=[^>]*\b" + re.escape(attr) + r"=[\x27\x22]"
                    + re.escape(value) + r"[\x27\x22])[^>]*>",
                    re.I,
                )
            match = opener.search(html)
            if not match:
                continue
            # Walk div tokens to find the matching closing tag.
            depth, end = 1, None
            for tag in token.finditer(html, match.end()):
                if tag.group(0).startswith("</"):
                    depth -= 1
                    if depth == 0:
                        end = tag.start()
                        break
                elif not tag.group(0).rstrip().endswith("/>"):
                    depth += 1
            if end is not None:
                html = html[: match.end()] + html[end:]
        # 残留的 shimmer keyframes / 骨架样式没有用处，一并清掉。
        html = re.sub(
            r"<style>\s*@keyframes lg-content-shimmer\b[^<]*</style>",
            "",
            html,
            flags=re.I,
        )
        if html != page.read_text(encoding="utf-8"):
            page.write_text(html, encoding="utf-8")

    # Per-album snapshot pages (album-detail.php__code=<old>.html) bake an old
    # album's title, photos and likes into the HTML. When the current album's
    # code differs the snapshot becomes stale, so drop those files; the worker
    # falls back to album-detail.php (which the runtime renders from the API).
    live_codes = set()
    albums_file = DATA / "content" / "albums.json"
    if albums_file.is_file():
        try:
            albums_data = json.loads(albums_file.read_text(encoding="utf-8"))
            rows = albums_data.get("list", albums_data) if isinstance(albums_data, dict) else albums_data
            live_codes = {str(row.get("code") or row.get("id") or "") for row in rows if isinstance(row, dict)}
        except (ValueError, AttributeError):
            live_codes = set()
    for snapshot in public_dir.glob("album-detail.php__code=*.html"):
        match = re.search(r"__code=([^.]+)\.html$", snapshot.name)
        if match and match.group(1) not in live_codes:
            snapshot.unlink()

    # Homepage stat numbers are baked from the old site too (3/4 checklist,
    # 75% progress, 24 runtime days). Zero them so first paint shows no stale
    # numbers; homepageChecklist()/siteRuntime() fill the real values on load.
    index = public_dir / "index.php"
    if index.is_file():
        html = index.read_text(encoding="utf-8")
        html = re.sub(
            r"(<span\s+class=\"lgnewui-lovelist-completed\">)\d+(</span>)",
            r"\g<1>0\g<2>",
            html,
        )
        html = re.sub(
            r"(<span\s+class=\"lgnewui-lovelist-total\">)\d+(</span>)",
            r"\g<1>0\g<2>",
            html,
        )
        html = re.sub(
            r"(<div class=\"lgnewui-font-num lgnewui-num-huge\">\s*<span>)\d+(</span>)",
            r"\g<1>0\g<2>",
            html,
        )
        html = re.sub(
            r"(<div class=\"lgnewui-font-num lgnewui-runtime-num\">)\d+(</div>)",
            r"\g<1>0\g<2>",
            html,
        )
        html = re.sub(
            r"(class=\"lgnewui-progress__bar[^\"]*\"\s+style=\"width:\s*)\d+(\s*%\")",
            r"\g<1>0\g<2>",
            html,
        )
        index.write_text(html, encoding="utf-8")


def sync_home_alias(public_dir: Path) -> None:
    """Keep index.html (what the worker serves for `/`) identical to index.php.

    index.php is the maintained homepage template; index.html is only an alias
    so the root URL resolves. The committed alias had drifted back into a stale
    capture whose truncated `<img data-src=...` swallowed the whole
    `<section id="messages">` start tag, so the message scroller never hydrated
    until you visited another page first. Regenerating the alias from the
    template makes that drift impossible.
    """
    source = public_dir / "index.php"
    target = public_dir / "index.html"
    if not source.is_file():
        return
    # Work on bytes so the alias keeps the template's exact line endings (CRLF).
    data = source.read_bytes()
    # The alias lives at `/`, so its canonical URL points at the root.
    data = data.replace(b"https://loveylove.cn/index.php", b"https://loveylove.cn/")
    target.write_bytes(data)


def ensure_site_content_script(page: Path) -> None:
    """Insert the runtime content hydrator on every page with the shared header."""
    if not page.is_file():
        return
    try:
        html = page.read_text(encoding='utf-8')
    except UnicodeDecodeError:
        return  # Binary avatar responses can be mislabeled with an HTML suffix.
    if 'assets/js/site-content.js' in html:
        return
    marker = '<script src="/assets/js/page-index.js'
    script = '<script src="/assets/js/site-content.js"></script>\n'
    if marker in html:
        html = html.replace(marker, script + marker, 1)
    elif '</body>' in html:
        html = html.replace('</body>', script + '</body>', 1)
    else:
        return
    page.write_text(html, encoding='utf-8')


def ensure_engagement_client(public_dir: Path) -> None:
    """Stage the durable stats/album interaction client and wire its pages."""
    source = SITE / "src" / "engagement-client.js"
    target = public_dir / "assets" / "js" / "lg-engagement.js"
    if source.is_file():
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)
    if not target.is_file():
        return
    targets = [public_dir / "index.php", public_dir / "index.html", public_dir / "articles.php",
               public_dir / "albums.php", *public_dir.glob("album-detail*")]
    for page in targets:
        if not page.is_file():
            continue
        html = page.read_text(encoding="utf-8")
        marker = '<script src="/assets/js/lg-interaction.js'
        if marker in html and "assets/js/lg-engagement.js" not in html:
            pos = html.index(marker)
            end = html.find("</script>", pos)
            if end >= 0:
                end += len("</script>")
                html = html[:end] + '\n<script src="/assets/js/lg-engagement.js"></script>' + html[end:]
                page.write_text(html, encoding="utf-8")


LOCAL_MAP_CREDENTIALS = ROOT / ".map-credentials.json"
SITE_MAP_CREDENTIALS = SITE / "map-credentials.json"


def read_map_credentials_file(path: Path) -> dict[str, str]:
    """Read a JSON credential file, returning {} when absent or invalid."""
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return payload if isinstance(payload, dict) else {}


def read_local_map_credentials() -> dict[str, str]:
    """Merge the committed site config with an optional local override.

    The web-end AMap key + security code are meant to be shipped to the
    browser (they already appear in the served HTML), so they live in the
    committed site config. That keeps the map enabled in Cloudflare auto
    builds, which run without env vars. An untracked local file may override.
    """
    merged = read_map_credentials_file(SITE_MAP_CREDENTIALS)
    merged.update(read_map_credentials_file(LOCAL_MAP_CREDENTIALS))
    return merged


def inject_map_credentials(public_dir: Path) -> None:
    """Fill sanitized map placeholders from the environment, if configured."""
    local = read_local_map_credentials()
    values = {field: os.environ.get(env) or local.get(env) for field, env in MAP_FIELDS.items()}
    enabled = bool(values["amapKey"] and values["securityJsCode"])
    if not enabled:
        print("      map credentials not set; shipping with the map disabled")
        return
    for field, value in values.items():
        pattern = re.compile(r'("' + field + r'"\s*:\s*)""')
        for page in public_dir.rglob("*"):
            if not page.is_file() or page.suffix.lower() not in {".html", ".php", ".js", ".json"}:
                continue
            try:
                text = page.read_text(encoding="utf-8")
            except UnicodeDecodeError:
                continue
            if not pattern.search(text):
                continue
            page.write_text(pattern.sub(lambda m: m.group(1) + json.dumps(value), text), encoding="utf-8")
    for page in public_dir.rglob("*"):
        if not page.is_file() or page.suffix.lower() not in {".html", ".php"}:
            continue
        try:
            text = page.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        if '"mapEnabled":false' in text:
            page.write_text(text.replace('"mapEnabled":false', '"mapEnabled":true'), encoding="utf-8")
    print("      injected map credentials from the environment")


def stage_emoji_assets(public_dir: Path) -> None:
    """Stage checked-in emoji source assets into the generated site."""
    sys.path.insert(0, str(ROOT / "scripts"))
    import stage_emoji_assets as emoji_assets
    count = emoji_assets.stage_emoji_assets(public_dir)
    print(f"      staged {count} checked-in emoji images")


def bust_asset_cache(work: Path) -> str:
    """Append a content-hash build id to every versioned asset URL.

    The captured pages pin their scripts and styles to ``?wm=...&v=1.0.21`` and
    the Worker serves those URLs as ``immutable`` for a year, so a browser that
    has already loaded the old file keeps it forever even after a deploy. The
    hash is derived from the staged files, which means it only changes when the
    site content actually changes, and every page picks up the new URL at once.
    """
    digest = hashlib.sha256()
    for path in sorted(work.rglob("*")):
        if not path.is_file():
            continue
        rel = str(path.relative_to(work)).replace(os.sep, "/")
        digest.update(rel.encode("utf-8"))
        digest.update(b"\0")
        digest.update(str(path.stat().st_size).encode("ascii"))
        digest.update(b"\n")
    build_id = digest.hexdigest()[:12]
    pattern = re.compile(r"\?wm=dd89348a(?!&cb=)")
    pages = 0
    for page in work.rglob("*"):
        if not page.is_file() or page.suffix.lower() not in {".html", ".php"}:
            continue
        text = page.read_text(encoding="utf-8")
        updated = pattern.sub("?wm=dd89348a&cb=" + build_id, text)
        if updated != text:
            page.write_text(updated, encoding="utf-8")
            pages += 1
    print(f"      cache-busted {pages} html pages (cb={build_id})")
    return build_id


def stamp_assets(assets: Path, asset_index: list) -> None:
    """Drop a build stamp into every HTML page.

    Wrangler's local asset manifest can go stale and report "No files to
    upload" even after the assets directory changed, which leaves the deployed
    Worker serving an old HTML snapshot. Touching the content of each page with
    a build stamp guarantees the file hashes change on every build.
    """
    stamp = f"<!-- build:{int(time.time())} -->"
    pages = 0
    for rel in asset_index:
        if not rel.endswith((".html", ".php")):
            continue
        page = assets / rel
        if not page.is_file():
            continue
        text = page.read_text(encoding="utf-8")
        text = re.sub(r"<!-- build:\d+ -->", "", text)
        text = text.replace("</body>", stamp + "</body>", 1)
        page.write_text(text, encoding="utf-8")
        pages += 1
    print(f"      stamped {pages} html pages")


def main() -> None:
    print("1/4 Preparing build workspace ...")
    if not (SOURCE_PUBLIC / "index.html").is_file():
        raise SystemExit("site/public is missing; expected the committed site template")
    if WORK.exists():
        shutil.rmtree(WORK)
    shutil.copytree(SOURCE_PUBLIC, WORK)
    clear_public_snapshots(WORK)
    # `/` is served from index.html; regenerate it from the maintained template
    # so the root page can never drift back into a stale capture.
    sync_home_alias(WORK)

    print("2/4 Loading site/serve.py URL rewriter ...")
    sys.path.insert(0, str(SITE))
    import serve  # noqa: E402

    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    urlmap_size = sum(
        1
        for row in manifest.get("resources", [])
        if str(row.get("file", "")).startswith("public/")
    )
    print(f"      {urlmap_size} captured resources, {len(serve.SORTED_URLS)} URL aliases")

    stage_emoji_assets(WORK)
    ensure_engagement_client(WORK)
    inject_map_credentials(WORK)
    write_album_id_module()

    print("3/4 Emitting API data module ...")
    api_data = {}
    for stem in EMBEDDED_DATA_KEYS:
        path = DATA / f"{stem}.json"
        text = path.read_text(encoding="utf-8")
        try:
            # Absolute site URLs inside captured data are rewritten too.
            obj = json.loads(serve.rewrite(text))
        except (ValueError, TypeError) as exc:
            print(f"      warning: could not rewrite {path.name}: {exc}", file=sys.stderr)
            obj = json.loads(text)
        api_data[path.stem] = obj
    from static_content import apply_snapshot
    apply_snapshot(api_data)

    shared_script = WORK / 'assets' / 'js' / 'site-content.js'
    shared_script.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(SITE / 'src' / 'site-content.js', shared_script)
    # Include every public page that can be opened directly (shared header on all).
    for page in WORK.rglob('*'):
        if page.is_file() and page.suffix.lower() in {'.html', '.php'}:
            ensure_site_content_script(page)

    # 右键菜单（零依赖版）：前台整页文章与后台工作台共用同一份实现。
    context_menu_src = SITE / 'src' / 'context-menu-lite.js'
    if context_menu_src.is_file():
        shutil.copy2(context_menu_src, WORK / 'assets' / 'js' / 'context-menu-lite.js')

    admin_ui = DEPLOY / 'admin-ui'
    if admin_ui.is_dir():
        shutil.copytree(admin_ui, WORK / 'admin', dirs_exist_ok=True)
        if context_menu_src.is_file():
            shutil.copy2(context_menu_src, WORK / 'admin' / 'context-menu-lite.js')

    stamp_site_dates(WORK)
    bust_asset_cache(WORK)

    asset_index = sorted(
        str(p.relative_to(WORK)).replace(os.sep, "/")
        for p in WORK.rglob("*")
        if p.is_file()
    )
    GENERATED.parent.mkdir(parents=True, exist_ok=True)
    GENERATED.write_text(
        "// Generated by scripts/build_site.py - do not edit.\n"
        "export const API_DATA = " + js_literal(api_data) + ";\n\n"
        "// All site file paths, used for the truncated-query prefix fallback.\n"
        "export const ASSET_INDEX = " + js_literal(asset_index) + ";\n",
        encoding="utf-8",
    )
    print(f"      {len(api_data)} API responses, {len(asset_index)} assets indexed")

    print("4/4 Copying rewritten workspace to deploy/worker/assets ...")
    if ASSETS.exists():
        shutil.rmtree(ASSETS)
    ASSETS.mkdir(parents=True)
    text_ext = serve.TEXT_EXT
    copied = 0
    for src in sorted(WORK.rglob("*")):
        if not src.is_file():
            continue
        rel = src.relative_to(WORK)
        dst = ASSETS / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        # admin/ is our own authoring UI, not captured content: its absolute
        # CDN URLs must stay absolute (rewrite() would mangle the Google Fonts
        # css2 URL into /fonts.googleapis.com/index.htmlcss2?...).
        if rel.parts and rel.parts[0] == "admin":
            shutil.copy2(src, dst)
        elif src.suffix.lower() in text_ext:
            try:
                dst.write_text(serve.rewrite(src.read_text(encoding="utf-8")), encoding="utf-8")
            except UnicodeDecodeError:
                shutil.copy2(src, dst)
        else:
            shutil.copy2(src, dst)
        copied += 1

    stamp_assets(ASSETS, asset_index)

    staged = sum(1 for p in ASSETS.rglob("*") if p.is_file())
    print(f"      staged {copied} files ({staged} present)")
    if copied != len(asset_index):
        raise SystemExit(f"asset count mismatch: indexed {len(asset_index)}, copied {copied}")
    print("Done.")


if __name__ == "__main__":
    main()
