const { chromium } = require("playwright");
const B = "http://localhost:5556";
(async () => {
  await fetch(B + "/fs/reset");
  const br = await chromium.launch(); const ctx = await br.newContext(); let p = await ctx.newPage(); await p.goto(B + "/local");
  await p.getByRole("button", { name: "Go//", exact: true }).click();
  await p.waitForTimeout(300);
  await p.evaluate(() => { window.__fail = 4; });
  await p.locator(".lc2-done").waitFor({ timeout: 300000 });
  console.log("run 1:", await p.locator(".lc2-card").first().innerText());
  console.log("note:", await p.locator(".lc-note-box.warn, .lc-desk-err").allInnerTexts());
  await p.close(); p = await ctx.newPage(); await p.goto(B + "/local");
  await p.getByRole("button", { name: "Go//", exact: true }).click(); await p.locator(".lc2-done").waitFor({ timeout: 300000 });
  console.log("run 2:", await p.locator(".lc2-card").first().innerText());
  await fetch(B + "/fs/dump"); await br.close();
})();
