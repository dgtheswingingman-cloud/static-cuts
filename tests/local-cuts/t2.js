// Scenarios after a first run: run again (same phone), run on a "fresh install",
// stop halfway and reopen, new songs arriving mid-run.
const { chromium } = require("playwright");
const B = "http://localhost:5556";
const stats = async () => JSON.parse(await (await fetch(B + "/fs/stats")).text());
async function open(ctx) {
  const p = await ctx.newPage(); p.errs = [];
  p.on("pageerror", (e) => p.errs.push(String(e)));
  await p.goto(B + "/local"); return p;
}
const go = (p) => p.getByRole("button", { name: "Go", exact: true });
async function runToDone(p, timeout = 300000) {
  await p.locator(".lc-run-done").waitFor({ timeout });
  return p.locator(".lc-run-done p").innerText();
}
(async () => {
  const which = process.argv[2];
  const br = await chromium.launch();
  if (which === "again") {
    await fetch(B + "/fs/reset");
    const ctx = await br.newContext(); let p = await open(ctx);
    await go(p).waitFor(); await go(p).click(); console.log("run 1:", await runToDone(p));
    const w1 = (await stats()).writes;
    await p.close(); p = await open(ctx);
    await go(p).waitFor({ timeout: 20000 }); await go(p).click(); console.log("run 2 (same phone):", await runToDone(p), "| extra writes:", (await stats()).writes - w1);
    const ctx2 = await br.newContext(); const p2 = await open(ctx2);
    await go(p2).waitFor({ timeout: 20000 }); await go(p2).click(); console.log("run 3 (fresh install):", await runToDone(p2), "| extra writes:", (await stats()).writes - w1);
  }
  if (which === "interrupt") {
    await fetch(B + "/fs/reset");
    const ctx = await br.newContext(); let p = await open(ctx);
    await go(p).waitFor(); await go(p).click();
    while ((await stats()).writes < 120) await new Promise((r) => setTimeout(r, 100));
    console.log("closing the app at", (await stats()).writes, "writes");
    await p.close();
    p = await open(ctx);
    console.log("reopened:", await p.locator(".lc-run, .lc-go").first().innerText().catch(() => "?"));
    console.log("finished:", await runToDone(p), "| writes:", (await stats()).writes, "| errors:", p.errs.slice(0, 3));
  }
  if (which === "newsongs") {
    await fetch(B + "/fs/reset");
    const ctx = await br.newContext(); const p = await open(ctx);
    await go(p).waitFor(); await go(p).click();
    while ((await stats()).writes < 60) await new Promise((r) => setTimeout(r, 100));
    for (let i = 0; i < 5; i++) await fetch(`${B}/fs/add?from=${encodeURIComponent("PlayboiCarti/song 0 (remix) [CDQ].mp3")}&to=${encodeURIComponent(`New/playboi carti - song ${3 + i * 7}.mp3`)}`);
    await p.evaluate(() => window.dispatchEvent(new Event("staticcuts-new-files")));
    console.log("finished:", await runToDone(p));
    // wait for any follow-up job
    await new Promise((r) => setTimeout(r, 4000));
    console.log("after:", await p.locator(".lc-run-done p, .lc-run").first().innerText());
  }
  await fetch(B + "/fs/dump");
  await br.close();
})().catch((e) => { console.error("FAIL", e.message); process.exit(1); });
