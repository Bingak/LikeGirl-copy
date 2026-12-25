"""Canonical content normalizer mirrored from deploy/worker/content-schema.js."""
from __future__ import annotations
import copy
import datetime

ROOT_KEYS = ("site", "location", "status", "moments", "albums", "photos", "messages", "events", "milestones", "commentSettings", "timeline", "articles", "loveDays")
ROOT_SHAPES = {key: ("object" if key in ("site", "location", "commentSettings") else "array") for key in ROOT_KEYS}

def normalize_content(source):
    if not isinstance(source, dict):
        raise TypeError("site-content must be an object")
    content = copy.deepcopy(source)
    site = content.get("site") if isinstance(content.get("site"), dict) else {}
    site = dict(site)
    if not site.get("copyright"):
        site["copyright"] = site.get("Copyright") or "2026 Boy & Girl 版权所有"
    site.pop("Copyright", None)
    content["site"] = site
    events = content.get("events") if isinstance(content.get("events"), list) else []
    content["events"] = []
    for row in events:
        if isinstance(row, dict):
            row = {"city": "", "location": "", "coords": [None, None], **row}
            if row.get("name") in (None, ""):
                row["name"] = row.get("eventname", "")
            row.pop("icon", None)
            if row.get("imgurl") in ("0", ""):
                row["imgurl"] = []
        content["events"].append(row)
    statuses = content.get("status") if isinstance(content.get("status"), list) else []
    content["status"] = []
    for row in statuses:
        if isinstance(row, dict):
            row = dict(row)
            row.pop("emoji", None)
        content["status"].append(row)
    photos = content.get("photos") if isinstance(content.get("photos"), list) else []
    content["photos"] = []
    for row in photos:
        if isinstance(row, dict):
            row = dict(row)
            if row.get("album_code") in (None, "") and row.get("album_id") not in (None, ""):
                row["album_code"] = row["album_id"]
            coords = row.get("coords")
            if isinstance(coords, list) and len(coords) == 2:
                row.setdefault("photo_lng", coords[0])
                row.setdefault("photo_lat", coords[1])
        content["photos"].append(row)
    messages = content.get("messages") if isinstance(content.get("messages"), list) else []
    content["messages"] = []
    for row in messages:
        if isinstance(row, dict):
            row = dict(row)
            if not row.get("timeStr") and not row.get("time_str"):
                try:
                    stamp = float(row.get("timestamp", 0))
                    if stamp > 0:
                        if stamp < 1e12: stamp *= 1000
                        row["timeStr"] = datetime.datetime.fromtimestamp(stamp / 1000, datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
                except (TypeError, ValueError, OverflowError, OSError):
                    pass
        content["messages"].append(row)
    return content
