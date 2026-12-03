// Fake phone + fake web host for the Local Cuts page. Port 5556.
const http = require("http"), fs = require("fs"), path = require("path"), url = require("url");
const T = __dirname;
let files = new Map(), known = new Set(), temps = new Map(), mode = "replace", writes = 0, folder0 = new Map();
function walk(dir, base = "") { for (const n of fs.readdirSync(dir)) { const p = path.join(dir, n), r = base ? `${base}/${n}` : n; if (fs.statSync(p).isDirectory()) walk(p, r); else folder0.set(r, fs.readFileSync(p)); } }
function reset() { folder0 = new Map(); walk(path.join(T, "folder0")); files = new Map(folder0); known = new Set([...files].map(([r, b]) => `${r}|${b.length}`)); writes = 0; mode = "replace"; }
reset();
const AUDIO = /\.(mp3|m4a|flac|ogg|wav)$/i;
const bridge = `<script>
function sx(u, m, b) { const x = new XMLHttpRequest(); x.open(m || "GET", u, false); x.send(b || null); return x.responseText; }
window.__work = [];
window.StaticCutsApp = {
  version: () => "test", lcFolders: () => sx("/fs/folders"), lcSetMode: (m) => sx("/fs/setmode?m=" + m),
  lcChoose: () => {}, lcTidied: () => {}, lcWrite: () => "not used",
  lcList: (id) => fetch("/fs/list").then((r) => r.json()).then((v) => dispatchEvent(new CustomEvent("staticcuts-app-result", { detail: { id, ok: true, value: v } }))),
  lcTakePending: () => sx("/fs/take"),
  lcWriteWatch: (p, b, f, l) => sx("/fs/write?p=" + encodeURIComponent(p) + "&f=" + f + "&l=" + l, "POST", b),
  lcReplace: (r, n, b, f, l) => sx("/fs/replace?r=" + encodeURIComponent(r) + "&n=" + encodeURIComponent(n) + "&f=" + f + "&l=" + l, "POST", b),
  workStart: (t, d, n) => window.__work.push(["start", d, n]), workProgress: (t, d, n) => window.__work.push(["p", d, n]),
  workStop: () => window.__work.push(["stop"]), workInBackground: () => true,
};
</script>`;
const html = `<!doctype html><html><head><meta charset="utf-8">${bridge}</head><body><div id="root"></div><script src="/app.js"></script></body></html>`;
const body = (req) => new Promise((r) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => r(Buffer.concat(c))); });
http.createServer(async (req, res) => {
  const u = url.parse(req.url, true), q = u.query, send = (code, data, type = "application/json") => { res.writeHead(code, { "content-type": type }); res.end(typeof data === "string" || Buffer.isBuffer(data) ? data : JSON.stringify(data)); };
  try {
    if (u.pathname === "/" || u.pathname === "/local") return send(200, html, "text/html");
    if (u.pathname === "/app.js") return send(200, fs.readFileSync(path.join(T, "app.js")), "text/javascript");
    if (u.pathname === "/archive.json") return send(200, fs.readFileSync(path.join(T, "archive.json")));
    if (u.pathname.startsWith("/img/")) { const p = path.join(T, "img", path.basename(u.pathname)); return fs.existsSync(p) ? send(200, fs.readFileSync(p), "image/jpeg") : send(404, "no"); }
    if (u.pathname === "/api/img") { const p = path.join(T, "img", path.basename(String(q.u))); return fs.existsSync(p) ? send(200, fs.readFileSync(p), "image/jpeg") : send(404, "not found", "text/plain"); }
    if (u.pathname === "/__app/watched") { const b = files.get(String(q.rel)); return b ? send(200, b, "audio/mpeg") : send(404, "gone"); }
    if (u.pathname === "/fs/reset") { reset(); return send(200, { n: files.size }); }
    if (u.pathname === "/fs/folders") return send(200, { watch: "Music/Local-Cuts", library: null, mode });
    if (u.pathname === "/fs/setmode") { mode = q.m; return send(200, { watch: "Music/Local-Cuts", library: null, mode }); }
    if (u.pathname === "/fs/list") return send(200, [...files.keys()].filter((r) => AUDIO.test(r)));
    if (u.pathname === "/fs/take") { const p = [...files].filter(([r, b]) => AUDIO.test(r) && !known.has(`${r}|${b.length}`)).map(([r, b]) => { known.add(`${r}|${b.length}`); return r; }); return send(200, p); }
    if (u.pathname === "/fs/add") { const b = files.get(String(q.from)) ?? folder0.get(String(q.from)); files.set(String(q.to), Buffer.from(b)); return send(200, { ok: true }); }
    if (u.pathname === "/fs/stats") return send(200, { writes, files: files.size });
    if (u.pathname === "/fs/dump") {
      const out = path.join(T, "out"); fs.rmSync(out, { recursive: true, force: true });
      for (const [r, b] of files) { const p = path.join(out, r); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, b); }
      return send(200, { n: files.size });
    }
    if (u.pathname === "/fs/write") {
      const k = "w:" + q.p, chunk = Buffer.from((await body(req)).toString(), "base64");
      temps.set(k, Buffer.concat([q.f === "true" ? Buffer.alloc(0) : temps.get(k) ?? Buffer.alloc(0), chunk]));
      if (q.l === "true") { files.set(String(q.p), temps.get(k)); temps.delete(k); }
      return send(200, "", "text/plain");
    }
    if (u.pathname === "/fs/replace") {
      const rel = String(q.r), name = String(q.n).replace(/\//g, "-").trim(), k = "r:" + rel;
      const chunk = Buffer.from((await body(req)).toString(), "base64");
      temps.set(k, Buffer.concat([q.f === "true" ? Buffer.alloc(0) : temps.get(k) ?? Buffer.alloc(0), chunk]));
      if (q.l !== "true") return send(200, "{}");
      const old = files.get(rel); if (!old) return send(200, { error: `${rel} isn't there any more.` });
      const data = temps.get(k); temps.delete(k);
      files.delete(rel);
      const dir = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
      const base = name.replace(/\.[^.]+$/, ""), ext = name.includes(".") ? name.slice(name.lastIndexOf(".")) : "";
      let fin = name; for (let i = 2; files.has(dir ? `${dir}/${fin}` : fin) && i < 10; i++) fin = `${base} (${i})${ext}`;
      const nr = dir ? `${dir}/${fin}` : fin;
      files.set(nr, data); writes++;
      known.delete(`${rel}|${old.length}`); known.add(`${nr}|${data.length}`);
      return send(200, { rel: nr, size: data.length });
    }
    send(404, "nope", "text/plain");
  } catch (e) { send(500, String(e), "text/plain"); }
}).listen(5556, () => console.log("up"));
