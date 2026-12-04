// Scenario 1: open the app, press Go, wait for Done.
const { chromium } = require("playwright");
const B = "http://localhost:5556";
(async () => {
  await fetch(B + "/fs/reset");
  const br = await chromium.launch(); const ctx = await br.newContext(); const p = await ctx.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(String(e))); p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  await p.goto(B + "/local");
  await p.getByRole("button", { name: "Go//", exact: true }).waitFor({ timeout: 20000 });
  const t0 = Date.now();
  await p.getByRole("button", { name: "Go//", exact: true }).click();
  await p.locator(".lc2-done").waitFor({ timeout: 300000 });
  console.log("done in", Math.round((Date.now() - t0) / 1000), "s:", await p.locator(".lc2-card").first().innerText());
  console.log("stats", await (await fetch(B + "/fs/stats")).text());
  console.log("errors", errs.slice(0, 5));
  await fetch(B + "/fs/dump");
  await br.close();
})().catch((e) => { console.error("FAIL", e.message); process.exit(1); });
