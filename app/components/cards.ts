// Share pictures (1080 x 1920 story size) in the Static-Cuts style: black
// static, the logo, Anton titles with //, mono text and status colours.
//   songCard     a song: cover, title, artist, status, album, versions
//   profileCard  a profile: picture, tagline, numbers, favourite artists
//   year cards   Your year: intro, top artists, rarest finds, biggest find,
//                numbers and an outro
//   collection   how much of one artist you have, era by era, or your whole
//                collection's top artists
// Drawn in the browser; pictures from other sites need to allow it
// (crossOrigin), and any that don't are just left out.

const W = 1080, H = 1920;
const BONE = "#ededed", SMOKE = "#8a8a8a", VOID = "#0b0b0c";
export const STATUS_COLOURS: Record<string, string> = {
  released: "#22C55E", leaked: "#FF3355", snippet: "#8B7CF6", teased: "#22D3EE", announced: "#22D3EE",
  rumored: "#F5B841", unconfirmed: "#8a8a8a", removed: "#8a8a8a",
};

function fontVar(name: string, fallback: string) {
  try {
    const v = (getComputedStyle(document.body).getPropertyValue(name) || getComputedStyle(document.documentElement).getPropertyValue(name)).trim();
    return v ? `${v}, ${fallback}` : fallback;
  } catch { return fallback; }
}

type Ctx = CanvasRenderingContext2D;
type Fonts = { display: string; mono: string };

const imageCache = new Map<string, Promise<HTMLImageElement | null>>();
export function loadImage(url: string | null | undefined): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  if (!imageCache.has(url)) {
    imageCache.set(url, new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
      setTimeout(() => resolve(null), 7000);
    }));
  }
  return imageCache.get(url)!;
}

async function setup(tint?: string | null): Promise<{ c: HTMLCanvasElement; ctx: Ctx; f: Fonts; logo: HTMLImageElement | null }> {
  const f = { display: fontVar("--font-anton", "Anton, Impact, 'Arial Narrow', sans-serif"), mono: fontVar("--font-mono", "ui-monospace, Menlo, monospace") };
  try { await Promise.all([document.fonts.load(`80px ${f.display}`), document.fonts.load(`40px ${f.mono}`), document.fonts.load(`700 40px ${f.mono}`)]); } catch { /* use what's there */ }
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = VOID;
  ctx.fillRect(0, 0, W, H);
  // A coloured glow creeping in from the corners (the song or profile colour).
  if (tint) {
    for (const [x, y] of [[0, H], [W, 0]] as [number, number][]) {
      const g = ctx.createRadialGradient(x, y, 20, x, y, 900);
      g.addColorStop(0, hexA(tint, 0.38));
      g.addColorStop(1, hexA(tint, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
  }
  // Static: grain and scan lines.
  const grain = ctx.createImageData(W, H);
  for (let i = 0; i < grain.data.length; i += 4) {
    const v = Math.random() * 255;
    grain.data[i] = grain.data[i + 1] = grain.data[i + 2] = v;
    grain.data[i + 3] = 16;
  }
  const gc = document.createElement("canvas");
  gc.width = W; gc.height = H;
  gc.getContext("2d")?.putImageData(grain, 0, 0);
  ctx.drawImage(gc, 0, 0);
  ctx.fillStyle = "rgba(255,255,255,0.022)";
  for (let y = 0; y < H; y += 6) ctx.fillRect(0, y, W, 2);
  const logo = await loadImage("/logo.webp");
  return { c, ctx, f, logo };
}

function hexA(hex: string, a: number) {
  const m = hex.replace("#", "").match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return `rgba(139,124,246,${a})`;
  return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})`;
}

function header(ctx: Ctx, logo: HTMLImageElement | null, f: Fonts, accent: string) {
  if (logo) {
    const w = 460, h = (logo.height / logo.width) * w;
    ctx.drawImage(logo, 70, 80, w, h);
  } else {
    ctx.fillStyle = BONE; ctx.font = `86px ${f.display}`; ctx.fillText("STATIC-CUTS//", 70, 160);
  }
  void accent;
}

function footer(ctx: Ctx, logo: HTMLImageElement | null, f: Fonts, url: string) {
  ctx.textAlign = "left";
  if (logo) {
    const w = 210, h = (logo.height / logo.width) * w;
    ctx.drawImage(logo, 70, H - 150, w, h);
  }
  ctx.fillStyle = SMOKE;
  ctx.font = `30px ${f.mono}`;
  let u = url.replace(/^https?:\/\//, "");
  if (ctx.measureText(u).width > W - 140) { while (u.length > 1 && ctx.measureText(u + "…").width > W - 140) u = u.slice(0, -1); u += "…"; }
  ctx.fillText(u, 70, H - 72);
}

// A big title with // in the accent colour.
function heading(ctx: Ctx, f: Fonts, text: string, x: number, y: number, size: number, accent: string) {
  ctx.textAlign = "left";
  const t = text.toUpperCase();
  ctx.font = `italic ${size}px ${f.display}`;
  while (ctx.measureText(t + "//").width + 6 > W - 140 && size > 40) { size -= 4; ctx.font = `italic ${size}px ${f.display}`; }
  ctx.fillStyle = BONE;
  ctx.fillText(t, x, y);
  const w = ctx.measureText(t).width;
  ctx.fillStyle = accent;
  ctx.fillText("//", x + w + 6, y);
}

function fitText(ctx: Ctx, text: string, font: (s: number) => string, max: number, start: number, min: number) {
  let s = start;
  ctx.font = font(s);
  while (ctx.measureText(text).width > max && s > min) { s -= 4; ctx.font = font(s); }
  return s;
}

function wrap(ctx: Ctx, text: string, maxWidth: number, maxLines: number) {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
      if (lines.length === maxLines) break;
    } else line = test;
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines && words.join(" ") !== lines.join(" ")) {
    let last = lines[maxLines - 1];
    while (ctx.measureText(last + "…").width > maxWidth && last.length > 1) last = last.slice(0, -1);
    lines[maxLines - 1] = last + "…";
  }
  return lines;
}

function cover(ctx: Ctx, img: HTMLImageElement | null, x: number, y: number, w: number, h: number, round = false, border = "rgba(237,237,237,0.85)", lw = 3) {
  ctx.save();
  ctx.beginPath();
  if (round) ctx.arc(x + w / 2, y + h / 2, w / 2, 0, Math.PI * 2); else ctx.rect(x, y, w, h);
  ctx.clip();
  if (img) {
    const scale = Math.max(w / img.width, h / img.height);
    const dw = img.width * scale, dh = img.height * scale;
    try { ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh); } catch { /* blocked */ }
  } else {
    ctx.fillStyle = "#1a1a1c"; ctx.fillRect(x, y, w, h);
  }
  ctx.restore();
  ctx.strokeStyle = border; ctx.lineWidth = lw;
  if (round) { ctx.beginPath(); ctx.arc(x + w / 2, y + h / 2, w / 2, 0, Math.PI * 2); ctx.stroke(); }
  else ctx.strokeRect(x, y, w, h);
}

// A status tag like LEAKED// in its colour.
function tag(ctx: Ctx, f: Fonts, status: string, x: number, y: number, size = 40, filled = true) {
  const colour = STATUS_COLOURS[status] ?? SMOKE;
  const text = `${status.toUpperCase()}//`;
  ctx.font = `700 ${size}px ${f.mono}`;
  const w = ctx.measureText(text).width + size * 0.8, h = size * 1.5;
  ctx.fillStyle = filled ? colour : "transparent";
  if (filled) ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = colour; ctx.lineWidth = 3; ctx.strokeRect(x, y, w, h);
  ctx.fillStyle = filled ? "#070707" : colour;
  ctx.textAlign = "left";
  ctx.fillText(text, x + size * 0.4, y + h * 0.72);
  return w;
}

function line(ctx: Ctx, y: number, x = 70, w = W - 140) {
  ctx.fillStyle = "rgba(237,237,237,0.25)";
  ctx.fillRect(x, y, w, 2);
}

const toBlob = (c: HTMLCanvasElement) => new Promise<Blob | null>((resolve) => c.toBlob((b) => resolve(b), "image/png"));

// ---------------------------------------------------------------- song

export type SongCardData = {
  title: string; artist: string; status: string; album?: string | null; year?: string | number | null;
  versions?: number; cover?: string | null; tint?: string | null; url: string;
};

export async function songCard(d: SongCardData): Promise<Blob | null> {
  const accent = d.tint ?? STATUS_COLOURS[d.status] ?? "#8B7CF6";
  const { c, ctx, f, logo } = await setup(accent);
  header(ctx, logo, f, accent);
  const img = await loadImage(d.cover);
  const cs = 860, cx = (W - cs) / 2;
  cover(ctx, img, cx, 230, cs, cs, false, "rgba(237,237,237,0.85)", 4);
  let y = 230 + cs + 130;
  ctx.textAlign = "left";
  const title = d.title.toUpperCase();
  let size = 110;
  ctx.font = `${size}px ${f.display}`;
  let lines = wrap(ctx, title, W - 140, 2);
  while ((lines.length > 1 || ctx.measureText(lines[0] ?? "").width > W - 140) && size > 72) {
    size -= 6; ctx.font = `${size}px ${f.display}`; lines = wrap(ctx, title, W - 140, 2);
    if (lines.length === 1 && ctx.measureText(lines[0]).width <= W - 140) break;
  }
  ctx.fillStyle = BONE;
  lines.forEach((l, i) => { ctx.fillText(l, 70, y); if (i < lines.length - 1) y += size * 0.98; });
  y += 70;
  ctx.font = `46px ${f.mono}`;
  ctx.fillText(wrap(ctx, d.artist, W - 140, 1)[0] ?? "", 70, y);
  y += 36;
  tag(ctx, f, d.status, 70, y, 36);
  y += 54 + 80;
  const meta = [d.album, d.year ? String(d.year) : null, d.versions && d.versions > 1 ? `${d.versions} versions` : null].filter(Boolean) as string[];
  if (meta.length && y < H - 200) {
    ctx.font = `36px ${f.mono}`; ctx.fillStyle = SMOKE;
    ctx.fillText(wrap(ctx, meta.join("  ·  "), W - 140, 1)[0] ?? "", 70, y);
  }
  footer(ctx, logo, f, d.url);
  return toBlob(c);
}

// ---------------------------------------------------------------- profile

export type ProfileCardData = {
  name: string; tagline?: string | null; avatar?: string | null; accent?: string | null;
  stats: [string, string][]; // [big number, label]
  favourites: { name: string; image: string | null }[];
  url: string;
};

export async function profileCard(d: ProfileCardData): Promise<Blob | null> {
  const accent = d.accent ?? "#8B7CF6";
  const { c, ctx, f, logo } = await setup(accent);
  header(ctx, logo, f, accent);
  const av = await loadImage(d.avatar);
  cover(ctx, av, 70, 260, 300, 300, true, accent, 8);
  ctx.textAlign = "left";
  ctx.fillStyle = BONE;
  const nameSize = fitText(ctx, d.name, (s) => `${s}px ${f.display}`, W - 470, 96, 50);
  ctx.font = `${nameSize}px ${f.display}`;
  ctx.fillText(d.name, 410, 400);
  if (d.tagline) {
    ctx.font = `36px ${f.mono}`;
    let ty = 470;
    for (const l of wrap(ctx, d.tagline, W - 480, 3)) { ctx.fillText(l, 410, ty); ty += 48; }
  }
  // Numbers.
  let y = 690;
  const cols = Math.min(3, d.stats.length) || 1;
  const cw = (W - 140) / cols;
  d.stats.slice(0, 3).forEach(([big, label], i) => {
    const x = 70 + i * cw;
    if (i > 0) { ctx.fillStyle = "rgba(237,237,237,0.3)"; ctx.fillRect(x - 10, y - 70, 2, 130); }
    ctx.fillStyle = BONE;
    ctx.font = `86px ${f.display}`;
    ctx.fillText(big, x + 10, y);
    ctx.font = `32px ${f.mono}`;
    ctx.fillText(label, x + 10, y + 50);
  });
  y += 130; line(ctx, y); y += 120;
  if (d.favourites.length) {
    heading(ctx, f, "Favourite artists", 70, y, 64, accent);
    y += 70;
    const imgs = await Promise.all(d.favourites.slice(0, 6).map((a) => loadImage(a.image)));
    const size = 250, gap = (W - 140 - size * 3) / 2;
    d.favourites.slice(0, 6).forEach((a, i) => {
      const x = 70 + (i % 3) * (size + gap), yy = y + Math.floor(i / 3) * (size + 110);
      cover(ctx, imgs[i], x, yy, size, size, true, accent, 6);
      ctx.fillStyle = BONE; ctx.textAlign = "center";
      ctx.font = `34px ${f.mono}`;
      ctx.fillText(wrap(ctx, a.name, size + 20, 1)[0] ?? "", x + size / 2, yy + size + 56);
      ctx.textAlign = "left";
    });
  }
  footer(ctx, logo, f, d.url);
  return toBlob(c);
}

// ---------------------------------------------------------------- your year
// Same look as the collection cards: photos washed in the profile colour
// fading into the static, glitch titles, tracker boxes and tags.

export type YearData = {
  year: number; name: string; avatar?: string | null; accent?: string | null; url: string;
  topArtists: { name: string; image: string | null; n: number }[];
  finds: { title: string; artist: string; status: string | null; cover: string | null; year: string | null; holders: number }[];
  numbers: [string, string, string][]; // [label, value, note]
};

// The top row on every slide: ● STATIC-CUTS// and the @handle.
function topBar(ctx: Ctx, f: Fonts, who: string | null | undefined, accent: string, right?: string) {
  const top = 270;
  ctx.font = `700 34px ${f.mono}`;
  const bw = ctx.measureText("STATIC-CUTS//").width + 80;
  ctx.fillStyle = "rgba(7,7,7,0.75)"; ctx.fillRect(64, top, bw, 64);
  ctx.strokeStyle = "rgba(237,237,237,0.55)"; ctx.lineWidth = 2; ctx.strokeRect(64, top, bw, 64);
  ctx.fillStyle = RED; ctx.beginPath(); ctx.arc(64 + 30, top + 32, 9, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = BONE; ctx.textAlign = "left"; ctx.fillText("STATIC-CUTS//", 64 + 54, top + 44);
  const h = right ?? handle(who);
  if (h) box(ctx, h.toUpperCase(), W - 64, top, { font: `700 30px ${f.mono}`, fg: accent, border: accent, bg: "rgba(7,7,7,0.75)", h: 64, align: "right" });
  return top + 64;
}

// A photo on the right side, washed and fading into the static.
function sidePhoto(ctx: Ctx, img: HTMLImageElement | null, accent: string, y = 230, h = 820, x = 430) {
  if (!img) return;
  const w = W - x;
  ctx.drawImage(duotone(img, w, h, accent), x, y);
  let g = ctx.createLinearGradient(x, 0, x + 300, 0);
  g.addColorStop(0, VOID); g.addColorStop(1, "rgba(11,11,12,0)");
  ctx.fillStyle = g; ctx.fillRect(x, y, 300, h);
  g = ctx.createLinearGradient(0, y + h - 320, 0, y + h);
  g.addColorStop(0, "rgba(11,11,12,0)"); g.addColorStop(1, VOID);
  ctx.fillStyle = g; ctx.fillRect(x, y + h - 320, w, 320);
  g = ctx.createLinearGradient(0, y, 0, y + 140);
  g.addColorStop(0, VOID); g.addColorStop(1, "rgba(11,11,12,0)");
  ctx.fillStyle = g; ctx.fillRect(x, y, w, 140);
}

// The link box at the bottom.
function linkBox(ctx: Ctx, f: Fonts, text: string, y: number, accent: string) {
  ctx.strokeStyle = accent; ctx.lineWidth = 3; ctx.strokeRect(64, y, W - 128, 70);
  ctx.fillStyle = "rgba(7,7,7,0.6)"; ctx.fillRect(66, y + 2, W - 132, 66);
  ctx.fillStyle = accent; ctx.font = `700 30px ${f.mono}`; ctx.textAlign = "left";
  ctx.fillText("↗", 88, y + 46);
  ctx.save(); ctx.letterSpacing = "3px";
  ctx.fillText(clipText(ctx, text.replace(/^https?:\/\//, "").toUpperCase(), W - 260), 140, y + 46);
  ctx.restore();
}

function statusTag(ctx: Ctx, f: Fonts, status: string, x: number, y: number, size = 24, h = 40) {
  const colour = STATUS_COLOURS[status] ?? SMOKE;
  return box(ctx, `${status.toUpperCase()}//`, x, y, { font: `700 ${size}px ${f.mono}`, fg: "#070707", bg: colour, h, padX: 12 });
}

const big = (ctx: Ctx, f: Fonts, text: string, y: number, max = W - 128, start = 190, min = 80) => {
  const size = fitText(ctx, text, (s) => `italic ${s}px ${f.display}`, max, start, min);
  glitchText(ctx, text, 64, y + size * 0.85, `italic ${size}px ${f.display}`);
  return y + size * 0.85;
};

// 1. Intro: YOUR 2026//, who, and the top 5 artists.
export async function yearIntro(d: YearData): Promise<Blob | null> {
  const accent = d.accent ?? "#8B7CF6";
  const { c, ctx, f } = await setup(null);
  sidePhoto(ctx, await loadImage(d.topArtists[0]?.image), accent);
  let y = topBar(ctx, f, d.name, accent);
  y = big(ctx, f, `YOUR ${d.year}//`, y + 30, W - 128, 210);
  // Who.
  const av = await loadImage(d.avatar);
  y += 40;
  thumbOr(ctx, f, av, 64, y, 190, 190, d.name, accent);
  ctx.strokeStyle = accent; ctx.lineWidth = 5; ctx.strokeRect(64, y, 190, 190);
  ctx.fillStyle = BONE; ctx.font = `700 46px ${f.mono}`; ctx.textAlign = "left";
  ctx.fillText(clipText(ctx, handle(d.name) ?? d.name, W - 360), 284, y + 72);
  box(ctx, "YEAR IN THE ARCHIVE//", 284, y + 100, { font: `700 30px ${f.mono}`, fg: "#070707", bg: accent, h: 56 });
  // Top 5.
  y += 310;
  glitchText(ctx, "TOP 5 ARTISTS//", 64, y, `italic 80px ${f.display}`, BONE, 4);
  y += 30;
  ctx.fillStyle = "rgba(237,237,237,0.35)"; ctx.fillRect(64, y, W - 128, 2);
  const list = d.topArtists.slice(0, 5);
  const imgs = await Promise.all(list.map((a) => loadImage(a.image)));
  const rowH = 116;
  list.forEach((a, i) => {
    const ry = y + 10 + i * rowH;
    ctx.fillStyle = BONE; ctx.textAlign = "left"; ctx.font = `italic 64px ${f.display}`;
    ctx.fillText(String(i + 1).padStart(2, "0"), 64, ry + 80);
    thumbOr(ctx, f, imgs[i], 160, ry + 10, 140, 92, a.name, accent);
    ctx.font = `700 36px ${f.mono}`; ctx.fillStyle = BONE;
    ctx.save(); ctx.letterSpacing = "2px"; ctx.fillText(clipText(ctx, a.name.toUpperCase(), 400), 326, ry + 70); ctx.restore();
    box(ctx, `${n0(a.n)} SONGS`, W - 64, ry + 33, { font: `700 26px ${f.mono}`, fg: "#070707", bg: accent, h: 46, padX: 14, align: "right" });
    ctx.fillStyle = "rgba(237,237,237,0.12)"; ctx.fillRect(64, ry + rowH - 2, W - 128, 1);
  });
  linkBox(ctx, f, d.url, Math.min(1600, y + 10 + list.length * rowH + 36), accent);
  finish(ctx, accent);
  return toBlob(c);
}

// 2. Rarest finds: five songs hardly anyone else has.
export async function yearFinds(d: YearData): Promise<Blob | null> {
  const accent = d.accent ?? "#8B7CF6";
  const { c, ctx, f } = await setup(null);
  let y = topBar(ctx, f, d.name, accent, String(d.year));
  y = big(ctx, f, "RAREST FINDS//", y + 30, W - 128, 170);
  ctx.fillStyle = SMOKE; ctx.font = `28px ${f.mono}`; ctx.textAlign = "left";
  ctx.save(); ctx.letterSpacing = "5px"; ctx.fillText("SONGS HARDLY ANYONE ELSE HAS", 68, y + 50); ctx.restore();
  y += 90;
  const list = d.finds.slice(0, 5);
  const imgs = await Promise.all(list.map((x) => loadImage(x.cover)));
  const rowH = 222;
  list.forEach((s, i) => {
    const ry = y + i * rowH;
    ctx.fillStyle = hexA(accent, 0.6); ctx.fillRect(64 + 12, ry + 12, 190, 190);
    thumbOr(ctx, f, imgs[i], 64, ry, 190, 190, s.title, accent);
    const tx = 290, tw = W - 64 - tx;
    ctx.fillStyle = BONE; ctx.textAlign = "left"; ctx.font = `italic 30px ${f.display}`;
    ctx.fillText(String(i + 1).padStart(2, "0"), tx, ry + 36);
    ctx.font = `700 38px ${f.mono}`;
    ctx.fillText(clipText(ctx, s.title.toUpperCase(), tw), tx, ry + 84);
    ctx.fillStyle = SMOKE; ctx.font = `30px ${f.mono}`;
    ctx.fillText(clipText(ctx, [s.artist, s.year].filter(Boolean).join(" · "), tw), tx, ry + 128);
    let tx2 = tx;
    if (s.status) tx2 += statusTag(ctx, f, s.status, tx, ry + 148, 22, 38) + 14;
    box(ctx, s.holders === 1 ? "ONLY YOU" : `${s.holders} COLLECTORS`, tx2, ry + 148, { font: `700 22px ${f.mono}`, fg: accent, border: accent, h: 38, padX: 12 });
  });
  finish(ctx, accent);
  return toBlob(c);
}

// 3. The biggest find: one song, big.
export async function yearBiggest(d: YearData): Promise<Blob | null> {
  const s = d.finds[0];
  const accent = d.accent ?? "#8B7CF6";
  const { c, ctx, f } = await setup(null);
  let y = topBar(ctx, f, d.name, accent, String(d.year));
  y = big(ctx, f, "BIGGEST FIND//", y + 30, W - 128, 170);
  if (s) {
    const img = await loadImage(s.cover);
    const cs = 840, cx = 64, cy = y + 50;
    ctx.fillStyle = hexA(accent, 0.75); ctx.fillRect(cx + 26, cy + 26, cs, cs);
    thumbOr(ctx, f, img, cx, cy, cs, cs, s.title, accent);
    ctx.strokeStyle = BONE; ctx.lineWidth = 4; ctx.strokeRect(cx, cy, cs, cs);
    if (s.status) {
      ctx.save(); ctx.translate(cx + cs - 10, cy + 60); ctx.rotate(0.12);
      statusTag(ctx, f, s.status, 0, 0, 34, 60);
      ctx.restore();
    }
    y = cy + cs + 110;
    const t = s.title.toUpperCase();
    const size = fitText(ctx, t, (z) => `italic ${z}px ${f.display}`, W - 128, 110, 56);
    glitchText(ctx, t, 64, y, `italic ${size}px ${f.display}`, BONE, 4);
    ctx.fillStyle = SMOKE; ctx.font = `34px ${f.mono}`; ctx.textAlign = "left";
    ctx.fillText(clipText(ctx, [s.artist, s.year].filter(Boolean).join(" · "), W - 128), 64, y + 56);
    const label = s.holders === 1 ? "ONLY YOU HAVE IT" : `ONLY ${s.holders} COLLECTORS HAVE IT`;
    box(ctx, label, 64, y + 90, { font: `italic 52px ${f.display}`, fg: "#070707", bg: BONE, h: 80, padX: 24 });
  }
  finish(ctx, accent);
  return toBlob(c);
}

// 4. The numbers: four big stats.
export async function yearNumbers(d: YearData): Promise<Blob | null> {
  const accent = d.accent ?? "#8B7CF6";
  const { c, ctx, f } = await setup(null);
  let y = topBar(ctx, f, d.name, accent, String(d.year));
  y = big(ctx, f, "YOUR NUMBERS//", y + 30, W - 128, 170);
  y += 60;
  const rows = d.numbers.slice(0, 4);
  const rowH = 280;
  rows.forEach(([label, value, note], i) => {
    const ry = y + i * rowH;
    ctx.fillStyle = i % 2 ? hexA(accent, 0.6) : accent; ctx.fillRect(64, ry, 10, rowH - 40);
    ctx.fillStyle = SMOKE; ctx.font = `700 28px ${f.mono}`; ctx.textAlign = "left";
    ctx.save(); ctx.letterSpacing = "5px"; ctx.fillText(clipText(ctx, label.toUpperCase(), W - 220), 104, ry + 34); ctx.restore();
    const size = fitText(ctx, value, (z) => `italic ${z}px ${f.display}`, W - 200, 140, 60);
    glitchText(ctx, value, 100, ry + 40 + size * 0.85, `italic ${size}px ${f.display}`, BONE, 4);
    ctx.fillStyle = BONE; ctx.font = `28px ${f.mono}`;
    ctx.fillText(clipText(ctx, note, W - 220), 104, ry + rowH - 52);
  });
  finish(ctx, accent);
  return toBlob(c);
}

// 5. Outro: a collage of the year's artists and the sign-off.
export async function yearOutro(d: YearData): Promise<Blob | null> {
  const accent = d.accent ?? "#8B7CF6";
  const { c, ctx, f, logo } = await setup(null);
  const imgs = (await Promise.all(d.topArtists.slice(0, 7).map((a) => loadImage(a.image)))).filter(Boolean) as HTMLImageElement[];
  const spots: [number, number, number, number][] = [
    [70, 300, 260, 300], [320, 270, 260, 330], [560, 300, 250, 300], [790, 280, 240, 320],
    [150, 530, 280, 310], [420, 510, 270, 330], [690, 530, 290, 310],
  ];
  imgs.forEach((img, i) => {
    const [x, y, w, h] = spots[i];
    ctx.fillStyle = hexA(accent, 0.75); ctx.fillRect(x - 18 + (i % 2) * 30, y + 30, w * 0.7, h * 0.45);
    ctx.drawImage(duotone(img, w, h, "#ffffff", 0), x, y);
  });
  let g = ctx.createLinearGradient(0, 700, 0, 880);
  g.addColorStop(0, "rgba(11,11,12,0)"); g.addColorStop(1, VOID);
  ctx.fillStyle = g; ctx.fillRect(0, 700, W, 180);
  ctx.fillStyle = VOID; ctx.fillRect(0, 880, W, H - 880);
  g = ctx.createLinearGradient(0, 230, 0, 330);
  g.addColorStop(0, VOID); g.addColorStop(1, "rgba(11,11,12,0)");
  ctx.fillStyle = g; ctx.fillRect(0, 230, W, 100);
  ctx.fillStyle = VOID; ctx.fillRect(0, 0, W, 230);
  topBar(ctx, f, d.name, accent, String(d.year));
  let y = 940;
  glitchText(ctx, "ANOTHER YEAR", 64, y + 130, `italic 150px ${f.display}`);
  glitchText(ctx, "IN THE ARCHIVE//", 64, y + 270, `italic ${fitText(ctx, "IN THE ARCHIVE//", (z) => `italic ${z}px ${f.display}`, W - 128, 150, 80)}px ${f.display}`);
  y += 330;
  ctx.fillStyle = BONE; ctx.font = `34px ${f.mono}`; ctx.textAlign = "left";
  ctx.fillText(`Thanks for being part of Static-Cuts in ${d.year}.`, 64, y);
  if (logo) { const w = 420, h = (logo.height / logo.width) * w; ctx.drawImage(logo, 64, y + 40, w, h); }
  linkBox(ctx, f, "MAKE YOURS AT STATIC-CUTS.COM", 1600, accent);
  finish(ctx, accent);
  return toBlob(c);
}

// ---------------------------------------------------------------- listening
// Your year by plays, from Last.fm. Spotify sends plays of local files there
// too, so the leaks people play count here, unlike in Spotify's own recap.
// Styled as Static-Cuts breaking into that recap (owner, 2 Dec: "work with
// it and abuse it to our advantage"), in our own type and colours only: no
// other app's logo or look.
export type ListeningSong = { title: string; artist: string; plays: number; status: string | null; cover: string | null };
export type ListeningData = {
  year: number; name: string; accent?: string | null; url: string;
  source: string; // where the plays came from: "Last.fm" or "your Spotify history"
  totalPlays: number; topSongs: ListeningSong[];
  // Songs that were never officially out (leaks, snippets, unreleased): what
  // people play from local files.
  offGrid: ListeningSong[]; offGridPlays: number;
  // Your favourite artist's song you played that fewest people listen to
  // (Last.fm listeners; null: so rare it isn't in their top 1000).
  favArtist: string | null; deepCut: (ListeningSong & { listeners: number | null }) | null;
  // For the summary: top artists by plays, with photos where we have them.
  topArtists: { name: string; image: string | null }[];
  // What you're missing (owner, 3 Dec): for your top artists, their songs in
  // the archive, how many are leaks/snippets streaming never has, how many
  // you played, and three you haven't to start with.
  gaps?: ArtistGap[];
};
export type ArtistGap = { artistId: string; name: string; image: string | null; total: number; offStreaming: number; heard: number; picks: ListeningSong[] };

// Shift a few horizontal strips sideways, only inside the given bands (the
// title and the red bars), so the glitch never scrambles names or numbers.
// Kept small (a few pixels high, a short shift) so the words stay readable.
function sliceGlitch(ctx: Ctx, zones: [number, number][], bands = 2) {
  for (const [top, bottom] of zones) {
    for (let i = 0; i < bands; i++) {
      const h = 4 + Math.floor(Math.random() * 10);
      const y = Math.floor(top + Math.random() * Math.max(1, bottom - top - h));
      const dx = (Math.random() < 0.5 ? -1 : 1) * (6 + Math.random() * 16);
      try { ctx.putImageData(ctx.getImageData(0, y, W, h), dx, y); } catch { /* a picture blocked reading */ }
    }
  }
}
function terminal(ctx: Ctx, f: Fonts, lines: string[], x: number, y: number, accent: string, size = 30) {
  ctx.font = `700 ${size}px ${f.mono}`; ctx.textAlign = "left";
  lines.forEach((l, i) => {
    ctx.fillStyle = i === lines.length - 1 ? accent : "rgba(237,237,237,0.75)";
    ctx.fillText(`> ${l}`, x, y + i * (size * 1.5));
  });
  return y + lines.length * size * 1.5;
}
function hijackBar(ctx: Ctx, f: Fonts, text: string, y: number) {
  ctx.fillStyle = RED; ctx.fillRect(0, y, W, 54);
  ctx.fillStyle = "#070707"; ctx.font = `700 26px ${f.mono}`; ctx.textAlign = "left";
  ctx.save(); ctx.letterSpacing = "6px";
  let t = ""; while (ctx.measureText(t).width < W + 200) t += `${text}  ///  `;
  ctx.fillText(t, -20, y + 37); ctx.restore();
}
const plays = (n: number) => `${n0(n)} PLAY${n === 1 ? "" : "S"}`;

// 1. The break-in: SIGNAL HIJACKED, then YOUR YEAR, UNWRAPPED.
export async function yearHijack(d: ListeningData): Promise<Blob | null> {
  const accent = d.accent ?? "#8B7CF6";
  const { c, ctx, f } = await setup(null);
  hijackBar(ctx, f, "SIGNAL HIJACKED", 150);
  let y = topBar(ctx, f, d.name, accent, String(d.year));
  y = terminal(ctx, f, [
    "intercepting year-end recap...",
    "access granted",
    "reading listening history",
    `${n0(d.totalPlays)} plays found`,
    `${n0(d.offGridPlays)} plays they never counted`,
    ...(d.gaps?.[0] && d.gaps[0].total > d.gaps[0].heard ? [`${n0(d.gaps[0].total - d.gaps[0].heard)} ${d.gaps[0].name} songs you never played`] : []),
  ], 70, y + 90, accent);
  const t1 = y + 80;
  glitchText(ctx, "YOUR YEAR,", 64, t1 + 170, `italic ${fitText(ctx, "YOUR YEAR,", (z) => `italic ${z}px ${f.display}`, W - 128, 200, 90)}px ${f.display}`, BONE, 9);
  glitchText(ctx, "UNWRAPPED//", 64, t1 + 370, `italic ${fitText(ctx, "UNWRAPPED//", (z) => `italic ${z}px ${f.display}`, W - 128, 200, 90)}px ${f.display}`, BONE, 9);
  y = t1 + 450;
  ctx.fillStyle = BONE; ctx.font = `30px ${f.mono}`; ctx.textAlign = "left";
  ctx.fillText("The leaks, the local files, the songs", 70, y);
  ctx.fillText("that were never on streaming:", 70, y + 46);
  box(ctx, "[ NOW COUNTED ]", 66, y + 72, { font: `700 26px ${f.mono}`, fg: accent, border: accent, bg: "#070707", h: 46 });
  hijackBar(ctx, f, "STATIC-CUTS// WAS HERE", 1500);
  linkBox(ctx, f, d.url, 1620, accent);
  sliceGlitch(ctx, [[t1 + 10, t1 + 400]]);
  finish(ctx, accent);
  return toBlob(c);
}

// A top-five list of songs by plays.
async function playList(d: ListeningData, songs: ListeningSong[], bar: string, title: string, sub: string) {
  const accent = d.accent ?? "#8B7CF6";
  const { c, ctx, f } = await setup(null);
  hijackBar(ctx, f, bar, 150);
  let y = topBar(ctx, f, d.name, accent, String(d.year));
  const t0 = y + 30;
  y = big(ctx, f, title, t0, W - 128, 190);
  ctx.fillStyle = SMOKE; ctx.font = `28px ${f.mono}`; ctx.textAlign = "left";
  ctx.save(); ctx.letterSpacing = "5px"; ctx.fillText(clipText(ctx, sub, W - 136), 68, y + 50); ctx.restore();
  const tEnd = y;
  y += 90;
  const list = songs.slice(0, 5);
  const imgs = await Promise.all(list.map((x) => loadImage(x.cover)));
  const rowH = 222;
  list.forEach((s, i) => {
    const ry = y + i * rowH;
    ctx.fillStyle = hexA(accent, 0.6); ctx.fillRect(64 + 12, ry + 12, 190, 190);
    thumbOr(ctx, f, imgs[i], 64, ry, 190, 190, s.title, accent);
    const tx = 290, tw = W - 64 - tx;
    ctx.fillStyle = BONE; ctx.textAlign = "left"; ctx.font = `italic 30px ${f.display}`;
    ctx.fillText(String(i + 1).padStart(2, "0"), tx, ry + 36);
    ctx.font = `700 38px ${f.mono}`;
    ctx.fillText(clipText(ctx, s.title.toUpperCase(), tw), tx, ry + 84);
    ctx.fillStyle = SMOKE; ctx.font = `30px ${f.mono}`;
    ctx.fillText(clipText(ctx, s.artist, tw), tx, ry + 128);
    let tx2 = tx;
    if (s.status) tx2 += statusTag(ctx, f, s.status, tx, ry + 148, 22, 38) + 14;
    box(ctx, plays(s.plays), tx2, ry + 148, { font: `700 22px ${f.mono}`, fg: accent, border: accent, h: 38, padX: 12 });
  });
  sliceGlitch(ctx, [[t0, tEnd]]);
  finish(ctx, accent);
  return toBlob(c);
}

// 2. Most played overall.
export const yearOnRepeat = (d: ListeningData) =>
  playList(d, d.topSongs, "INTERCEPTED", "ON REPEAT//", "YOUR MOST PLAYED · LOCAL FILES COUNT");

// 3. Most played songs that were never officially out: the local files.
export const yearOffGrid = (d: ListeningData) =>
  playList(d, d.offGrid, "NOT ON STREAMING", "OFF THE GRID//", "YOUR MOST PLAYED LEAKS · LOCAL FILES");

// 4. What Spotify missed: how much of your listening it couldn't count.
export async function yearMissed(d: ListeningData): Promise<Blob | null> {
  const accent = d.accent ?? "#8B7CF6";
  const { c, ctx, f } = await setup(null);
  hijackBar(ctx, f, "WHAT THEY DIDN'T COUNT", 150);
  let y = topBar(ctx, f, d.name, accent, String(d.year));
  const t0 = y + 30;
  y = big(ctx, f, "WHAT SPOTIFY", t0, W - 128, 170);
  y = big(ctx, f, "MISSED//", y + 10, W - 128, 170);
  const tEnd = y;
  const pct = d.totalPlays ? Math.round((d.offGridPlays / d.totalPlays) * 100) : 0;
  const value = `${pct < 1 && d.offGridPlays ? "<1" : pct}%`;
  y += 70;
  ctx.fillStyle = accent; ctx.fillRect(64, y + 20, 12, 250);
  glitchText(ctx, value, 120, y + 240, `italic 280px ${f.display}`, BONE, 6);
  ctx.fillStyle = BONE; ctx.font = `30px ${f.mono}`; ctx.textAlign = "left";
  wrap(ctx, `of your plays were leaks and unreleased songs: ${n0(d.offGridPlays)} plays of ${n0(d.offGrid.length)} song${d.offGrid.length === 1 ? "" : "s"} that were never on Spotify to count.`, W - 220, 3)
    .forEach((l, i) => ctx.fillText(l, 104, y + 340 + i * 44));
  y += 520;
  const s = d.offGrid[0];
  if (s) {
    ctx.fillStyle = SMOKE; ctx.font = `700 28px ${f.mono}`;
    ctx.save(); ctx.letterSpacing = "5px"; ctx.fillText("YOUR MOST-PLAYED ONE", 68, y); ctx.restore();
    y += 30;
    const img = await loadImage(s.cover);
    const cs = 300;
    ctx.fillStyle = hexA(accent, 0.75); ctx.fillRect(64 + 18, y + 18, cs, cs);
    thumbOr(ctx, f, img, 64, y, cs, cs, s.title, accent);
    ctx.strokeStyle = BONE; ctx.lineWidth = 3; ctx.strokeRect(64, y, cs, cs);
    const tx = 64 + cs + 50, tw = W - 64 - tx;
    ctx.font = `italic 70px ${f.display}`;
    const lines = wrap(ctx, s.title.toUpperCase(), tw, 2);
    lines.forEach((l, i) => glitchText(ctx, l, tx, y + 70 + i * 74, `italic 70px ${f.display}`, BONE, 3));
    let ty = y + 70 + (lines.length - 1) * 74 + 56;
    ctx.fillStyle = SMOKE; ctx.font = `30px ${f.mono}`;
    ctx.fillText(clipText(ctx, s.artist, tw), tx, ty);
    ty += 30;
    let bx = tx;
    if (s.status) bx += statusTag(ctx, f, s.status, tx, ty, 22, 38) + 14;
    box(ctx, plays(s.plays), bx, ty, { font: `700 22px ${f.mono}`, fg: "#070707", bg: accent, h: 38, padX: 12 });
  }
  linkBox(ctx, f, `COUNTED FROM ${d.source.toUpperCase()} · STATIC-CUTS.COM`, 1600, accent);
  sliceGlitch(ctx, [[t0, tEnd]]);
  finish(ctx, accent);
  return toBlob(c);
}

// The deep cut: your favourite artist's most niche song that you played.
export async function yearDeepCut(d: ListeningData): Promise<Blob | null> {
  const s = d.deepCut;
  const accent = d.accent ?? "#8B7CF6";
  const { c, ctx, f } = await setup(null);
  hijackBar(ctx, f, "DEEP CUT DETECTED", 150);
  let y = topBar(ctx, f, d.name, accent, String(d.year));
  const t0 = y + 30;
  y = big(ctx, f, "DEEP CUT//", t0, W - 128, 190);
  ctx.fillStyle = SMOKE; ctx.font = `28px ${f.mono}`; ctx.textAlign = "left";
  ctx.save(); ctx.letterSpacing = "5px";
  ctx.fillText(clipText(ctx, `YOUR MOST NICHE ${(d.favArtist ?? "").toUpperCase()}`, W - 136), 68, y + 50); ctx.restore();
  const tEnd = y;
  if (s) {
    const img = await loadImage(s.cover);
    const cs = 760, cx = 64, cy = y + 100;
    ctx.fillStyle = hexA(accent, 0.75); ctx.fillRect(cx + 26, cy + 26, cs, cs);
    thumbOr(ctx, f, img, cx, cy, cs, cs, s.title, accent);
    ctx.strokeStyle = BONE; ctx.lineWidth = 4; ctx.strokeRect(cx, cy, cs, cs);
    if (s.status) { ctx.save(); ctx.translate(cx + cs - 10, cy + 60); ctx.rotate(0.12); statusTag(ctx, f, s.status, 0, 0, 34, 60); ctx.restore(); }
    y = cy + cs + 110;
    const t = s.title.toUpperCase();
    const size = fitText(ctx, t, (z) => `italic ${z}px ${f.display}`, W - 128, 110, 56);
    glitchText(ctx, t, 64, y, `italic ${size}px ${f.display}`, BONE, 4);
    ctx.fillStyle = SMOKE; ctx.font = `34px ${f.mono}`; ctx.textAlign = "left";
    ctx.fillText(clipText(ctx, s.artist, W - 128), 64, y + 56);
    const label = s.listeners === null ? "TOO RARE TO CHART" : `ONLY ${n0(s.listeners)} LISTENERS`;
    const w = box(ctx, label, 64, y + 90, { font: `italic 52px ${f.display}`, fg: "#070707", bg: BONE, h: 80, padX: 24 });
    box(ctx, `YOU: ${plays(s.plays)}`, 64 + w + 16, y + 100, { font: `700 26px ${f.mono}`, fg: accent, border: accent, h: 60, padX: 14 });
  }
  sliceGlitch(ctx, [[t0, tEnd]]);
  finish(ctx, accent);
  return toBlob(c);
}

// What you're missing (owner, 3 Dec): how much of your favourite artists
// you've never heard, because streaming doesn't have it or you never went
// looking. The top artist big, the next two as bars, three songs to start.
export async function yearMissingOut(d: ListeningData): Promise<Blob | null> {
  const g = d.gaps?.[0];
  if (!g) return null;
  const accent = d.accent ?? "#8B7CF6";
  const { c, ctx, f } = await setup(null);
  hijackBar(ctx, f, "YOU'RE MISSING OUT", 150);
  let y = topBar(ctx, f, d.name, accent, String(d.year));
  const t0 = y + 30;
  y = big(ctx, f, "WHAT YOU'RE", t0, W - 128, 170);
  y = big(ctx, f, "MISSING//", y + 10, W - 128, 170);
  const tEnd = y;
  const missing = Math.max(0, g.total - g.heard);
  y += 60;
  ctx.fillStyle = accent; ctx.fillRect(64, y + 20, 12, 230);
  const num = n0(missing);
  glitchText(ctx, num, 120, y + 220, `italic ${fitText(ctx, num, (z) => `italic ${z}px ${f.display}`, W - 200, 260, 120)}px ${f.display}`, BONE, 6);
  ctx.fillStyle = BONE; ctx.font = `700 34px ${f.mono}`; ctx.textAlign = "left";
  ctx.fillText(clipText(ctx, `${g.name.toUpperCase()} SONGS YOU'VE NEVER PLAYED`, W - 220), 104, y + 290);
  ctx.fillStyle = SMOKE; ctx.font = `30px ${f.mono}`;
  const pct = g.total ? Math.max(g.heard ? 1 : 0, Math.round((g.heard / g.total) * 100)) : 0;
  wrap(ctx, `You played ${n0(g.heard)} of their ${n0(g.total)} (${pct}%). ${n0(g.offStreaming)} are leaks and snippets streaming will never give you.`, W - 220, 3)
    .forEach((l, i) => ctx.fillText(l, 104, y + 345 + i * 44));
  y += 500;
  // The next favourites, as how-much-you've-heard bars.
  for (const a of (d.gaps ?? []).slice(1, 3)) {
    ctx.fillStyle = BONE; ctx.font = `700 30px ${f.mono}`; ctx.textAlign = "left";
    ctx.fillText(clipText(ctx, a.name.toUpperCase(), W - 420), 64, y);
    ctx.fillStyle = SMOKE; ctx.font = `26px ${f.mono}`; ctx.textAlign = "right";
    ctx.fillText(`HEARD ${n0(a.heard)} / ${n0(a.total)}`, W - 64, y);
    ctx.textAlign = "left";
    ctx.fillStyle = "rgba(237,237,237,0.12)"; ctx.fillRect(64, y + 18, W - 128, 22);
    ctx.fillStyle = accent; ctx.fillRect(64, y + 18, Math.max(6, (W - 128) * (a.total ? a.heard / a.total : 0)), 22);
    y += 90;
  }
  // Where to start.
  if (g.picks.length) {
    y += 10;
    ctx.fillStyle = SMOKE; ctx.font = `700 26px ${f.mono}`;
    ctx.save(); ctx.letterSpacing = "5px"; ctx.fillText("START DIGGING", 68, y); ctx.restore();
    y += 24;
    // As many as fit above the link.
    const cs = 120, gap = 18;
    const fit = g.picks.slice(0, Math.max(1, Math.min(3, Math.floor((1730 - y) / (cs + gap)))));
    const imgs = await Promise.all(fit.map((p) => loadImage(p.cover)));
    fit.forEach((p, i) => {
      const ry = y + i * (cs + gap);
      thumbOr(ctx, f, imgs[i], 64, ry, cs, cs, p.title, accent);
      const tx = 64 + cs + 30, tw = W - 64 - tx;
      ctx.fillStyle = BONE; ctx.font = `700 34px ${f.mono}`; ctx.textAlign = "left";
      ctx.fillText(clipText(ctx, p.title.toUpperCase(), tw), tx, ry + 46);
      if (p.status) statusTag(ctx, f, p.status, tx, ry + 66, 22, 38);
    });
  }
  linkBox(ctx, f, "DIG IN · STATIC-CUTS.COM", 1760, accent);
  sliceGlitch(ctx, [[t0, tEnd]]);
  finish(ctx, accent);
  return toBlob(c);
}

// Last: the whole year on one card (owner, 2 Dec: a summary like the
// recap's own last card, in our style): the top artist's photo, top five
// artists and songs, plays and the plays they never counted.
export async function yearSummary(d: ListeningData): Promise<Blob | null> {
  const accent = d.accent ?? "#8B7CF6";
  const { c, ctx, f } = await setup(null);
  hijackBar(ctx, f, "TRANSMISSION ENDS", 150);
  topBar(ctx, f, d.name, accent, String(d.year));
  // The picture: top artist's photo, else the top song's cover.
  const img = (await loadImage(d.topArtists[0]?.image)) ?? (await loadImage(d.topSongs[0]?.cover));
  const ps = 600, px = (W - ps) / 2, py = 380;
  ctx.fillStyle = hexA(accent, 0.75); ctx.fillRect(px + 24, py + 24, ps, ps);
  if (img) ctx.drawImage(duotone(img, ps, ps, accent, 0.35), px, py);
  else thumbOr(ctx, f, null, px, py, ps, ps, d.topArtists[0]?.name ?? "SC", accent);
  ctx.strokeStyle = BONE; ctx.lineWidth = 4; ctx.strokeRect(px, py, ps, ps);
  // Two columns: top artists, top songs.
  const colY = py + ps + 110, lx = 64, rx = W / 2 + 10, cw = W / 2 - 84;
  const column = (x: number, title: string, items: string[]) => {
    ctx.fillStyle = SMOKE; ctx.font = `700 26px ${f.mono}`; ctx.textAlign = "left";
    ctx.save(); ctx.letterSpacing = "4px"; ctx.fillText(title, x, colY); ctx.restore();
    items.slice(0, 5).forEach((t, i) => {
      const y = colY + 66 + i * 62;
      ctx.fillStyle = accent; ctx.font = `italic 44px ${f.display}`; ctx.fillText(String(i + 1), x, y);
      ctx.fillStyle = BONE; ctx.font = `700 34px ${f.mono}`;
      ctx.fillText(clipText(ctx, t.toUpperCase(), cw - 50), x + 46, y - 2);
    });
  };
  column(lx, "TOP ARTISTS", d.topArtists.map((a) => a.name));
  column(rx, "TOP SONGS", d.topSongs.map((s) => s.title));
  // The numbers.
  const ny = colY + 66 + 5 * 62 + 40;
  const stat = (x: number, label: string, value: string) => {
    ctx.fillStyle = SMOKE; ctx.font = `700 26px ${f.mono}`; ctx.textAlign = "left";
    ctx.save(); ctx.letterSpacing = "4px"; ctx.fillText(label, x, ny); ctx.restore();
    const size = fitText(ctx, value, (z) => `italic ${z}px ${f.display}`, cw, 110, 60);
    glitchText(ctx, value, x, ny + 20 + size * 0.85, `italic ${size}px ${f.display}`, BONE, 4);
  };
  stat(lx, "PLAYS", n0(d.totalPlays));
  stat(rx, "NEVER ON STREAMING", n0(d.offGridPlays));
  ctx.fillStyle = BONE; ctx.font = `italic 46px ${f.display}`; ctx.textAlign = "left";
  const g = d.gaps?.[0];
  const pct = g && g.total ? Math.max(g.heard ? 1 : 0, Math.round((g.heard / g.total) * 100)) : null;
  const closer = g && pct !== null && pct < 100 ? `YOU'VE HEARD ${pct}% OF ${g.name.toUpperCase()}. GO DIG//` : "THEY WRAPPED IT. WE UNWRAPPED IT//";
  ctx.font = `italic ${fitText(ctx, closer, (z) => `italic ${z}px ${f.display}`, W - 128, 46, 30)}px ${f.display}`;
  ctx.fillText(closer, 64, 1720);
  linkBox(ctx, f, "UNWRAP YOURS · STATIC-CUTS.COM/YEAR", 1760, accent);
  finish(ctx, accent);
  return toBlob(c);
}

// 5. Sign-off.
export async function yearUnwrapped(d: ListeningData): Promise<Blob | null> {
  const accent = d.accent ?? "#8B7CF6";
  const { c, ctx, f, logo } = await setup(null);
  hijackBar(ctx, f, "TRANSMISSION ENDS", 150);
  topBar(ctx, f, d.name, accent, String(d.year));
  const y = 560;
  for (const [i, t] of ["THEY WRAPPED IT.", "WE UNWRAPPED IT//"].entries()) {
    glitchText(ctx, t, 64, y + i * 190, `italic ${fitText(ctx, t, (z) => `italic ${z}px ${f.display}`, W - 128, 170, 80)}px ${f.display}`, BONE, 8);
  }
  ctx.fillStyle = BONE; ctx.font = `34px ${f.mono}`; ctx.textAlign = "left";
  wrap(ctx, "Every leak, snippet and lost song, archived and counted.", W - 140, 2).forEach((l, i) => ctx.fillText(l, 64, y + 330 + i * 50));
  if (logo) { const w = 420, h = (logo.height / logo.width) * w; ctx.drawImage(logo, 64, y + 450, w, h); }
  hijackBar(ctx, f, "UNWRAP YOURS AT STATIC-CUTS.COM", 1500);
  linkBox(ctx, f, "UNWRAP YOURS AT STATIC-CUTS.COM/YEAR", 1620, accent);
  sliceGlitch(ctx, [[y - 160, y + 220]]);
  finish(ctx, accent);
  return toBlob(c);
}

// ---------------------------------------------------------------- collection
// From the designs Nathan sent (12 Nov): photos fading into purple static,
// glitch titles with a red / cyan split, tracker-style boxes and tags.

const GREEN = "#22C55E", GOLD = "#F5B841", RED = "#FF3355", CYAN = "#22D3EE";

// Big italic poster type with the red / cyan split.
function glitchText(ctx: Ctx, text: string, x: number, y: number, font: string, colour = BONE, split = 6) {
  ctx.font = font;
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = RED; ctx.fillText(text, x - split, y);
  ctx.fillStyle = CYAN; ctx.fillText(text, x + split, y);
  ctx.globalAlpha = 1;
  ctx.fillStyle = colour; ctx.fillText(text, x, y);
}

// A boxed label: filled (bg) or outlined (border), mono text.
function box(ctx: Ctx, text: string, x: number, y: number, opts: { font: string; fg: string; bg?: string; border?: string; padX?: number; h: number; align?: "left" | "right" }) {
  ctx.font = opts.font;
  const pad = opts.padX ?? 18;
  const w = ctx.measureText(text).width + pad * 2;
  const bx = opts.align === "right" ? x - w : x;
  if (opts.bg) { ctx.fillStyle = opts.bg; ctx.fillRect(bx, y, w, opts.h); }
  if (opts.border) { ctx.strokeStyle = opts.border; ctx.lineWidth = 3; ctx.strokeRect(bx, y, w, opts.h); }
  ctx.fillStyle = opts.fg; ctx.textAlign = "left";
  ctx.fillText(text, bx + pad, y + opts.h * 0.7);
  return w;
}

// A photo in black and white washed with the accent colour.
function duotone(img: HTMLImageElement, w: number, h: number, accent: string, strength = 0.9) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const x = c.getContext("2d")!;
  const scale = Math.max(w / img.width, h / img.height);
  const dw = img.width * scale, dh = img.height * scale;
  x.filter = "grayscale(1) contrast(1.25) brightness(0.95)";
  try { x.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh); } catch { /* blocked */ }
  x.filter = "none";
  x.globalCompositeOperation = "multiply"; x.globalAlpha = strength; x.fillStyle = accent; x.fillRect(0, 0, w, h);
  x.globalCompositeOperation = "screen"; x.globalAlpha = 0.18; x.fillRect(0, 0, w, h);
  return c;
}

// Fresh grain and a few glitch bars on top of everything drawn so far.
function finish(ctx: Ctx, accent: string) {
  const g = ctx.createImageData(W, H);
  for (let i = 0; i < g.data.length; i += 4) { const v = Math.random() * 255; g.data[i] = g.data[i + 1] = g.data[i + 2] = v; g.data[i + 3] = 14; }
  const gc = document.createElement("canvas"); gc.width = W; gc.height = H; gc.getContext("2d")?.putImageData(g, 0, 0);
  ctx.drawImage(gc, 0, 0);
  for (let i = 0; i < 9; i++) {
    const y = Math.random() * H, w = 80 + Math.random() * 260, x = Math.random() < 0.5 ? -20 : W - w + 20;
    ctx.fillStyle = Math.random() < 0.5 ? hexA(accent, 0.35) : "rgba(237,237,237,0.10)";
    ctx.fillRect(x, y, w, 2 + Math.random() * 5);
  }
}

// A small picture, or a static block with initials when there's none.
function thumbOr(ctx: Ctx, f: Fonts, img: HTMLImageElement | null, x: number, y: number, w: number, h: number, label: string, accent: string) {
  if (img) { cover(ctx, img, x, y, w, h, false, "rgba(237,237,237,0.25)", 2); return; }
  ctx.fillStyle = "#151517"; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = hexA(accent, 0.5); ctx.font = `700 ${Math.round(h * 0.38)}px ${f.mono}`; ctx.textAlign = "center";
  ctx.fillText((label.replace(/[^\p{L}\p{N} ]/gu, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("") || "SC").toUpperCase(), x + w / 2, y + h * 0.64);
  ctx.textAlign = "left";
  ctx.strokeStyle = "rgba(237,237,237,0.25)"; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, h);
}

function clipText(ctx: Ctx, text: string, max: number) {
  let t = text;
  if (ctx.measureText(t).width <= max) return t;
  while (t.length > 1 && ctx.measureText(t + "…").width > max) t = t.slice(0, -1);
  return t.trimEnd() + "…";
}

const n0 = (n: number) => n.toLocaleString("en-GB");
const pct1 = (a: number, b: number) => { if (!b) return "0%"; const p = (a / b) * 100; return p >= 100 ? "100%" : `${p.toFixed(1)}%`; };
const handle = (who?: string | null) => (who ? `@${who.replace(/\s+/g, "").toLowerCase()}` : null);

export type CollectionCardData = {
  artist: string; photo?: string | null; have: number; total: number;
  eras: { era: string; have: number; total: number; from?: number | null; to?: number | null; cover?: string | null }[];
  who?: string | null; accent?: string | null; url: string;
};

// One artist: "MY CHIEF KEEF//", the numbers, and the biggest eras.
export async function collectionCard(d: CollectionCardData): Promise<Blob | null> {
  const accent = d.accent ?? "#8B7CF6";
  const { c, ctx, f } = await setup(null);
  // The artist's photo on the right, washed purple, fading into the static.
  const photo = await loadImage(d.photo);
  if (photo) {
    const px = 430, py = 230, pw = W - px, ph = 820;
    ctx.drawImage(duotone(photo, pw, ph, accent), px, py);
    let g = ctx.createLinearGradient(px, 0, px + 280, 0);
    g.addColorStop(0, VOID); g.addColorStop(1, "rgba(11,11,12,0)");
    ctx.fillStyle = g; ctx.fillRect(px, py, 280, ph);
    g = ctx.createLinearGradient(0, py + ph - 300, 0, py + ph);
    g.addColorStop(0, "rgba(11,11,12,0)"); g.addColorStop(1, VOID);
    ctx.fillStyle = g; ctx.fillRect(px, py + ph - 300, pw, 300);
    g = ctx.createLinearGradient(0, py, 0, py + 120);
    g.addColorStop(0, VOID); g.addColorStop(1, "rgba(11,11,12,0)");
    ctx.fillStyle = g; ctx.fillRect(px, py, pw, 120);
  }
  // Top row: brand and the collector's handle.
  const top = topBar(ctx, f, d.who, accent) - 64;
  // Title, artist tag.
  const title = `MY ${d.artist.toUpperCase()}//`;
  const size = fitText(ctx, title, (s) => `italic ${s}px ${f.display}`, W - 128, 150, 70);
  glitchText(ctx, title, 64, top + 90 + size * 0.85, `italic ${size}px ${f.display}`);
  let y = top + 110 + size * 0.85;
  box(ctx, d.artist.toUpperCase(), 64, y, { font: `700 40px ${f.mono}`, fg: "#070707", bg: accent, h: 68, padX: 20 });
  // The three numbers.
  y += 180;
  const stat = (big: string, label: string) => {
    ctx.fillStyle = BONE; ctx.font = `italic 100px ${f.display}`; ctx.textAlign = "left"; ctx.fillText(big, 64, y);
    ctx.fillStyle = SMOKE; ctx.font = `28px ${f.mono}`;
    ctx.save(); ctx.letterSpacing = "6px"; ctx.fillText(label, 68, y + 40); ctx.restore();
    y += 160;
  };
  const doneN = d.eras.filter((e) => e.have >= e.total).length;
  stat(`${n0(d.have)} / ${n0(d.total)}`, "SONGS OWNED");
  stat(pct1(d.have, d.total), "COMPLETE");
  stat(`${doneN} / ${d.eras.length}`, "ERAS COMPLETE");
  // Eras: real ones first (biggest first), loose songs only if there's room.
  y -= 84;
  ctx.fillStyle = "rgba(237,237,237,0.3)"; ctx.fillRect(64, y, W - 128, 2);
  const loose = (e: { era: string }) => /^singles & loose songs$/i.test(e.era);
  // The 7 biggest, shown oldest first.
  const eras = [...d.eras.filter((e) => !loose(e)).sort((a, b) => b.total - a.total), ...d.eras.filter(loose)].slice(0, 7)
    .sort((a, b) => (loose(a) ? 1 : 0) - (loose(b) ? 1 : 0) || (a.from ?? 9999) - (b.from ?? 9999));
  const covers = await Promise.all(eras.map((e) => loadImage(e.cover)));
  const rowH = 58;
  eras.forEach((e, i) => {
    const ry = y + 12 + i * rowH;
    thumbOr(ctx, f, covers[i], 64, ry, 84, 52, e.era, accent);
    ctx.textAlign = "left"; ctx.fillStyle = BONE; ctx.font = `700 25px ${f.mono}`;
    ctx.fillText(clipText(ctx, e.era.toUpperCase(), 250), 168, ry + 24);
    const yrs = e.from ? (e.to && e.to !== e.from ? `${e.from} – ${e.to}` : String(e.from)) : "";
    if (yrs) { ctx.fillStyle = SMOKE; ctx.font = `22px ${f.mono}`; ctx.fillText(yrs, 168, ry + 50); }
    ctx.textAlign = "right"; ctx.fillStyle = BONE; ctx.font = `24px ${f.mono}`;
    ctx.fillText(`${e.have}/${e.total}`, 574, ry + 34);
    const p = e.total ? Math.min(1, e.have / e.total) : 0;
    ctx.fillStyle = "rgba(237,237,237,0.18)"; ctx.fillRect(586, ry + 18, 118, 18);
    ctx.fillStyle = GREEN; ctx.fillRect(586, ry + 18, 118 * p, 18);
    ctx.textAlign = "left"; ctx.fillStyle = BONE; ctx.font = `24px ${f.mono}`;
    ctx.fillText(pct1(e.have, e.total), 716, ry + 34);
    const [label, colour] = p >= 1 ? ["COMPLETE", GREEN] : p >= 0.85 ? ["NEAR COMPLETE", accent] : p >= 0.4 ? ["IN PROGRESS", GOLD] : ["EARLY", RED];
    box(ctx, label, W - 64, ry + 10, { font: `700 19px ${f.mono}`, fg: colour, border: colour, h: 34, padX: 9, align: "right" });
    ctx.fillStyle = "rgba(237,237,237,0.08)"; ctx.fillRect(64, ry + rowH - 4, W - 128, 1);
  });
  // The link.
  const uy = y + 12 + eras.length * rowH + 18;
  ctx.strokeStyle = accent; ctx.lineWidth = 3; ctx.strokeRect(64, uy, W - 128, 70);
  ctx.fillStyle = "rgba(7,7,7,0.6)"; ctx.fillRect(66, uy + 2, W - 132, 66);
  ctx.fillStyle = accent; ctx.font = `700 30px ${f.mono}`; ctx.textAlign = "left";
  ctx.fillText("↗", 88, uy + 46);
  ctx.save(); ctx.letterSpacing = "3px";
  ctx.fillText(clipText(ctx, d.url.replace(/^https?:\/\//, "").toUpperCase(), W - 260), 140, uy + 46);
  ctx.restore();
  finish(ctx, accent);
  return toBlob(c);
}

export type CollectionOverviewData = {
  who: string; avatar?: string | null; accent?: string | null; url: string;
  artists: { artist: string; photo: string | null; have: number; total: number }[];
};

// The whole collection: a collage of your top artists and the table.
export async function collectionOverviewCard(d: CollectionOverviewData): Promise<Blob | null> {
  const accent = d.accent ?? "#8B7CF6";
  const { c, ctx, f, logo } = await setup(null);
  const top = [...d.artists].sort((a, b) => b.have - a.have).slice(0, 7);
  // Collage: black-and-white photos over purple blocks, fading out at the bottom.
  const imgs = await Promise.all(top.map((a) => loadImage(a.photo)));
  const spots: [number, number, number, number][] = [
    [70, 190, 260, 300], [320, 160, 260, 330], [560, 190, 250, 300], [790, 170, 240, 320],
    [150, 420, 280, 310], [420, 400, 270, 330], [690, 420, 290, 310],
  ];
  imgs.forEach((img, i) => {
    if (!img) return;
    const [x, y, w, h] = spots[i];
    ctx.fillStyle = hexA(accent, 0.75); ctx.fillRect(x - 18 + (i % 2) * 30, y + 30, w * 0.7, h * 0.45);
    ctx.drawImage(duotone(img, w, h, "#ffffff", 0), x, y);
  });
  let g = ctx.createLinearGradient(0, 560, 0, 760);
  g.addColorStop(0, "rgba(11,11,12,0)"); g.addColorStop(1, VOID);
  ctx.fillStyle = g; ctx.fillRect(0, 560, W, 200);
  ctx.fillStyle = VOID; ctx.fillRect(0, 760, W, H - 760);
  g = ctx.createLinearGradient(0, 120, 0, 220);
  g.addColorStop(0, VOID); g.addColorStop(1, "rgba(11,11,12,0)");
  ctx.fillStyle = g; ctx.fillRect(0, 120, W, 100);
  ctx.fillStyle = VOID; ctx.fillRect(0, 0, W, 120);
  // Logo and line.
  if (logo) { const w = 380, h = (logo.height / logo.width) * w; ctx.drawImage(logo, (W - w) / 2, 50, w, h); }
  else { ctx.fillStyle = BONE; ctx.font = `italic 70px ${f.display}`; ctx.textAlign = "center"; ctx.fillText("STATIC-CUTS//", W / 2, 110); }
  ctx.fillStyle = SMOKE; ctx.font = `22px ${f.mono}`; ctx.textAlign = "center";
  ctx.save(); ctx.letterSpacing = "6px"; ctx.fillText("THE UNDERGROUND MUSIC ARCHIVE", W / 2, 160); ctx.restore();
  ctx.textAlign = "left";
  // Who.
  const av = await loadImage(d.avatar);
  const ay = 650;
  thumbOr(ctx, f, av, 80, ay, 160, 160, d.who, accent);
  ctx.strokeStyle = accent; ctx.lineWidth = 5; ctx.strokeRect(80, ay, 160, 160);
  ctx.fillStyle = BONE; ctx.font = `700 46px ${f.mono}`;
  ctx.fillText(clipText(ctx, handle(d.who) ?? d.who, W - 340), 270, ay + 58);
  box(ctx, "MY COLLECTION//", 262, ay + 84, { font: `700 34px ${f.mono}`, fg: "#070707", bg: accent, h: 60 });
  // Title and totals.
  const size = fitText(ctx, "MY COLLECTION//", (s) => `italic ${s}px ${f.display}`, W - 160, 176, 90);
  glitchText(ctx, "MY COLLECTION//", 80, 960, `italic ${size}px ${f.display}`);
  const songs = d.artists.reduce((a, x) => a + x.have, 0);
  const totals = `${n0(songs)} SONGS  •  ${d.artists.length} ARTISTS`;
  ctx.font = `italic 60px ${f.display}`;
  const tw = ctx.measureText(totals).width + 60;
  ctx.fillStyle = BONE; ctx.fillRect((W - tw) / 2, 995, tw, 84);
  ctx.fillStyle = "#070707"; ctx.textAlign = "center"; ctx.fillText(totals, W / 2, 1059);
  // Table.
  let y = 1130;
  ctx.fillStyle = SMOKE; ctx.font = `24px ${f.mono}`; ctx.textAlign = "left";
  ctx.save(); ctx.letterSpacing = "3px";
  ctx.fillText("#", 80, y); ctx.fillText("ARTIST", 140, y);
  ctx.textAlign = "center"; ctx.fillText("OWNED / TOTAL", 770, y); ctx.fillText("%", 962, y);
  ctx.restore();
  ctx.fillStyle = "rgba(237,237,237,0.35)"; ctx.fillRect(64, y + 14, W - 128, 2);
  y += 18;
  const rowH = 64;
  const thumbs = await Promise.all(top.map((a) => loadImage(a.photo)));
  top.forEach((a, i) => {
    const ry = y + i * rowH;
    ctx.textAlign = "left"; ctx.fillStyle = BONE; ctx.font = `28px ${f.mono}`;
    ctx.fillText(String(i + 1).padStart(2, "0"), 80, ry + 42);
    thumbOr(ctx, f, thumbs[i], 140, ry + 7, 80, 50, a.artist, accent);
    ctx.font = `700 29px ${f.mono}`; ctx.fillStyle = BONE;
    ctx.save(); ctx.letterSpacing = "2px";
    ctx.fillText(clipText(ctx, a.artist.toUpperCase(), 390), 240, ry + 30);
    ctx.restore();
    ctx.font = `22px ${f.mono}`; ctx.fillStyle = SMOKE;
    ctx.fillText(`${n0(a.have)} SONGS`, 242, ry + 56);
    ctx.textAlign = "center"; ctx.fillStyle = BONE; ctx.font = `30px ${f.mono}`;
    ctx.fillText(`${n0(a.have)} / ${n0(a.total)}`, 770, ry + 42);
    const p = a.total ? Math.floor((a.have / a.total) * 100) : 0;
    const done = a.have >= a.total;
    ctx.fillStyle = done ? GOLD : accent; ctx.fillRect(916, ry + 12, 90, 40);
    ctx.fillStyle = "#070707"; ctx.font = `700 26px ${f.mono}`; ctx.fillText(`${Math.min(100, p)}%`, 961, ry + 41);
    ctx.fillStyle = "rgba(237,237,237,0.12)"; ctx.fillRect(64, ry + rowH - 1, W - 128, 1);
  });
  // Link.
  const uy = y + top.length * rowH + 22;
  ctx.strokeStyle = accent; ctx.lineWidth = 3; ctx.strokeRect(150, uy, W - 300, 64);
  ctx.fillRect(W - 150 - 64, uy, 3, 64);
  ctx.fillStyle = accent; ctx.font = `700 26px ${f.mono}`; ctx.textAlign = "left";
  ctx.save(); ctx.letterSpacing = "3px";
  ctx.fillText(clipText(ctx, d.url.replace(/^https?:\/\//, "").toUpperCase(), W - 420), 175, uy + 42);
  ctx.restore();
  ctx.font = `700 32px ${f.mono}`; ctx.textAlign = "center"; ctx.fillText("↗", W - 150 - 32, uy + 44);
  ctx.textAlign = "left";
  finish(ctx, accent);
  return toBlob(c);
}

// Share a picture (phones) or save it (computers).
export async function shareBlob(blob: Blob | null, fileName: string, title: string) {
  if (!blob) return false;
  const file = new File([blob], `${fileName}.png`, { type: "image/png" });
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  if (nav.canShare?.({ files: [file] })) {
    try { await nav.share({ files: [file], title }); return true; } catch { return false; }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${fileName}.png`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return true;
}
