#!/usr/bin/env python3
"""Prepare everything Zola needs that it can't do on its own.

For every page in content/<creator>/<slug>.md that has `yt = "<video id>"`
in its front matter:

1. data/<creator>/<slug>.json  <- metadata (source/info/<id>.info.json)
                                  + transcript (source/subs/<id>.en*.json3)
2. static/img/<creator>/<slug>/M-SS.jpg  <- every {{ frame(t="M:SS") }} used in
   the page (and its `thumb`), cut from _work/vids/<id>.mp4. Existing images
   are kept.

It first strips source/info/ down to the fields used here (see INFO_KEYS).

Run via ./setup.sh. Safe to run any number of times.
"""
import glob
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONTENT = os.path.join(ROOT, "content")
VIDS = os.path.join(ROOT, "_work", "vids")
# The only yt-dlp metadata kept in source/info/. The rest is unused, and its
# stream and caption links contain the IP address of whoever downloaded it.
INFO_KEYS = ("id", "title", "channel", "channel_url", "webpage_url", "upload_date", "duration",
             "duration_string", "view_count", "like_count", "tags", "description", "chapters")


def secs(t):
    s = 0
    for p in t.split(":"):
        s = s * 60 + int(p)
    return s


def fmt(s):
    s = int(s)
    h, m, s = s // 3600, (s % 3600) // 60, s % 60
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def transcript(vid):
    """Transcript as ~60-second paragraphs. Prefers the original-language track."""
    path = next((p for p in (os.path.join(ROOT, "source", "subs", f"{vid}.en-orig.json3"),
                             os.path.join(ROOT, "source", "subs", f"{vid}.en.json3")) if os.path.exists(p)), None)
    if not path:
        return []
    words = []
    for e in json.load(open(path)).get("events", []):
        if "segs" not in e:
            continue
        txt = "".join(s.get("utf8", "") for s in e["segs"]).replace("\n", " ")
        words.append((e.get("tStartMs", 0) / 1000, txt if txt.strip() else " "))
    paras, cur, start = [], [], None
    for t, txt in words:
        if start is None:
            start = t
        cur.append(txt)
        if t - start >= 60:
            paras.append((start, cur))
            cur, start = [], None
    if cur:
        paras.append((start, cur))
    return [{"t": fmt(t), "s": int(t), "text": " ".join("".join(c).split())} for t, c in paras]


def write_data(creator, slug, i, text):
    up = i.get("upload_date", "")
    data = {
        "id": i["id"],
        "full_title": i["title"],
        "date": f"{up[:4]}-{up[4:6]}-{up[6:]}" if up else "",
        "duration": i.get("duration_string", ""),
        "seconds": i.get("duration") or 0,
        "views": i.get("view_count") or 0,
        "likes": i.get("like_count") or 0,
        "channel": i.get("channel", ""),
        "tags": i.get("tags") or [],
        "description": i.get("description") or "",
        "chapters": [{"t": fmt(c["start_time"]), "s": int(c["start_time"]), "title": c["title"]}
                     for c in i.get("chapters") or []],
        "shots": len(set(re.findall(r'frame\(\s*t\s*=\s*"([\d:]+)"', text))),
        "transcript": transcript(i["id"]),
    }
    os.makedirs(os.path.join(ROOT, "data", creator), exist_ok=True)
    path = os.path.join(ROOT, "data", creator, f"{slug}.json")
    new = json.dumps(data, ensure_ascii=False, indent=1)
    if not os.path.exists(path) or open(path).read() != new:
        open(path, "w").write(new)


def cut_frames(creator, slug, text, i):
    times = set(re.findall(r'frame\(\s*t\s*=\s*"([\d:]+)"', text))
    thumb = re.search(r'^thumb\s*=\s*"([\d:]+)"', text, re.M)
    if thumb:
        times.add(thumb.group(1))
    out_dir = os.path.join(ROOT, "static", "img", creator, slug)
    os.makedirs(out_dir, exist_ok=True)
    vid = os.path.join(VIDS, f"{i['id']}.mp4")
    made, problems = 0, []
    for t in sorted(times, key=secs):
        out = os.path.join(out_dir, t.replace(":", "-") + ".jpg")
        if os.path.exists(out):
            continue
        if secs(t) >= (i.get("duration") or 10**9):
            problems.append(f"{creator}/{slug}: {t} is past the end of the video ({i.get('duration_string')})")
            continue
        if not os.path.exists(vid):
            problems.append(f"{creator}/{slug}: video {vid} missing, cannot cut frame {t}")
            continue
        r = subprocess.run(["ffmpeg", "-loglevel", "error", "-ss", str(secs(t)), "-i", vid,
                            "-frames:v", "1", "-vf", "scale=1280:-2", "-q:v", "3", "-y", out])
        if r.returncode == 0 and os.path.exists(out):
            made += 1
        else:
            problems.append(f"{creator}/{slug}: ffmpeg failed for {t}")
    return made, problems


def clean_info():
    """Strip every source/info/*.json down to INFO_KEYS."""
    for path in glob.glob(os.path.join(ROOT, "source", "info", "*.json")):
        with open(path) as f:
            info = json.load(f)
        if set(info) <= set(INFO_KEYS):
            continue
        with open(path + ".part", "w") as f:
            json.dump({k: info[k] for k in INFO_KEYS if k in info}, f, ensure_ascii=False, indent=1)
        os.replace(path + ".part", path)


def main():
    clean_info()
    pages, made, problems = 0, 0, []
    for md in sorted(glob.glob(os.path.join(CONTENT, "*", "*.md"))):
        if os.path.basename(md).startswith("_"):
            continue
        text = open(md).read()
        m = re.search(r'^yt\s*=\s*"([^"]+)"', text, re.M)
        if not m:
            continue
        creator, slug = os.path.basename(os.path.dirname(md)), os.path.splitext(os.path.basename(md))[0]
        info = os.path.join(ROOT, "source", "info", f"{m.group(1)}.info.json")
        if not os.path.exists(info):
            problems.append(f"{creator}/{slug}: no metadata at {info}")
            continue
        i = json.load(open(info))
        write_data(creator, slug, i, text)
        n, p = cut_frames(creator, slug, text, i)
        pages, made, problems = pages + 1, made + n, problems + p
    if not pages:
        sys.exit("No video pages found in content/")
    print(f"update: {pages} video pages, {made} new screenshot(s)")
    for p in problems:
        print("  WARNING:", p)


if __name__ == "__main__":
    main()
