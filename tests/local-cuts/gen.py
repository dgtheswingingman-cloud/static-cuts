# Makes a fake archive (archive.json + cover images) and a fake music folder
# (folder0/) of MP3s in different states, plus expect.json.
import json, os, io, random, struct, shutil, sys
from PIL import Image
random.seed(7)
T = os.path.dirname(os.path.abspath(__file__))
N_PER = int(sys.argv[1]) if len(sys.argv) > 1 else 70
img_dir = os.path.join(T, "img"); shutil.rmtree(img_dir, ignore_errors=True); os.makedirs(img_dir)
def jpeg(color, size=300, fmt="JPEG"):
    b = io.BytesIO(); Image.new("RGB", (size, size), color).save(b, fmt); return b.getvalue()
artists = [("playboi-carti", "Playboi Carti"), ("ken-carson", "Ken Carson"), ("sematary", "Sematary")]
tracks = []
for ai, (aid, aname) in enumerate(artists):
    for i in range(N_PER):
        tid = f"{aid}-{i}"
        color = (40 + ai * 70, (i * 3) % 255, 200 - ai * 50)
        open(os.path.join(img_dir, tid + ".jpg"), "wb").write(jpeg(color))
        tracks.append(dict(id=tid, artist_id=aid, artist=aname, title=f"Song {i}" + (" (Remix)" if i % 9 == 0 else ""),
            album=f"{aname} Album {i % 4}", release_date=f"20{15 + i % 8}-0{1 + i % 9}-1{i % 9}", track_number=1 + i % 12,
            featured_artists="Destroy Lonely" if i % 7 == 0 else None, producers=None, length_sec=150 + i,
            cover=f"http://localhost:5556/img/{tid}.jpg", color=list(color), release_status="released",
            code=f"SC-{aid.replace('-', '')[:4].upper()}-{100000 + ai * 1000 + i}"))
for aid, _ in artists: open(os.path.join(img_dir, f"artist-{aid}.jpg"), "wb").write(jpeg((9, 9, 9)))
json.dump(dict(artists=[dict(id=a, name=n, image_url=f"http://localhost:5556/img/artist-{a}.jpg") for a, n in artists], tracks=tracks), open(os.path.join(T, "archive.json"), "w"))

# ---- MP3 writing
def syncsafe(n): return bytes([(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127])
def tframe(fid, text, v):
    body = b"\x03" + text.encode() if v == 4 else b"\x01" + "﻿".encode("utf-16-le") + text.encode("utf-16-le")
    return frame(fid, body, v)
def frame(fid, body, v):
    size = syncsafe(len(body)) if v == 4 else struct.pack(">I", len(body))
    return fid.encode() + size + b"\x00\x00" + body
def apic(data, mime, v): return frame("APIC", b"\x00" + mime.encode() + b"\x00\x03\x00" + data, v)
def id3(frames, v): body = b"".join(frames); return b"ID3" + bytes([v, 0, 0]) + syncsafe(len(body)) + body
def id3v22(title, artist, pic):
    def f(fid, body): return fid.encode() + len(body).to_bytes(3, "big") + body
    body = f("TT2", b"\x00" + title.encode()) + f("TP1", b"\x00" + artist.encode()) + f("PIC", b"\x00JPG\x03\x00" + pic)
    return b"ID3" + bytes([2, 0, 0]) + syncsafe(len(body)) + body
def mpeg(seconds=4):
    fr = b"\xff\xfb\x90\x64" + bytes(414)  # 128kbps 44.1k frame = 418 bytes
    return fr * int(seconds * 38.28)

folder = os.path.join(T, "folder0"); shutil.rmtree(folder, ignore_errors=True); os.makedirs(folder)
expect = {}
def put(rel, data, kind, **e):
    p = os.path.join(folder, rel); os.makedirs(os.path.dirname(p), exist_ok=True); open(p, "wb").write(data)
    expect[rel] = dict(kind=kind, **e)
kinds = ["messy", "owncover", "v22", "offsite_nocover", "offsite_cover", "notags", "wrongalbum_v23"]
n = 0
for t in tracks:
    k = kinds[n % len(kinds)]; n += 1
    a, title = t["artist"], t["title"]
    sub = a.replace(" ", "")
    if k == "messy":
        put(f"{sub}/{title.lower()} [CDQ].mp3", id3([tframe("TIT2", title.lower(), 3), tframe("TPE1", a + " & Someone", 3)], 3) + mpeg(), k, track=t["id"])
    elif k == "owncover":
        put(f"{sub}/{a} - {title}.mp3", id3([tframe("TIT2", title, 4), tframe("TPE1", a, 4), tframe("TALB", "Wrong Album", 4), apic(jpeg((0, 255, 0)), "image/jpeg", 4)], 4) + mpeg(), k, track=t["id"], own=[0, 255, 0])
    elif k == "v22":
        put(f"{sub}/old {title}.mp3", id3v22(title, a, jpeg((255, 0, 255))) + mpeg(), k, track=t["id"], own=[255, 0, 255])
    elif k == "wrongalbum_v23":
        put(f"{sub}/{title}.mp3", id3([tframe("TIT2", title, 3), tframe("TPE1", a, 3), tframe("TALB", "Nope", 3), apic(jpeg((0, 0, 255), fmt="PNG"), "image/png", 3)], 3) + mpeg(), k, track=t["id"], own=[0, 0, 255])
    elif k == "notags":
        put(f"Downloads/{a} - {title}.mp3", mpeg(), k, track=t["id"])
    elif k == "offsite_nocover":
        put(f"Other/Random Guy {n}.mp3", id3([tframe("TIT2", f"Unknown Tune {n}", 3), tframe("TPE1", f"Random Guy {n}", 3)], 3) + mpeg(), k, title=f"Unknown Tune {n}", artist=f"Random Guy {n}")
    elif k == "offsite_cover":
        put(f"Other/Covered {n}.mp3", id3([tframe("TIT2", f"Covered Tune {n}", 3), tframe("TPE1", f"Nobody {n}", 3), apic(jpeg((255, 255, 0)), "image/jpeg", 3)], 3) + mpeg(), k, untouched=True)
# FLAC: a few songs, messy comments, one with its own picture.
def flac(comments, pic=None):
    si = struct.pack(">HH", 4096, 4096) + b"\x00\x00\x00" * 2 + bytes([0x0A, 0xC4, 0x42, 0xF0]) + struct.pack(">I", 44100 * 4) + bytes(16)
    vc = struct.pack("<I", 4) + b"test" + struct.pack("<I", len(comments)) + b"".join(struct.pack("<I", len(c.encode())) + c.encode() for c in comments)
    blocks = [(0, si), (4, vc)]
    if pic: blocks.append((6, struct.pack(">II", 3, 10) + b"image/jpeg" + struct.pack(">I", 0) + bytes(16) + struct.pack(">I", len(pic)) + pic))
    out = b"fLaC"
    for i, (t, d) in enumerate(blocks): out += bytes([t | (0x80 if i == len(blocks) - 1 else 0)]) + len(d).to_bytes(3, "big") + d
    return out + b"\xff\xf8" + bytes(20000)
for i, t in enumerate(tracks[:12]):
    a, title = t["artist"], t["title"]
    if i % 3 == 0: put(f"FLAC/{title}.flac", flac([f"TITLE={title}", f"ARTIST={a}", "ALBUM=x"], jpeg((0, 255, 0))), "flac_own", track=t["id"], own=[0, 255, 0], fmt="flac")
    else: put(f"FLAC/{a} - {title.lower()}.flac", flac([f"TITLE={title.lower()}", f"ARTIST={a} x Someone"]), "flac_messy", track=t["id"], fmt="flac")
json.dump(expect, open(os.path.join(T, "expect.json"), "w"), indent=0)
print(len(expect), "files,", len(tracks), "archive songs")
