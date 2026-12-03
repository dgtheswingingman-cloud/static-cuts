# Independent check of every file in out/ (its own ID3 reader + PIL).
import os, io, json, sys
from PIL import Image
T = os.path.dirname(os.path.abspath(__file__))
arch = {t["id"]: t for t in json.load(open(os.path.join(T, "archive.json")))["tracks"]}
expect = json.load(open(os.path.join(T, "expect.json")))
def ss(b): return (b[0] << 21) | (b[1] << 14) | (b[2] << 7) | b[3]
def text(body):
    e, d = body[0], body[1:]
    if e == 1: return d.decode("utf-16").rstrip("\x00")
    if e == 2: return d.decode("utf-16-be").rstrip("\x00")
    return d.decode("utf-8" if e == 3 else "latin-1").rstrip("\x00")
def readflac(b):
    out = {"pics": []}; p = 4
    while p + 4 <= len(b):
        last, t, n = b[p] & 0x80, b[p] & 0x7f, int.from_bytes(b[p + 1:p + 4], "big"); d = b[p + 4:p + 4 + n]; p += 4 + n
        if t == 4:
            q = 4 + int.from_bytes(d[:4], "little"); c = int.from_bytes(d[q:q + 4], "little"); q += 4
            for _ in range(c):
                l = int.from_bytes(d[q:q + 4], "little"); k, _, v = d[q + 4:q + 4 + l].decode().partition("="); q += 4 + l
                m = {"TITLE": "TIT2", "ARTIST": "TPE1", "ALBUM": "TALB", "STATICCUTS": "TXXX:STATICCUTS"}.get(k.upper())
                if m: out[m] = v
        if t == 6:
            q = 4; ml = int.from_bytes(d[q:q + 4], "big"); q += 4 + ml; dl = int.from_bytes(d[q:q + 4], "big"); q += 4 + dl + 16
            ln = int.from_bytes(d[q:q + 4], "big"); out["pics"].append(d[q + 4:q + 4 + ln])
        if last: break
    return out
def read(b):
    if b[:4] == b"fLaC": return readflac(b)
    out = {"pics": []}
    if b[:3] != b"ID3": return out
    v, size = b[3], ss(b[6:10]); tag = b[10:10 + size]; i = 0
    if v == 2:
        while i + 6 <= len(tag):
            fid = tag[i:i + 3].decode("latin-1"); n = int.from_bytes(tag[i + 3:i + 6], "big")
            if not fid.isalnum() or n <= 0: break
            body = tag[i + 6:i + 6 + n]; i += 6 + n
            m = {"TT2": "TIT2", "TP1": "TPE1", "TAL": "TALB"}.get(fid)
            if m: out[m] = text(body)
            if fid == "PIC": j = body.index(b"\x00", 5) + 1; out["pics"].append(body[j:])
        out["v"] = 2; return out
    while i + 10 <= len(tag):
        fid = tag[i:i + 4].decode("latin-1")
        if not fid.strip("\x00") or not fid.isalnum(): break
        n = ss(tag[i + 4:i + 8]) if v == 4 else int.from_bytes(tag[i + 4:i + 8], "big")
        body = tag[i + 10:i + 10 + n]; i += 10 + n
        if fid.startswith("T") and fid != "TXXX": out[fid] = text(body)
        elif fid == "TXXX":
            t = text(body); parts = t.split("\x00"); out["TXXX:" + parts[0].strip("﻿")] = parts[-1]
        elif fid == "APIC":
            j = body.index(b"\x00", 1); j += 2
            if body[0] in (1, 2):
                while body[j:j + 2] != b"\x00\x00": j += 2
                j += 2
            else: j = body.index(b"\x00", j) + 1
            out["pics"].append(body[j:])
    out["v"] = v
    return out
problems, counts = [], {}
files = {}
for root, _, fs in os.walk(os.path.join(T, "out")):
    for f in fs:
        p = os.path.join(root, f); files[os.path.relpath(p, os.path.join(T, "out")).replace(os.sep, "/")] = open(p, "rb").read()
audio = {r: b for r, b in files.items() if r.endswith((".mp3", ".flac"))}
def colour(pic):
    im = Image.open(io.BytesIO(pic)).convert("RGB"); return im.resize((1, 1)).getpixel((0, 0)), im.size
seen_tracks = {}
for r, b in audio.items():
    t = read(b)
    if not t["pics"]: problems.append(f"NO COVER: {r}"); continue
    try: c, sz = colour(t["pics"][0])
    except Exception as e: problems.append(f"BROKEN COVER: {r} {e}"); continue
    if len(t["pics"]) > 1: problems.append(f"{len(t['pics'])} covers: {r}")
    code = t.get("TXXX:STATICCUTS")
    tid = next((k for k, a in arch.items() if a["code"] == code), None)
    if tid: seen_tracks.setdefault(tid, []).append(r)
    counts["with code"] = counts.get("with code", 0) + bool(tid)
# every on-site song in expect must end with its code + archive details; own covers kept
for rel, e in expect.items():
    if "track" in e:
        rs = [r for r in seen_tracks.get(e["track"], []) if r.endswith(".flac") == (e.get("fmt") == "flac")]
        if not rs: problems.append(f"NOT FIXED ({e['kind']}): {rel}"); continue
        t = read(audio[rs[0]]); a = arch[e["track"]]
        if t.get("TPE1") != a["artist"]: problems.append(f"artist {t.get('TPE1')!r} != {a['artist']!r}: {rs[0]}")
        if not (t.get("TIT2") or "").startswith(a["title"]): problems.append(f"title {t.get('TIT2')!r} vs {a['title']!r}: {rs[0]}")
        if t.get("TALB") != a["album"]: problems.append(f"album {t.get('TALB')!r} != {a['album']!r}: {rs[0]}")
        c, _ = colour(t["pics"][0])
        want = e.get("own") or a["color"]
        if max(abs(c[i] - want[i]) for i in range(3)) > 12: problems.append(f"cover colour {c} want {want} ({e['kind']}): {rs[0]}")
    elif e["kind"] == "offsite_nocover":
        m = [r for r, b in audio.items() if read(b).get("TIT2") == e["title"]]
        if not m: problems.append(f"offsite song lost/renamed title: {rel}")
        elif read(audio[m[0]]).get("TPE1") != e["artist"]: problems.append(f"offsite artist changed: {m[0]}")
    elif e.get("untouched"):
        src = open(os.path.join(T, "folder0", rel), "rb").read()
        if files.get(rel) != src: problems.append(f"should be untouched: {rel}")
dups = [r for r in audio if " (2)" in r]
print(json.dumps({"audio files": len(audio), "expected": len(expect), **counts, "dupe-named": len(dups), "problems": len(problems)}))
for p in problems[:40]: print(" -", p)
sys.exit(1 if problems or len(audio) != len(expect) else 0)
