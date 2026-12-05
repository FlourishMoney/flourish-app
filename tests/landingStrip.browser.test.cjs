// tests/landingStrip.browser.test.cjs
// -----------------------------------------------------------------------------
// THE "REAL SCREENS FROM THE APP" STRIP LOADS WHEN IT SHOULD, AND THE HERO FORM STAYS PUT (PR #168 round 1).
//
// In Chromium, on the built page:
//   A. the strip (item 4)
//      A1 at page open (390 x 844 and 1440 x 900) nothing is requested from /store-screens/, and each frame is a
//         placeholder of the screenshot's shape whose accessible name is the caption;
//      A2 once the page is scrolled near the strip, all eight load (WebP in Chromium) and decode;
//      A3 a horizontal swipe through the strip, started as soon as the strip is on screen, reaches its end and
//         never shows a frame without its loaded image (complete, with its pixel size, sampled every animation frame
//         once the strip has moved, every frame not on screen at the start crossing it; round 3), and after the swipe img.decode()
//         resolves for all eight (round 2);
//      A4 without IntersectionObserver all eight load at page open;
//      A5 tapping a frame still opens the demo with the Canadian sample household.
//   B. the hero form's positions (item 5): at 390 x 844 the email field, the Join button and the consent line
//      (waitlist), and the main button and its line (signup open), sit where main 0bf195e has them, within 1 px,
//      measured after the web fonts and /api/founding have settled (the founding answer is held back 800 ms).
//      Also at 1440 x 900. The fonts are Google's, as on the live page: if they cannot load, B fails and says so.
//      document.fonts.check() is also true when a family is missing altogether, so B0 looks for a loaded FontFace
//      for each family, weight and style the hero uses, covering Latin text (round 2).
// -----------------------------------------------------------------------------
"use strict";
const { tempDir } = require("./_tmp.cjs"); // removed when this test ends, pass or fail
const { create } = require("./_runner.cjs");
const http = require("http");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff": "font/woff", ".woff2": "font/woff2", ".ico": "image/x-icon", ".mp4": "video/mp4" };
const CAPTIONS = ["Understand your money, not just track it", "Tap any number to see how it was worked out", "An AI coach that explains your numbers",
  "A weekly 15-minute money meeting", "See how your balance could change over 90 days", "See your balance on bill days and paydays",
  "See how extra payments could change your payoff date", "Know what's due before payday"];
// Measured on main 0bf195e's build (2026-12-05), web fonts loaded, page y in CSS px.
const MAIN = {
  "390x844 waitlist": { email: 672.8, join: 733.8, consent: 792.8 },
  "390x844 signup open": { main: 650.8, line: 705.8 },
  "1440x900 waitlist": { email: 504, join: 504, consent: 567 },
  "1440x900 signup open": { main: 482, line: 537 },
};
const NOW = new Date("2026-12-05T12:00:00-05:00");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const t = create();
  let playwright;
  try { playwright = require("playwright"); } catch { t.ok(false, "playwright is installed"); t.summary("LANDING STRIP (browser)"); return; }
  const dist = tempDir("landingstrip");
  execFileSync(process.platform === "win32" ? "npx.cmd" : "npx", ["vite", "build", "--outDir", dist, "--emptyOutDir", "--logLevel", "warn"],
    { cwd: ROOT, stdio: "inherit", env: { ...process.env, VITE_SUPABASE_URL: "https://placeholder.invalid", VITE_SUPABASE_PUBLISHABLE_KEY: "placeholder" } });
  const server = http.createServer((req, res) => {
    let f = path.join(dist, decodeURIComponent(req.url.split("?")[0]));
    if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dist, "index.html");
    res.writeHead(200, { "Content-Type": MIME[path.extname(f)] || "application/octet-stream" });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await playwright.chromium.launch();

  // A page at a size, with /api/founding answered (after `delay` ms) and the first-visit intro marked as seen.
  // `fonts`: "web" loads Google Fonts as the live page does; otherwise they are answered empty (fallback fonts).
  const open = async ({ width, height, open: openSignup = false, delay = 0, fonts = "none", noIO = false }) => {
    const mobile = width < 760;
    const ctx = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile });
    await ctx.clock.install({ time: NOW });
    await ctx.addInitScript((noIO) => {
      try { localStorage.setItem("flourish_first_visit_done", "1"); localStorage.setItem("flourish_tour_done", "1"); } catch (e) {}
      if (noIO) { try { delete window.IntersectionObserver; } catch (e) {} window.IntersectionObserver = undefined; }
    }, noIO);
    if (fonts !== "web") await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 204, body: "" }));
    await ctx.route(/clarity\.ms|plausible\.io/, (r) => r.fulfill({ status: 204, body: "" }));
    let founding = 0;
    await ctx.route("**/api/founding", async (r) => { if (delay) await sleep(delay); founding++; r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ spotsLeft: 49, openSignup }) }); });
    await ctx.route("**/api/beta", (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' }));
    const page = await ctx.newPage();
    page.setDefaultTimeout(20000);
    const strip = [];
    page.on("request", (r) => { const m = r.url().match(/\/store-screens\/[^?#]+/); if (m) strip.push(m[0]); });
    await page.goto(base, { waitUntil: "load" });
    await page.getByText("Real screens from the app.").waitFor();
    return { ctx, page, strip, foundingAnswers: () => founding };
  };
  const frames = (page) => page.evaluate(() => [...document.querySelectorAll(".fll-proof .fll-shot")].map((s) => {
    const img = s.querySelector("img"), wait = s.querySelector(".fll-frame-wait");
    return { img: !!img, src: img ? img.currentSrc.replace(location.origin, "") : null, ok: !!img && img.complete && img.naturalWidth === 660 && img.naturalHeight === 1434,
      wait: wait ? { role: wait.getAttribute("role"), name: wait.getAttribute("aria-label"), ratio: Math.round(wait.getBoundingClientRect().height / wait.getBoundingClientRect().width * 1000) / 1000 } : null };
  }));
  const allDecoded = (page) => page.evaluate(() => Promise.all([...document.querySelectorAll(".fll-proof img")].map((i) => i.decode().then(() => i.naturalWidth === 660, () => false))).then((r) => r.length === 8 && r.every(Boolean)));
  const waitLoaded = (page) => page.waitForFunction(() => { const i = [...document.querySelectorAll(".fll-proof img")]; return i.length === 8 && i.every((x) => x.complete && x.naturalWidth > 0); }, null, { timeout: 15000 }).then(() => true, () => false);

  // ── A1, A2: nothing at page open; all eight once the strip is near ──────────────────────────────
  for (const [width, height] of [[390, 844], [1440, 900]]) {
    const tag = `${width}x${height}`;
    const { ctx, page, strip } = await open({ width, height });
    try {
      await page.waitForLoadState("networkidle").catch(() => {});
      await page.waitForTimeout(1000);
      t.eq(strip, [], `A1 ${tag}: nothing is requested from /store-screens/ at page open`);
      const f = await frames(page);
      t.ok(f.length === 8 && f.every((x, k) => !x.img && x.wait && x.wait.role === "img" && x.wait.name === CAPTIONS[k] && Math.abs(x.wait.ratio - 1434 / 660) < 0.01),
        `A1b ${tag}: each of the eight frames is a placeholder of the screenshot's shape, named by its caption (${JSON.stringify(f.map((x) => x.wait && x.wait.ratio))})`);
      const names = await page.locator(".fll-proof button.fll-shot-btn").evaluateAll((b) => b.map((x) => x.getAttribute("aria-label")));
      t.eq(names, CAPTIONS.map((c) => `${c}: try the interactive demo`), `A1c ${tag}: each frame is still the button that opens the demo, with the same name`);
      await page.locator(".fll-proof").scrollIntoViewIfNeeded();
      t.ok(await waitLoaded(page), `A2 ${tag}: scrolled near, all eight load`);
      t.ok(await allDecoded(page), `A2b ${tag}: …and decode, at 660 x 1434`);
      const after = await frames(page);
      t.eq(after.map((x) => x.src), CAPTIONS.map((c, k) => `/store-screens/0${k + 1}.webp`), `A2c ${tag}: Chromium takes the WebP of each, in order`);
      t.eq([...new Set(strip)].sort(), CAPTIONS.map((c, k) => `/store-screens/0${k + 1}.webp`), `A2d ${tag}: the eight WebP files are fetched, and no PNG`);
    } catch (e) { t.ok(false, `A ${tag}: ${String(e.message).split("\n")[0].slice(0, 160)}`); }
    await ctx.close();
  }

  // ── A3: a horizontal swipe as soon as the strip is on screen shows no empty frame (390 x 844) ───────
  // The swipe is horizontal wheel input over the strip, one step a frame. Round 3: a CDP touch scroll gesture
  // (Input.synthesizeScrollGesture) moved the strip on macOS but not at all on GitHub's Linux runner, and A3b then
  // passed without testing anything. Wheel input scrolls on both, and A3b now counts only samples taken after the
  // strip has moved, and needs every frame that was off screen at the start to cross it.
  {
    const { ctx, page } = await open({ width: 390, height: 844 });
    try {
      // Scroll down the way a thumb does, 120 px a frame, until the strip's top is in the lower half of the screen.
      for (let k = 0; k < 200; k++) {
        const top = await page.evaluate(() => document.querySelector(".fll-proof").getBoundingClientRect().top);
        if (top < 844 * 0.6) break;
        await page.mouse.wheel(0, 120);
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
      }
      // Sample every animation frame until the swipe has settled. A sample counts only once the strip has moved
      // from where it started; in it, every frame on screen must show its loaded image.
      await page.evaluate(() => {
        const p = document.querySelector(".fll-proof");
        const on = (el) => { const r = el.getBoundingClientRect(); return r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight; };
        const caps = (list) => list.map((x) => x.querySelector(".fll-cap").textContent);
        // Frames already on screen before the swipe; every other frame must cross the screen after it moves.
        const s = { start: p.scrollLeft, samples: 0, moved: 0, empty: [], seen: [], before: caps([...p.querySelectorAll(".fll-shot")].filter(on)) };
        window.__strip = s; window.__sampling = true;
        const tick = () => {
          if (!window.__sampling) return;
          s.samples++;
          if (p.scrollLeft !== s.start) {
            s.moved++;
            for (const shot of p.querySelectorAll(".fll-shot")) {
              if (!on(shot)) continue;
              const cap = shot.querySelector(".fll-cap").textContent;
              if (!s.seen.includes(cap)) s.seen.push(cap);
              const img = shot.querySelector("img");
              if (!img || !img.complete || !img.naturalWidth) s.empty.push([s.moved, cap]);
            }
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      const box = await page.locator(".fll-proof").boundingBox();
      await page.mouse.move(Math.round(box.x + box.width / 2), Math.round(Math.min(box.y + 150, 800)));
      const atEnd = () => page.evaluate(() => { const p = document.querySelector(".fll-proof"); return p.scrollLeft >= p.scrollWidth - p.clientWidth - 2; });
      for (let k = 0; k < 40 && !(await atEnd()); k++) {
        await page.mouse.wheel(240, 0);
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
      }
      // Settled: scrollLeft unchanged for 10 frames in a row (at most 300 frames).
      await page.evaluate(() => new Promise((ok) => {
        const p = document.querySelector(".fll-proof"); let last = -1, still = 0, n = 0;
        const f = () => { if (p.scrollLeft === last) still++; else { still = 0; last = p.scrollLeft; } if (still >= 10 || ++n > 300) ok(); else requestAnimationFrame(f); };
        requestAnimationFrame(f);
      }));
      const res = await page.evaluate(() => { window.__sampling = false; const p = document.querySelector(".fll-proof");
        return { ...window.__strip, left: p.scrollLeft, max: p.scrollWidth - p.clientWidth }; });
      t.ok(res.left >= res.max - 2 && res.max > 1000, `A3 the swipe reaches the end of the strip (${Math.round(res.left)} of ${res.max} px, from ${Math.round(res.start)})`);
      const unseen = CAPTIONS.filter((c) => !res.seen.includes(c) && !res.before.includes(c));
      t.ok(res.moved >= 8 && res.seen.length > res.before.length && unseen.length === 0 && res.empty.length === 0,
        `A3b while the strip moves, no frame on screen is ever without its loaded image, and every frame not on screen at the start crosses it (complete, with its pixel size; ${res.moved} of ${res.samples} samples after it moved, ${res.before.length} on screen at the start, ${res.seen.length} seen while moving, ${unseen.length} never seen${unseen.length ? `: ${JSON.stringify(unseen)}` : ""}, ${res.empty.length} empty${res.empty.length ? `: ${JSON.stringify(res.empty.slice(0, 3))}` : ""})`);
      t.ok(await allDecoded(page), "A3c …and after the swipe img.decode() resolves for all eight, at 660 x 1434");
    } catch (e) { t.ok(false, `A3: ${String(e.message).split("\n")[0].slice(0, 160)}`); }
    await ctx.close();
  }

  // ── A4: no IntersectionObserver: all eight at page open ─────────────────────────────────────────
  {
    const { ctx, page, strip } = await open({ width: 390, height: 844, noIO: true });
    try {
      t.eq(await page.evaluate(() => typeof window.IntersectionObserver), "undefined", "A4 (this page has no IntersectionObserver)");
      t.ok(await waitLoaded(page) && await allDecoded(page), "A4b without IntersectionObserver all eight load and decode at page open, without scrolling");
      t.eq(await page.evaluate(() => Math.round(scrollY)), 0, "A4c …the page is still at its top");
      t.eq([...new Set(strip)].length, 8, "A4d …eight files fetched");
    } catch (e) { t.ok(false, `A4: ${String(e.message).split("\n")[0].slice(0, 160)}`); }
    await ctx.close();
  }

  // ── A5: tapping a frame opens the demo ──────────────────────────────────────────────────────────
  {
    const { ctx, page } = await open({ width: 390, height: 844 });
    try {
      await page.locator(".fll-proof").scrollIntoViewIfNeeded();
      await waitLoaded(page);
      await page.getByRole("button", { name: `${CAPTIONS[2]}: try the interactive demo`, exact: true }).tap();
      await page.getByText("Demo mode", { exact: false }).first().waitFor({ timeout: 15000 });
      t.ok(await page.getByText("Hey Alex", { exact: false }).first().isVisible().catch(() => false), "A5 tapping the third frame opens the demo with the Canadian sample household");
    } catch (e) { t.ok(false, `A5 tapping a frame opens the demo: ${String(e.message).split("\n")[0].slice(0, 160)}`); }
    await ctx.close();
  }

  // ── B: the hero form sits where main has it (web fonts, founding answer held back) ─────────────────
  for (const [width, height] of [[390, 844], [1440, 900]]) {
    for (const openSignup of [false, true]) {
      const tag = `${width}x${height} ${openSignup ? "signup open" : "waitlist"}`;
      const { ctx, page, foundingAnswers } = await open({ width, height, open: openSignup, delay: 800, fonts: "web" });
      try {
        await page.evaluate(() => document.fonts.ready);
        // The faces the hero and its form use: the headline (Playfair 900), its italic part (Playfair 700 italic), the
        // subhead and the field (Jakarta 400), the label and the lines (700), the button (800). Each must be a FontFace
        // in document.fonts with status "loaded" whose range covers Latin ("A", U+41) and whose weight is that weight
        // (or a range holding it).
        const NEED = [["Playfair Display", 900, "normal"], ["Playfair Display", 700, "italic"], ["Plus Jakarta Sans", 400, "normal"],
          ["Plus Jakarta Sans", 700, "normal"], ["Plus Jakarta Sans", 800, "normal"]];
        const missing = () => page.evaluate((need) => {
          const covers = (range, cp) => range.split(",").some((r) => { const [a, b] = r.trim().replace(/^U\+/i, "").split("-").map((x) => parseInt(x.replace(/^U\+/i, ""), 16)); return cp >= a && cp <= (Number.isNaN(b) || b === undefined ? a : b); });
          const has = ([family, weight, style]) => [...document.fonts].some((f) => {
            const fam = f.family.replace(/^["']|["']$/g, ""), w = String(f.weight).split(/\s+/).map(Number);
            return f.status === "loaded" && fam === family && f.style === style && (w.length === 1 ? w[0] === weight : weight >= w[0] && weight <= w[1]) && covers(f.unicodeRange, 0x41);
          });
          return need.filter((n) => !has(n)).map((n) => n.join(" "));
        }, NEED);
        let gone = NEED.map((n) => n.join(" "));
        for (let k = 0; k < 75 && gone.length; k++) { gone = await missing(); if (gone.length) await sleep(200); }
        t.eq(gone, [], `B0 ${tag}: a loaded Google Fonts face for each of ${NEED.map((n) => n.join(" ")).join(", ")} (needed for this check)`);
        for (let k = 0; k < 40 && foundingAnswers() < 1; k++) await sleep(100);
        await page.waitForTimeout(600);
        const m = await page.evaluate(() => {
          const y = (e) => (e ? Math.round((e.getBoundingClientRect().y + scrollY) * 10) / 10 : null);
          const form = document.querySelector(".fll-hero-form");
          return { email: y(form.querySelector("input[type=email]")), join: y(form.querySelector("button")), consent: y(form.querySelector(".fll-consent")), main: y(form.querySelector("button")), line: y(document.querySelector(".fll-trial-line")) };
        });
        const want = MAIN[tag];
        const got = Object.fromEntries(Object.keys(want).map((k) => [k, m[k]]));
        t.ok(foundingAnswers() === 1 && Object.keys(want).every((k) => m[k] !== null && Math.abs(m[k] - want[k]) <= 1),
          `B ${tag}: ${Object.keys(want).join(", ")} at main's positions within 1 px (main ${JSON.stringify(want)}, here ${JSON.stringify(got)})`);
      } catch (e) { t.ok(false, `B ${tag}: ${String(e.message).split("\n")[0].slice(0, 160)}`); }
      await ctx.close();
    }
  }

  await browser.close();
  server.close();
  t.summary("LANDING STRIP (browser)");
})();
