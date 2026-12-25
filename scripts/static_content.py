"""Project the committed canonical content into legacy API response shapes.

This module has no runtime dependencies beyond the Python standard library and
never opens a database or makes a network request.

The canonical inputs are the thirteen section files under site/data/content/.
``apply_snapshot`` still accepts one complete legacy snapshot JSON for isolated
caller tests, but the repository no longer ships a second top-level snapshot.
"""
from __future__ import annotations

import copy
import html
import json
import re
from pathlib import Path
from content_schema import normalize_content

CONTRACT_FIELDS = (
    "site", "location", "status", "moments", "albums", "photos", "messages",
    "events", "milestones", "commentSettings", "timeline", "articles", "loveDays",
)


SNAPSHOT_PATH = Path(__file__).resolve().parents[1] / "site" / "data" / "content"
# Public fields carried by the committed content snapshot.
SITE_FIELDS = {
    "title", "name", "subtitle", "description", "keywords", "url", "domain",
    "logo", "favicon", "avatar", "boy", "girl", "loveStart", "love_start",
    "anniversary", "theme", "background", "copyright", "Copyright", "card1", "card2", "card3", "deci1", "deci2", "deci3", "icp", "beian",
    "startTime", "start_time", "startTimeStr", "language", "author", "version",
    "siteStartTime", "startDate",
}



def _merge_love_days(content):
    """Collapse the retired ``milestones`` collection into ``loveDays``.

    The editor now keeps one anniversary collection. Old snapshots may still contain
    both arrays: copy every milestone that is not already represented by a love day,
    and carry the map/relationship fields over. Birthdays recorded in both collections
    are merged into one annual entry.
    """
    love_days = [_canonical_love_day(row) for row in _list(content.get("loveDays"))]
    for milestone in _list(content.get("milestones")):
        row = _canonical_love_day(milestone)
        match = None
        for existing in love_days:
            if _same_anniversary(existing, row):
                match = existing
                break
        if match is None:
            love_days.append(row)
            continue
        for key in ("desc", "note", "done", "annual", "city", "coords"):
            if not match.get(key) and row.get(key):
                match[key] = row[key]
    for index, row in enumerate(love_days):
        if not row.get("id"):
            row["id"] = index + 1
    return love_days


def _canonical_love_day(row):
    source = row if isinstance(row, dict) else {}
    date = source.get("date", "")
    return {
        "id": source.get("id") or 0,
        "title": source.get("title") or source.get("name") or "",
        "date": date,
        "desc": source.get("desc") or source.get("note") or source.get("description") or "",
        "note": source.get("note") or source.get("desc") or source.get("description") or "",
        "annual": bool(source.get("annual", "每年" in str(source.get("desc", "")))),
        "done": bool(source.get("done", True)),
        "city": source.get("city") or "",
        "coords": _coords(source),
    }


def _same_anniversary(a, b):
    if not a or not b:
        return False
    if str(a.get("title") or "").strip() and str(a.get("title") or "").strip() == str(b.get("title") or "").strip():
        return True
    da, db = str(a.get("date") or ""), str(b.get("date") or "")
    if da and da == db:
        return True
    for left, right in ((a, b), (b, a)):
        text = f"{left.get('title','')} {left.get('note','')} {left.get('desc','')}".lower()
        date = str(right.get("date") or "")
        if date and ("月" in text or "-" in text) and date[5:7] and date[5:7].lstrip("0") in text:
            return True
    return False


def _canonical_album_code(value, albums, index):
    """Resolve an album reference that may be a code, title, name or legacy index."""
    text = str(value or "").strip()
    if not text:
        return ""
    for album in albums:
        if str(album.get("code", album.get("id", ""))) == text:
            return str(album.get("code", album.get("id", "")))
    for album in albums:
        if str(album.get("title") or album.get("name") or "").strip() == text:
            return str(album.get("code", album.get("id", "")))
    if text.isdigit():
        position = int(text)
        if 1 <= position <= len(albums):
            return str(albums[position - 1].get("code", albums[position - 1].get("id", "")))
    if len(albums) == 1:
        return str(albums[0].get("code", albums[0].get("id", "")))
    return ""


def _repair_photo_albums(albums, photos):
    """Return photos whose album_code always references a real albums[].code."""
    repaired = []
    for photo in photos:
        row = copy.deepcopy(photo)
        resolved = _canonical_album_code(row.get("album_code", row.get("album_id", "")), albums, 0)
        row["album_code"] = resolved
        row.pop("album_id", None)
        repaired.append(row)
    return repaired


def _json_value(value):
    if isinstance(value, str):
        try:
            return json.loads(value)
        except (ValueError, TypeError):
            return value
    return value


def _list(value):
    value = _json_value(value)
    if isinstance(value, list):
        return value
    if isinstance(value, dict):
        # tolerate legacy wrappers without losing singleton records
        for key in ("data", "items", "albums", "events", "messages", "moments", "milestones", "photos"):
            if key in value:
                return _list(value[key])
    return []


def _strip_html(value):
    """Remove markup from arbitrary snapshot textHtml; never trust authored HTML."""
    if not isinstance(value, str):
        return value
    value = re.sub(r"(?is)<(script|style|iframe|object|svg|math)[^>]*>.*?</(script|style|iframe|object|svg|math)[ ]*>", "", value)
    value = re.sub(r"(?is)<[^>]*>", "", value)
    return html.unescape(value)


def _sanitize(value):
    if isinstance(value, dict):
        return {k: (html.escape(_strip_html(v)) if k.lower() == "texthtml" and isinstance(v, str) else _sanitize(v)) for k, v in value.items()}
    if isinstance(value, list):
        return [_sanitize(v) for v in value]
    return value


def _coords(row):
    coords = row.get("coords")
    if isinstance(coords, str):
        coords = _json_value(coords)
    if coords is None and row.get("lng") is not None and row.get("lat") is not None:
        coords = [row["lng"], row["lat"]]
    return coords


def _message(row):
    msg = copy.deepcopy(row)
    msg.setdefault("text", "")
    if msg.get("isAnon") or msg.get("is_anon"):
        msg["name"], msg["avatar"] = "匿名", ""
    msg.setdefault("name", "")
    msg.setdefault("avatar", "")
    msg.setdefault("timeStr", msg.get("time_str", ""))
    msg.setdefault("timestamp", 0)
    msg.setdefault("like_count", 0)
    msg.setdefault("isAnon", bool(msg.get("is_anon", False)))
    msg.setdefault("parent_id", None)
    msg.setdefault("reply_to_id", None)
    msg.setdefault("badge", {"type": "", "level": 0, "label": ""})
    msg.setdefault("replyCount", 0)
    msg = _sanitize(msg)
    msg["textHtml"] = html.escape(str(msg["text"])).replace("\n", "<br>")
    return msg


def apply_snapshot(api_data):
    """Mutate an API-data dictionary from the committed canonical content.

    Adds ``site-content`` using the contract consumed by site-content.js and
    rebuilds the map/*, timeline, moments and message projections. The remaining
    runtime entries are the embedded chat/quote inputs, handled by the caller.
    """
    snapshot_path = Path(SNAPSHOT_PATH)
    if snapshot_path.is_dir():
        missing = [field for field in CONTRACT_FIELDS if not (snapshot_path / f"{field}.json").is_file()]
        if missing:
            raise ValueError(f"site content directory is missing section files: {', '.join(missing)}")
        raw = {
            field: json.loads((snapshot_path / f"{field}.json").read_text(encoding="utf-8"))
            for field in CONTRACT_FIELDS
        }
    else:
        # Legacy mode: a single snapshot JSON file (used by older tests/callers).
        raw = json.loads(snapshot_path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict) or any(key not in raw for key in CONTRACT_FIELDS):
        raise ValueError("site content must contain every contract field")
    content = normalize_content(raw)
    site = content["site"]
    if not site.get("copyright"):
        site["copyright"] = site.get("Copyright") or "2026 Boy & Girl 版权所有"
    site.pop("Copyright", None)
    content["site"] = {k: v for k, v in site.items() if k in SITE_FIELDS}
    content["location"] = _location(content)
    content["status"] = _list(content["status"])
    content["moments"] = _list(content["moments"])
    content["albums"] = _list(content["albums"])
    content["events"] = _list(content["events"])
    # Retired collection: milestones are folded into loveDays (one anniversary list).
    # Keep the legacy key for contract compatibility, but make it a projection of the merged data.
    content["loveDays"] = _merge_love_days(content)
    content["milestones"] = [{k: v for k, v in day.items() if k in ("id", "title", "date", "desc", "done", "annual", "city", "coords")} for day in content["loveDays"]]
    content["albums"] = [dict(a, photoCount=sum(1 for p in _list(content["photos"]) if str(p.get("album_code", p.get("album_id", a.get("code", a.get("id", ""))))) == str(a.get("code", a.get("id", "")))), count=sum(1 for p in _list(content["photos"]) if str(p.get("album_code", p.get("album_id", a.get("code", a.get("id", ""))))) == str(a.get("code", a.get("id", ""))))) for a in content["albums"]]
    # Preserve authored fields while projecting map-consumed coordinates and aliases.
    content["moments"] = [{**m, "coords": _coords(m)} for m in content["moments"]]
    content["events"] = [{**e, "name": e.get("name", e.get("eventname", "")), "done": bool(e.get("done", False)), "coords": _coords(e)} for e in content["events"]]
    content["milestones"] = [{**m, "done": bool(m.get("done", True)), "coords": _coords(m)} for m in content["milestones"]]
    content["loveDays"] = [{**d, "done": bool(d.get("done", True)), "coords": _coords(d)} for d in content["loveDays"]]
    approved = [_message(m) for m in _list(content["messages"]) if not m.get("pending")]
    replies_by_parent = {}
    for message in approved:
        if message["parent_id"] is not None:
            replies_by_parent.setdefault(str(message["parent_id"]), []).append(message)
    messages = [m for m in approved if m["parent_id"] is None]
    messages.sort(key=lambda m: str(m["timestamp"]).zfill(16), reverse=True)
    for message in messages:
        message["replyCount"] = len(replies_by_parent.get(str(message.get("id")), []))
    for message in approved:
        message["replyCount"] = len(replies_by_parent.get(str(message.get("id")), []))
    # Keep the homepage preview compact; the dedicated board must retain all messages and replies.
    board_messages = _sanitize(copy.deepcopy(approved))
    content["messages"] = messages[:8]
    content["commentSettings"] = {k: v for k, v in (content["commentSettings"] or {}).items()
                                  if k in ("enableComments", "requireModeration", "notification")}
    chat_data = _chat(_embedded_chat())
    content["timeline"] = _list(content["timeline"])
    photos = _repair_photo_albums(content["albums"], _list(content["photos"]))
    content["photos"] = photos
    content["albums"] = [dict(a, photoCount=sum(1 for p in photos if str(p.get("album_code", "")) == str(a.get("code", a.get("id", "")))), count=sum(1 for p in photos if str(p.get("album_code", "")) == str(a.get("code", a.get("id", ""))))) for a in content["albums"]]
    content.pop("chat", None)
    content = _sanitize(content)
    api_data["site-content"] = content

    albums = [_map_album(a, photos) for a in content["albums"]]
    events = [_map_event(e) for e in content["events"]]
    moments = content["moments"]
    milestones = [dict(day, name=day.get("title", "")) for day in content["loveDays"]]
    map_messages = [{**m, "coords": _coords(m)} for m in messages]
    # The map's message mode also renders one card per location-bearing message.
    # 地图「留言模式」只展示留言，不再混入已下线的足迹板块。
    map_footprints = [{**p, "coords": _coords(p)} for p in map_messages]
    map_config = {"title": content["site"].get("title", "LOVE NEST"), "version": "2.2.10", "enabled": True, "provider": "amap", "apiKey": ""}
    lovers = content["location"].get("lovers", [])
    start_date = content["site"].get("startTime") or content["site"].get("siteStartTime") or ""
    map_modules = {
        "map_config": map_config,
        "map_albums": {"albums": albums}, "map_events": {"events": events},
        "map_messages": {"messages": map_messages}, "map_moments": {"moments": moments},
        "map_milestones": {"milestones": milestones},
        "map_lovers": {"lovers": lovers, "loveStartDate": start_date, "milestones": milestones},
        "map_footprints": {"footprints": map_footprints},
        "timeline": {"code": 200, "data": content["timeline"]},
        "moments": moments,
        "chat-data": chat_data,
        "messages-list-all": {"code": 200, "msg": "查询成功", "data": {"items": board_messages, "pagination": {"page": 1, "limit": max(50, len(board_messages)), "total": len(board_messages), "has_more": False}}},
    }
    for key, value in map_modules.items():
        projected = _sanitize(copy.deepcopy(value))
        if key == "messages-list-all":
            items = projected["data"]["items"]
            projected["data"]["pagination"]["total"] = len(items)
            projected["data"]["pagination"]["has_more"] = False
        api_data[key] = projected
    # Worker keys exactly match deploy/worker/index.js (map_all is a query module, not a key).
    api_data["map_all"] = {"config": map_config, "lovers": lovers, "loveStartDate": start_date,
                           "milestones": milestones, "footprints": map_modules["map_footprints"]["footprints"],
                           "events": events, "albums": albums, "messages": map_messages, "moments": moments}
    api_data["map_footprints"] = map_modules["map_footprints"]
    # Worker resolves photo-list keys as photos_<code>_p<page> and map_album_photos_<code>.
    for album in content["albums"]:
        code = str(album.get("code", album.get("id", "")))
        detail_photos = [_detail_photo(p, i) for i, p in enumerate(photos) if str(p.get("album_code", p.get("album_id", code))) == code]
        detail = _photo_list(album, detail_photos)
        api_data[f"photos_{code}_p1"] = detail
        api_data[f"map_album_photos_{code}"] = {"photos":[{"id":p["id"],"url":p["photo_url"],"thumb":p["photo_thumb"],"date":p["photo_date"],"location":p["photo_location"],"coords":_coords(p),"isVideo":p["isVideo"],"photo_type":p["photo_type"],"VideoCover":p["VideoCover"]} for p in detail_photos],"code":code}
    # Reply endpoint captures are separate per parent id; static content has no private replies.
    for msg in messages:
        if msg.get("parent_id") is None:
            replies = replies_by_parent.get(str(msg.get('id')), [])
            api_data[f"replies_{msg.get('id')}"] = {"code":200,"msg":"查询成功","data":{"parent":msg,"replies":replies,"count":len(replies)}}
    return api_data


def _location(content):
    loc = copy.deepcopy(content.get("location") or {})
    for person in ("boy", "girl"):
        loc.setdefault(person, {})
    b, g = loc["boy"], loc["girl"]
    a, c = _coords(b), _coords(g)
    dist = None
    def _usable(coords):
        return (isinstance(coords, (list, tuple)) and len(coords) == 2
                and all(v is not None and v != "" for v in coords)
                and all(isinstance(v, (int, float, str)) for v in coords))
    if _usable(a) and _usable(c):
        import math
        try:
            lat1, lat2 = math.radians(float(a[1])), math.radians(float(c[1]))
            dlat, dlon = lat2-lat1, math.radians(float(c[0])-float(a[0]))
            x = math.sin(dlat/2)**2 + math.cos(lat1)*math.cos(lat2)*math.sin(dlon/2)**2
            dist = round(6371 * 2 * math.atan2(math.sqrt(x), math.sqrt(1-x)), 1)
        except (TypeError, ValueError, OverflowError):
            dist = None
    items = []
    for p in (b, g):
        if _usable(p.get("coords")):
            items.append({"name":p.get("name", ""), "label":p.get("label", p.get("city", "")), "coords":p["coords"], "avatar":p.get("avatar", "")})
    loc["distanceKm"] = dist
    # 与 worker 投影保持一致：第 0 位是男生（左侧「我」），第 1 位是女生（右侧「TA」）。
    loc["lovers"] = list(items)
    return loc


EMBEDDED_CHAT_PATH = Path(__file__).resolve().parents[1] / "site" / "data" / "chat-data.json"


def _embedded_chat():
    """聊天记录是站点内置内容（随站点一起发布），不属于可编辑内容库。"""
    path = Path(EMBEDDED_CHAT_PATH)
    if not path.is_file():
        return {"status": "success", "data": {"id": 1, "settings": {}, "dialogues": []}}
    return json.loads(path.read_text(encoding="utf-8"))


def _chat(value):
    chat = copy.deepcopy(value or {"status":"success", "data":{}})
    if "data" not in chat:
        chat = {"status":"success", "data":{"id":1,"settings":{},"dialogues":_list(chat)}}
    chat["data"].setdefault("id", 1)
    chat["data"].setdefault("settings", {})
    chat["data"]["dialogues"] = _list(chat["data"].get("dialogues"))
    return _sanitize(chat)


def _map_album(a, photos):
    code = str(a.get("code", a.get("id", "")))
    count = sum(1 for p in photos if str(p.get("album_code", p.get("album_id", code))) == code)
    return {"name":a.get("title", a.get("name", "")), "city":a.get("city", a.get("location", "")),
            "coords":_coords(a), "image":a.get("image", a.get("cover", "")),
            "thumb":a.get("thumb", a.get("cover", "")), "date":a.get("date", ""),
            "desc":a.get("description", a.get("desc", "")), "code":code, "count":count, "photoCount":count}


def _map_event(e):
    return {"id":e.get("id", 0), "name":e.get("name", e.get("eventname", "")), "done":bool(e.get("done", False)),
            "date":e.get("date", ""), "city":e.get("city", ""), "image":e.get("image", ""),
            "thumb":e.get("thumb", ""), "coords":_coords(e), "icon":e.get("icon", 0), "imgurl":e.get("imgurl", "")}


VIDEO_EXT = re.compile(r"\.(mp4|m4v|mov|webm|ogv|ogg|avi|mkv|3gp)$", re.I)
IMAGE_EXT = re.compile(r"\.(jpe?g|png|gif|webp|bmp|avif|heic|heif)$", re.I)


def _clean_path(value):
    return str(value or "").split("?", 1)[0].split("#", 1)[0]


def _is_video_url(value):
    return bool(VIDEO_EXT.search(_clean_path(value)))


def _is_image_url(value):
    return bool(IMAGE_EXT.search(_clean_path(value)))


def _photo_is_video(p):
    flag = p.get("isVideo", p.get("is_video", p.get("photo_type", p.get("type"))))
    if flag is True or flag == 1 or flag == "1" or str(flag).lower() == "video":
        return True
    return any(_is_video_url(p.get(key)) for key in ("photo_url", "video_url", "url", "mediaUrl", "photo_thumb"))


def _photo_video_url(p):
    for key in ("photo_url", "video_url", "url", "mediaUrl"):
        if p.get(key):
            return p.get(key)
    return p.get("photo_thumb") if _is_video_url(p.get("photo_thumb")) else ""


def _photo_cover(p):
    candidates = [p.get("VideoCover"), p.get("video_cover"), p.get("thumbUrl"), p.get("thumb"), p.get("photo_thumb")]
    for url in candidates:
        if url and _is_image_url(url):
            return url
    for url in candidates:
        if url and not _is_video_url(url):
            return url
    return ""


def _detail_photo(p, index):
    video = _photo_is_video(p)
    url = _photo_video_url(p) or p.get("photo_url") or p.get("url") or ""
    cover = _photo_cover(p) if video else ""
    return {"id":p.get("id", index+1), "photo_text":p.get("photo_text", p.get("title", "")),
            "photo_url":url, "photo_thumb":p.get("photo_thumb", p.get("thumb", p.get("url", ""))),
            "photo_date":p.get("photo_date", p.get("date", "")), "photo_location":p.get("photo_location", p.get("location", "")),
            "isVideo":video, "photo_type":1 if video else 0, "VideoCover":cover, "video_cover":cover, "thumbUrl":cover,
            "photo_lat":p.get("photo_lat"), "photo_lng":p.get("photo_lng")}


def _photo_list(album, photos):
    videos = sum(bool(p["isVideo"]) for p in photos)
    total = len(photos)
    return {"code":200,"msg":"ok","data":{"album":{"title":album.get("title", album.get("name", "")),
            "date":album.get("date", ""),"location":album.get("location", ""),"desc":album.get("description", album.get("desc", "")),
            "cover":album.get("cover", ""),"author":album.get("author", "Boy")},"photos":photos,
            "counts":{"total":total,"image":total-videos,"video":videos},
            "pagination":{"page":1,"per_page":max(20,total),"total":total,"total_pages":1,"has_more":False}}}
