// A still-picture video for Instagram Reels, made without ffmpeg.
//
// Instagram only adds music from its library to Reels, and Reels must be
// video. Our posts are still pictures, so this turns one or more pictures
// into a plain MP4: each picture is one full frame (H.264, uncompressed
// "PCM" blocks, so no real encoder is needed) followed by frames that just
// repeat it. Instagram re-encodes everything it receives anyway.
//
// 1080x1920 (9:16), no sound track (Instagram adds the music).
//
// glitchVideo adds a little movement in the site's glitch style: a band
// that sweeps down the picture with a colour split, and now and then a
// quick flicker of shifted strips. Only the blocks that change are sent
// in each frame, which keeps the file small (~20 MB for 15 s).

const W = 1080, H = 1920;
let FPS = 30; // set per video
const MBW = Math.ceil(W / 16), MBH = H / 16; // 68 x 120 blocks (1088 wide, cropped to 1080)

class Bits {
  buf = new Uint8Array(1024); len = 0; cur = 0; n = 0;
  grow(k: number) { if (this.len + k > this.buf.length) { const b = new Uint8Array(Math.max(this.buf.length * 2, this.len + k)); b.set(this.buf.subarray(0, this.len)); this.buf = b; } }
  u(v: number, len: number) { for (let i = len - 1; i >= 0; i--) this.bit((v >>> i) & 1); }
  bit(b: number) { this.cur = (this.cur << 1) | b; if (++this.n === 8) { this.grow(1); this.buf[this.len++] = this.cur; this.cur = 0; this.n = 0; } }
  ue(v: number) { const x = v + 1; const len = 32 - Math.clz32(x); this.u(0, len - 1); this.u(x, len); }
  se(v: number) { this.ue(v <= 0 ? -2 * v : 2 * v - 1); }
  align() { while (this.n) this.bit(0); }
  trailing() { this.bit(1); this.align(); }
  bytes(b: Uint8Array) { if (this.n) throw new Error("not aligned"); this.grow(b.length); this.buf.set(b, this.len); this.len += b.length; }
  done() { return this.buf.subarray(0, this.len); }
}

// NAL unit with emulation prevention (no 00 00 0x<=3 inside).
function nal(type: number, ref: number, rbsp: Uint8Array): Uint8Array {
  const out = new Uint8Array(rbsp.length + (rbsp.length >> 1) + 2);
  let k = 0, zeros = 0;
  out[k++] = (ref << 5) | type;
  for (let i = 0; i < rbsp.length; i++) {
    const b = rbsp[i];
    if (zeros >= 2 && b <= 3) { out[k++] = 3; zeros = 0; }
    out[k++] = b;
    zeros = b === 0 ? zeros + 1 : 0;
  }
  return out.subarray(0, k);
}

function sps(): Uint8Array {
  const b = new Bits();
  b.u(66, 8); b.u(0b01000000, 8); b.u(51, 8); // baseline (constrained), level 5.1
  b.ue(0); b.ue(4); b.ue(2); b.ue(1); b.u(0, 1); // sps id, frame_num 8 bits, poc type 2, 1 ref, no gaps
  b.ue(MBW - 1); b.ue(MBH - 1); b.u(1, 1); b.u(1, 1); // size, frames only, direct 8x8
  b.u(1, 1); b.ue(0); b.ue((MBW * 16 - W) / 2); b.ue(0); b.ue(0); // crop right edge
  b.u(1, 1); // VUI
  b.u(0, 1); b.u(0, 1); b.u(0, 1); b.u(0, 1); // aspect, overscan, signal type, chroma loc
  b.u(1, 1); b.u(1, 32); b.u(FPS * 2, 32); b.u(1, 1); // timing: 30 fps, fixed
  b.u(0, 1); b.u(0, 1); b.u(0, 1); b.u(0, 1); // no hrd, pic_struct, restrictions
  b.trailing();
  return nal(7, 3, b.done());
}

function pps(): Uint8Array {
  const b = new Bits();
  b.ue(0); b.ue(0); b.u(0, 1); b.u(0, 1); b.ue(0); b.ue(0); b.ue(0); b.u(0, 1); b.u(0, 2);
  b.se(0); b.se(0); b.se(0); b.u(1, 1); b.u(0, 1); b.u(0, 1);
  b.trailing();
  return nal(8, 3, b.done());
}

const PW = MBW * 16, CW = PW >> 1;
type Yuv = { Y: Uint8Array; U: Uint8Array; V: Uint8Array };

// RGBA (W x H) -> YUV 4:2:0 planes, 1088 wide.
function toYuv(rgba: Uint8Array): Yuv {
  const Y = new Uint8Array(PW * H), U = new Uint8Array(CW * (H / 2)), V = new Uint8Array(CW * (H / 2));
  // BT.601 limited range (integer maths); never 0, so PCM bytes can't look like a start code.
  for (let y = 0; y < H; y++) {
    const row = y * W * 4, yo = y * PW, co = (y >> 1) * CW, even = !(y & 1);
    for (let x = 0; x < PW; x++) {
      const i = row + (x < W ? x : W - 1) * 4;
      const r = rgba[i], g = rgba[i + 1], bl = rgba[i + 2];
      Y[yo + x] = ((66 * r + 129 * g + 25 * bl + 128) >> 8) + 16;
      if (even && !(x & 1)) {
        U[co + (x >> 1)] = ((-38 * r - 74 * g + 112 * bl + 128) >> 8) + 128;
        V[co + (x >> 1)] = ((112 * r - 94 * g - 18 * bl + 128) >> 8) + 128;
      }
    }
  }
  return { Y, U, V };
}

const blk = new Uint8Array(384);
function pcm(b: Bits, f: Yuv, mb: number) {
  const mx = mb % MBW, my = (mb / MBW) | 0;
  b.align();
  let k = 0;
  for (let y = 0; y < 16; y++) { const o = (my * 16 + y) * PW + mx * 16; for (let x = 0; x < 16; x++) blk[k++] = f.Y[o + x]; }
  for (const P of [f.U, f.V]) for (let y = 0; y < 8; y++) { const o = (my * 8 + y) * CW + mx * 8; for (let x = 0; x < 8; x++) blk[k++] = P[o + x]; }
  b.bytes(blk);
}

// A full picture (IDR frame of PCM blocks).
function idr(f: Yuv, idrId: number): Uint8Array {
  const b = new Bits();
  b.ue(0); b.ue(7); b.ue(0); b.u(0, 8); b.ue(idrId); // first mb, I slice, pps, frame_num 0, idr id
  b.u(0, 1); b.u(0, 1); b.se(0); b.ue(1); // ref marking, qp delta, no deblocking
  for (let mb = 0; mb < MBW * MBH; mb++) { b.ue(25); pcm(b, f, mb); } // I_PCM
  b.trailing();
  return nal(5, 3, b.done());
}

// A frame that repeats the one before it, except the listed blocks (sorted).
function update(frameNum: number, f: Yuv | null, mbs: number[]): Uint8Array {
  const b = new Bits();
  b.ue(0); b.ue(5); b.ue(0); b.u(frameNum & 255, 8); // first mb, P slice, pps, frame_num
  b.u(0, 1); b.u(0, 1); b.u(0, 1); b.se(0); b.ue(1); // no overrides, no list changes, sliding window, qp, no deblocking
  let at = 0;
  for (const mb of mbs) { b.ue(mb - at); b.ue(30); pcm(b, f!, mb); at = mb + 1; } // skips, then I_PCM in a P slice
  if (at < MBW * MBH) b.ue(MBW * MBH - at);
  b.trailing();
  return nal(1, 2, b.done());
}

const repeat = (frameNum: number) => update(frameNum, null, []);

// ---- MP4 ------------------------------------------------------------------
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number) => [(n >>> 8) & 255, n & 255];
const str = (s: string) => [...s].map((c) => c.charCodeAt(0));
function box(type: string, ...parts: (number[] | Uint8Array)[]): number[] {
  const body: number[] = [];
  for (const p of parts) for (const x of p) body.push(x);
  return [...u32(8 + body.length), ...str(type), ...body];
}
const full = (type: string, v: number, f: number, ...parts: (number[] | Uint8Array)[]) => box(type, [v, ...u32(f).slice(1)], ...parts);
const matrix = [...u32(0x10000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x10000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x40000000)];

function mp4(samples: Uint8Array[], keys: number[], s: Uint8Array, p: Uint8Array): Uint8Array {
  const n = samples.length, scale = FPS * 1000, dur = n * 1000;
  const sizes = samples.map((x) => x.length);
  const avcC = box("avcC", [1, s[1], s[2], s[3], 0xff, 0xe1, ...u16(s.length)], s, [1, ...u16(p.length)], p);
  const avc1 = box("avc1", [0, 0, 0, 0, 0, 0, ...u16(1), ...new Array(16).fill(0), ...u16(W), ...u16(H),
    ...u32(0x480000), ...u32(0x480000), ...u32(0), ...u16(1), ...new Array(32).fill(0), ...u16(24), ...u16(0xffff)], avcC);
  const build = (offset: number) => box("moov",
    full("mvhd", 0, 0, u32(0), u32(0), u32(scale), u32(dur), u32(0x10000), u16(0x100), new Array(10).fill(0), matrix, new Array(24).fill(0), u32(2)),
    box("trak",
      full("tkhd", 0, 3, u32(0), u32(0), u32(1), u32(0), u32(dur), new Array(8).fill(0), u16(0), u16(0), u16(0), u16(0), matrix, u32(W << 16), u32(H << 16)),
      box("mdia",
        full("mdhd", 0, 0, u32(0), u32(0), u32(scale), u32(dur), u16(0x55c4), u16(0)),
        full("hdlr", 0, 0, u32(0), str("vide"), new Array(12).fill(0), str("VideoHandler"), [0]),
        box("minf",
          full("vmhd", 0, 1, new Array(8).fill(0)),
          box("dinf", full("dref", 0, 0, u32(1), full("url ", 0, 1))),
          box("stbl",
            full("stsd", 0, 0, u32(1), avc1),
            full("stts", 0, 0, u32(1), u32(n), u32(1000)),
            full("stss", 0, 0, u32(keys.length), ...keys.map((k) => u32(k + 1))),
            full("stsc", 0, 0, u32(1), u32(1), u32(n), u32(1)),
            full("stsz", 0, 0, u32(0), u32(n), ...sizes.map(u32)),
            full("stco", 0, 0, u32(1), u32(offset)))))));
  const ftyp = box("ftyp", str("isom"), u32(0x200), str("isom"), str("iso2"), str("avc1"), str("mp41"));
  const moovLen = build(0).length;
  const total = sizes.reduce((a, b) => a + b, 0);
  const dataStart = ftyp.length + moovLen + 8;
  const moov = build(dataStart);
  const out = new Uint8Array(dataStart + total);
  out.set(ftyp, 0); out.set(moov, ftyp.length);
  out.set(u32(8 + total), ftyp.length + moovLen); out.set(str("mdat"), ftyp.length + moovLen + 4);
  let at = dataStart;
  for (const x of samples) { out.set(x, at); at += x.length; }
  return out;
}

// Length-prefixed sample from a NAL unit.
const sample = (u: Uint8Array) => { const o = new Uint8Array(4 + u.length); o.set(u32(u.length), 0); o.set(u, 4); return o; };

// pictures: RGBA buffers, each exactly 1080x1920. seconds: how long each shows.
export function stillVideo(pictures: Uint8Array[], seconds: number): Uint8Array {
  FPS = 30;
  const s = sps(), p = pps();
  const samples: Uint8Array[] = [], keys: number[] = [];
  pictures.forEach((rgba, i) => {
    keys.push(samples.length);
    samples.push(sample(idr(toYuv(rgba), i % 2)));
    for (let f = 1; f < Math.round(seconds * FPS); f++) samples.push(sample(repeat(f)));
  });
  return mp4(samples, keys, s, p);
}

// One picture with a little glitch movement over the rows top..top+height.
export function glitchVideo(rgba: Uint8Array, seconds: number, top: number, height: number): Uint8Array {
  FPS = 15;
  const base = toYuv(rgba);
  const cur: Yuv = { Y: base.Y.slice(), U: base.U.slice(), V: base.V.slice() };
  const r0 = Math.floor(top / 16), r1 = Math.min(MBH, Math.ceil((top + height) / 16)); // block rows of the picture
  const n = Math.round(seconds * FPS);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

  // Copy one block row from the original, shifted sideways (luma by dy, colour by dc), a bit brighter.
  const shiftRow = (row: number, dy: number, dc: number, lift: number) => {
    for (let y = row * 16; y < row * 16 + 16; y++) for (let x = 0; x < PW; x++) {
      const sx = Math.min(PW - 1, Math.max(0, x - dy));
      cur.Y[y * PW + x] = Math.min(235, base.Y[y * PW + sx] + lift);
    }
    for (let y = row * 8; y < row * 8 + 8; y++) for (let x = 0; x < CW; x++) {
      const sx = Math.min(CW - 1, Math.max(0, x - dc));
      cur.U[y * CW + x] = base.U[y * CW + sx]; cur.V[y * CW + x] = base.V[y * CW + Math.min(CW - 1, Math.max(0, x + dc))];
    }
  };
  const restoreRow = (row: number) => {
    cur.Y.set(base.Y.subarray(row * 16 * PW, (row + 1) * 16 * PW), row * 16 * PW);
    cur.U.set(base.U.subarray(row * 8 * CW, (row + 1) * 8 * CW), row * 8 * CW);
    cur.V.set(base.V.subarray(row * 8 * CW, (row + 1) * 8 * CW), row * 8 * CW);
  };

  const s = sps(), p = pps();
  const samples: Uint8Array[] = [sample(idr(base, 0))];
  let shown = new Set<number>(); // block rows currently not original
  let flicker = 0;
  for (let f = 1; f < n; f++) {
    const want = new Map<number, [number, number, number]>();
    // The sweeping band: 2 block rows, one row further down each frame.
    const span = r1 - r0 + 6, pos = r0 - 3 + (f % span);
    for (const r of [pos, pos + 1]) if (r >= r0 && r < r1) want.set(r, [10, 6, 22]);
    // A quick flicker every ~2.5 s: a few strips jump sideways for 2 frames.
    if (f % 37 === 0) flicker = 2;
    if (flicker > 0) {
      flicker--;
      for (let k = 0; k < 6; k++) {
        const r = r0 + Math.floor(rnd() * (r1 - r0));
        const d = Math.round((rnd() - 0.5) * 80);
        want.set(r, [d, Math.round(d / 2) + 4, 0]);
      }
    }
    const rows = new Set<number>([...shown, ...want.keys()]);
    for (const r of rows) { if (want.has(r)) shiftRow(r, ...want.get(r)!); else restoreRow(r); }
    const mbs: number[] = [];
    for (const r of [...rows].sort((a, b) => a - b)) for (let mx = 0; mx < MBW; mx++) mbs.push(r * MBW + mx);
    samples.push(sample(update(f, cur, mbs)));
    shown = new Set(want.keys());
  }
  return mp4(samples, [0], s, p);
}

export const REEL_W = W, REEL_H = H;
