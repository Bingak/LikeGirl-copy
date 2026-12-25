#!/usr/bin/env python3
"""Copy the checked-in emoji catalog and images into a generated site tree."""
from __future__ import annotations
import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "assets" / "emoji"


def stage_emoji_assets(public_dir: Path) -> int:
    manifest_path = SOURCE / "emoji.json"
    images = SOURCE / "images"
    if not manifest_path.is_file() or not images.is_dir():
        raise SystemExit("emoji assets missing: expected assets/emoji/emoji.json and assets/emoji/images/")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if not isinstance(manifest, dict) or not manifest:
        raise SystemExit("invalid emoji catalog: expected a non-empty object")
    referenced: set[str] = set()
    for category in manifest.values():
        if not isinstance(category, dict):
            continue
        for item in category.get("container", []):
            if isinstance(item, dict) and isinstance(item.get("icon"), str):
                icon = item["icon"].replace(chr(92), "/").lstrip("/")
                if ".." in Path(icon).parts:
                    raise SystemExit(f"invalid emoji asset path: {icon}")
                referenced.add(icon)
    missing = sorted(icon for icon in referenced if not (images / icon).is_file())
    if missing:
        raise SystemExit(f"emoji assets missing {len(missing)} referenced files: {missing[:3]}")
    (public_dir / "OwO").mkdir(parents=True, exist_ok=True)
    shutil.copy2(manifest_path, public_dir / "OwO" / "emoji.json")
    shutil.copytree(images, public_dir / "OwO" / "images", dirs_exist_ok=True)
    return len(referenced)
