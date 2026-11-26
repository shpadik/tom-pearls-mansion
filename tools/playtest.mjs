/**
 * Automated playtest for Tom Pearl's Mansion.
 *
 * Drives the real game in headless Chrome (software WebGL), checks the
 * mechanics actually work, and writes screenshots to shots/.
 *
 *   node tools/playtest.mjs            # desktop run
 *   node tools/playtest.mjs --mobile   # phone viewport run
 */
import puppeteer from "puppeteer-core";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const URL = process.env.GAME_URL ?? "http://127.0.0.1:3000/";
const OUT = "shots";
const mobile = process.argv.includes("--mobile");

function resolveChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const root = path.join(os.homedir(), ".agent-browser", "browsers");
  if (!fs.existsSync(root)) {
    throw new Error("No Chrome found. Set CHROME_PATH=/path/to/chrome (or chromium) and run again.");
  }
  const browsers = fs
    .readdirSync(root)
    .filter((d) => d.startsWith("chrome-"))
    .sort();
  return path.join(root, browsers.at(-1), "chrome");
}
const CHROME = resolveChrome();

fs.mkdirSync(OUT, { recursive: true });

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: [
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--enable-unsafe-swiftshader",
    "--window-size=1280,860",
    "--mute-audio",
    "--autoplay-policy=no-user-gesture-required",
  ],
  defaultViewport: mobile ? { width: 390, height: 844, isMobile: true, hasTouch: true } : { width: 1280, height: 800 },
  protocolTimeout: 120000,
});

const page = await browser.newPage();
const logs = [];
page.on("console", (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
page.on("requestfailed", (r) => logs.push(`[requestfailed] ${r.url()} ${r.failure()?.errorText}`));

const shot = async (name) => {
  const file = path.join(OUT, `${mobile ? "m" : "d"}-${name}.png`);
  await page.screenshot({ path: file });
  return file;
};

const state = () => page.evaluate(() => {
  const g = window.__tp;
  return {
    state: g.state,
    act: g.act,
    room: g.room,
    player: g.player,
    pearl: g.pearl,
    fuses: g.fuses,
    carrying: g.carrying,
    unlocked: g.unlocked,
    tapes: g.tapes,
    objective: g.objective,
    prompt: g.prompt,
    renderer: g.rendererInfo,
    pickups: g.pickups,
  };
});

try {
  await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(() => window.__tp && document.getElementById("boot")?.classList.contains("is-done"), {
    timeout: 30000,
  });
  await sleep(600);
  await shot("01-title");
  check("title screen boots", (await page.$("#title:not(.hidden)")) !== null);

  const before = await state();
  check("world geometry exists behind title", before.renderer.calls > 5, `${before.renderer.calls} draw calls, ${before.renderer.triangles} triangles`);

  // ── enter the game ───────────────────────────────────────────
  await page.click("#playBtn");
  await page
    .waitForFunction(() => window.__tp.state === "playing", { timeout: 15000 })
    .catch(() => undefined);
  await sleep(900);
  const start = await state();
  check("game starts", start.state === "playing", `state=${start.state}`);
  check("player spawns in the foyer", start.room === "foyer", `room=${start.room}`);
  check("objective shows", (start.objective ?? "").length > 5, start.objective ?? "");
  await shot("02-game");

  // ── movement ─────────────────────────────────────────────────
  await page.keyboard.down("KeyW");
  await sleep(900);
  await page.keyboard.up("KeyW");
  const moved = await state();
  const dist = Math.hypot(moved.player.x - start.player.x, moved.player.z - start.player.z);
  check("WASD moves the player", dist > 0.8, `${dist.toFixed(2)} m walked`);

  await page.keyboard.down("ShiftLeft");
  await page.keyboard.down("KeyW");
  await sleep(700);
  await page.keyboard.up("KeyW");
  await page.keyboard.up("ShiftLeft");
  const sprinted = await state();
  check("sprint drains stamina", sprinted.player.stamina < 0.99, `stamina=${sprinted.player.stamina.toFixed(2)}`);
  await shot("03-moved");

  // ── pickups: fuses ───────────────────────────────────────────
  const pickups = (await state()).pickups.filter((p) => p.kind === "fuse" && !p.taken);
  check("three fuses spawned", pickups.length === 3, `${pickups.length} found`);
  if (pickups.length) {
    await page.evaluate((p) => window.__tp.teleport(p.x, p.z), pickups[0]);
    await sleep(350);
    const prompt = (await state()).prompt;
    check("fuse shows an interact prompt", Boolean(prompt), prompt ?? "none");
    await page.keyboard.press("KeyE");
    await sleep(450);
    const afterFuse = await state();
    check("fuse can be picked up", afterFuse.carrying.fuses === 1, `carrying ${afterFuse.carrying.fuses}`);
    check("act two begins after the first fuse", afterFuse.act === "act2", `act=${afterFuse.act}`);
  }
  await shot("04-fuse");

  // ── hiding ───────────────────────────────────────────────────
  const spot = await page.evaluate(() => window.__tp.hiddenSpots[0]);
  await page.evaluate((s) => window.__tp.teleport(s.x, s.z + 1.1), spot);
  await sleep(400);
  const hidePrompt = (await state()).prompt;
  check("hiding spot shows a prompt", /hide/i.test(hidePrompt ?? ""), hidePrompt ?? "none");
  await page.keyboard.press("KeyE");
  await sleep(400);
  const hidden = await state();
  check("player can hide", Boolean(hidden.player.hidden), hidden.player.hidden ?? "not hidden");
  check("hidden changes the room readout", (await page.$eval("#roomName", (e) => e.textContent)) === "hidden");
  await page.keyboard.press("KeyE");
  await sleep(300);
  check("player can leave the hiding spot", !(await state()).player.hidden);

  // ── toilet lure ──────────────────────────────────────────────
  // send Pearl home first: a flush is ignored while she is already hunting
  await page.evaluate(() => window.__tp.calmPearl());
  await page.evaluate(() => window.__tp.teleport(20.8, 30.4));
  await sleep(300);
  await page.keyboard.press("KeyE");
  await sleep(700);
  const flushed = await state();
  check("toilet flush works", flushed.pearl !== null && ["investigate", "search"].includes(flushed.pearl.state), `pearl=${flushed.pearl?.state}`);
  await shot("05-toilet");

  // ── fuse box + door ──────────────────────────────────────────
  const box = await page.evaluate(() => window.__tp.fuseBox);
  await page.evaluate((b) => {
    window.__tp.calmPearl();
    window.__tp.teleport(b.x, b.z - 1.4);
    window.__tp.giveFuses(3);
  }, box);
  await sleep(350);
  const boxPrompt = (await state()).prompt;
  check("fuse box prompt appears", /power|fuse/i.test(boxPrompt ?? ""), boxPrompt ?? "none");
  await page.keyboard.press("KeyE");
  await sleep(600);
  const powered = await state();
  check("three fuses unlock the front door", powered.unlocked === true);
  check("act three begins", powered.act === "act3", `act=${powered.act}`);
  await shot("06-powered");

  // ── escape ───────────────────────────────────────────────────
  const exit = await page.evaluate(() => window.__tp.exit);
  await page.evaluate((e) => {
    window.__tp.calmPearl();
    window.__tp.teleport(e.x, e.z - 2.1);
  }, exit);
  await sleep(350);
  await page.keyboard.press("KeyE");
  await sleep(900);
  const escaped = await state();
  check("front door ends the run", escaped.state === "escaped", `state=${escaped.state}`);
  const endText = await page.$eval("#endCopy", (e) => e.textContent ?? "");
  check("ending screen has copy", endText.length > 40, `${endText.length} chars`);
  await shot("07-ending");

  // ── caught ───────────────────────────────────────────────────
  await page.click("#againBtn");
  await sleep(1200);
  const replay = await state();
  check("retry restarts the round", replay.state === "playing" && replay.fuses === 0, `fuses=${replay.fuses}`);
  await page.evaluate(() => window.__tp.pearlTo(window.__tp.player.x + 0.5, window.__tp.player.z));
  await sleep(1800);
  const caught = await state();
  check("Pearl catches the player", caught.state === "caught", `state=${caught.state}`);
  await shot("08-caught");

  // ── pause ────────────────────────────────────────────────────
  if (!mobile) {
    await page.click("#retryBtn");
    await sleep(1200);
    await page.keyboard.press("Escape");
    await sleep(500);
    check("escape pauses", (await state()).state === "paused");
    await page.click("#resumeBtn");
    await sleep(400);
    check("resume works", (await state()).state === "playing");
  }

  // ── touch controls ───────────────────────────────────────────
  if (mobile) {
    await page.click("#retryBtn");
    await sleep(1400);
    const touchVisible = await page.$eval("#touch", (e) => !e.classList.contains("hidden"));
    check("touch controls appear on phones", touchVisible);
    await shot("09-touch");
    const box = await page.$eval("#stickMove", (e) => {
      const r = e.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    const p0 = (await state()).player;
    await page.touchscreen.touchStart(box.x, box.y);
    await page.touchscreen.touchMove(box.x, box.y - 40);
    await sleep(700);
    await page.touchscreen.touchEnd();
    const p1 = (await state()).player;
    const movedTouch = Math.hypot(p1.x - p0.x, p1.z - p0.z);
    check("left stick moves the player", movedTouch > 0.25, `${movedTouch.toFixed(2)} m`);
    await shot("10-touch-moved");
  }

  const perf = await page.evaluate(async () => {
    const t0 = performance.now();
    let frames = 0;
    await new Promise((res) => {
      const tick = () => {
        frames++;
        if (performance.now() - t0 > 1500) res();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    return Math.round((frames / (performance.now() - t0)) * 1000);
  });
  check("frame rate in software rendering", perf > 3, `${perf} fps (headless swiftshader)`);
} catch (err) {
  check("playtest completed without throwing", false, String(err).slice(0, 300));
  await shot("error");
} finally {
  const errors = logs.filter((l) => l.includes("pageerror") || l.includes("[error]"));
  check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  if (logs.length) {
    fs.writeFileSync(path.join(OUT, `console-${mobile ? "mobile" : "desktop"}.log`), logs.join("\n"));
  }
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
}
