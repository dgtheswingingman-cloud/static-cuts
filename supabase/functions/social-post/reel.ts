// A still-picture video for Instagram Reels, made without ffmpeg.
//
// Instagram only adds music from its library to Reels, and Reels must be
// video. Our posts are still pictures, so this turns one or more pictures
// into a plain MP4: each picture is one full frame (H.264, uncompressed
// "PCM" blocks, so no real encoder is needed) followed by frames that just
// repeat it. Instagram re-encodes everything it receives anyway.
//
// 1080x1920 (9:16), 30 fps, no sound track (Instagram adds the music).

const W = 1080, H = 1920, FPS = 30;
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

// RGBA (W x H) -> one IDR frame of PCM blocks.
function idr(rgba: Uint8Array, idrId: number): Uint8Array {
  const pw = MBW * 16;
  const Y = new Uint8Array(pw * H), U = new Uint8Array((pw / 2) * (H / 2)), V = new Uint8Array((pw / 2) * (H / 2));
  // BT.601 limited range (integer maths); never 0, so PCM bytes can't look like a start code.
  for (let y = 0; y < H; y++) {
    const row = y * W * 4, yo = y * pw, co = (y >> 1) * (pw >> 1), even = !(y & 1);
    for (let x = 0; x < pw; x++) {
      const i = row + (x < W ? x : W - 1) * 4;
      const r = rgba[i], g = rgba[i + 1], bl = rgba[i + 2];
      Y[yo + x] = ((66 * r + 129 * g + 25 * bl + 128) >> 8) + 16;
      if (even && !(x & 1)) {
        U[co + (x >> 1)] = ((-38 * r - 74 * g + 112 * bl + 128) >> 8) + 128;
        V[co + (x >> 1)] = ((112 * r - 94 * g - 18 * bl + 128) >> 8) + 128;
      }
    }
  }
  const b = new Bits();
  b.ue(0); b.ue(7); b.ue(0); b.u(0, 8); b.ue(idrId); // first mb, I slice, pps, frame_num 0, idr id
  b.u(0, 1); b.u(0, 1); b.se(0); b.ue(1); // ref marking, qp delta, no deblocking
  const blk = new Uint8Array(384);
  for (let my = 0; my < MBH; my++) for (let mx = 0; mx < MBW; mx++) {
    b.ue(25); b.align(); // I_PCM
    let k = 0;
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) blk[k++] = Y[(my * 16 + y) * pw + mx * 16 + x];
    for (const P of [U, V]) for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) blk[k++] = P[(my * 8 + y) * (pw / 2) + mx * 8 + x];
    b.bytes(blk);
  }
  b.trailing();
  return nal(5, 3, b.done());
}

// A frame that repeats the one before it (every block skipped).
function repeat(frameNum: number): Uint8Array {
  const b = new Bits();
  b.ue(0); b.ue(5); b.ue(0); b.u(frameNum & 255, 8); // first mb, P slice, pps, frame_num
  b.u(0, 1); b.u(0, 1); b.u(0, 1); b.se(0); b.ue(1); // no overrides, no list changes, sliding window, qp, no deblocking
  b.ue(MBW * MBH); // skip them all
  b.trailing();
  return nal(1, 2, b.done());
}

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
  const s = sps(), p = pps();
  const samples: Uint8Array[] = [], keys: number[] = [];
  pictures.forEach((rgba, i) => {
    keys.push(samples.length);
    samples.push(sample(idr(rgba, i % 2)));
    for (let f = 1; f < Math.round(seconds * FPS); f++) samples.push(sample(repeat(f)));
  });
  return mp4(samples, keys, s, p);
}

export const REEL_W = W, REEL_H = H;
