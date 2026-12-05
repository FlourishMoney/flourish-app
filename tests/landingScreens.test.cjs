// tests/landingScreens.test.cjs
// -----------------------------------------------------------------------------
// THE LANDING PAGE'S "REAL APP" STRIP AND ITS FOLDER AGREE (landing-screens, item 4).
//
// The strip showed June screenshots for months after the app changed, and three of its files only
// existed because nothing checked. Since 2026-12-04 (landing-understand) the strip is the 1.1.9 App Store
// set, in its upload order, from public/store-screens (WebP plus a PNG fallback). Now:
//   1. every screen the strip references exists in public/store-screens as .webp and .png, at 660 x 1434;
//   2. nothing is left in public/store-screens that the strip does not reference;
//   3. public/app-screens keeps only what still uses it: the AI pages' screenshot links and the hero's card,
//      and the capture script regenerates exactly those (npm run screens:landing);
//   4. the strip keeps its alt text (the caption), size attributes and the sample-data line; its frames are
//      placeholders of the same shape and name until an observer sees the strip near view, then full pictures (4e);
//   7. the PNG and WebP files stay inside a size budget (round 1 item 10).
// These are source and file checks: what the browser actually requests and shows is landingStrip.browser.test.
// -----------------------------------------------------------------------------
"use strict";
const { create } = require("./_runner.cjs");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const APP = fs.readFileSync(path.join(ROOT, "src", "App.jsx"), "utf8");
const DIR = path.join(ROOT, "public", "app-screens");
const STORE = path.join(ROOT, "public", "store-screens");

// Width and height from a JPEG's SOF marker (or a PNG's IHDR), without a dependency.
function imageSize(file) {
  const b = fs.readFileSync(file);
  if (b[0] === 0x89 && b.toString("ascii", 1, 4) === "PNG") return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") {
    const kind = b.toString("ascii", 12, 16);
    if (kind === "VP8X") return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    if (kind === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    if (kind === "VP8L") { const v = b.readUInt32LE(21); return { width: 1 + (v & 0x3fff), height: 1 + ((v >> 14) & 0x3fff) }; }
    return null;
  }
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const marker = b[i + 1], len = b.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
    i += 2 + len;
  }
  return null;
}

(async () => {
  const t = create();
  const start = APP.indexOf('<div className="fll-proof" ref={setProofEl}>'), end = APP.indexOf("</div>\n          </div>", start);
  const strip = APP.slice(start, end + 30);
  const entries = [...strip.matchAll(/\["\/store-screens\/([^"]+)",\s*"([^"]+)"\]/g)].map(m => ({ file: m[1], cap: m[2] }));
  t.ok(start > 0 && entries.length === 8, `0 the strip is found and lists eight screens (${entries.length})`);
  t.eq(entries.map(e => e.file), ["01", "02", "03", "04", "05", "06", "07", "08"], "0b …the 1.1.9 App Store set, 01 to 08, in its upload order");

  // ── 1, 2. The strip and public/store-screens agree ─────────────────────────────────────────────
  const onDisk = fs.readdirSync(STORE).filter(f => !f.startsWith(".")).sort();
  const referenced = entries.flatMap(e => [`${e.file}.png`, `${e.file}.webp`]).sort();
  t.eq(referenced.filter(f => !onDisk.includes(f)), [], "1 every screen the strip references exists in public/store-screens, as WebP and as PNG");
  t.eq(onDisk.filter(f => !referenced.includes(f)), [], "2 nothing is left in public/store-screens that the strip does not reference");
  for (const f of referenced.filter(x => onDisk.includes(x))) {
    t.eq(imageSize(path.join(STORE, f)), { width: 660, height: 1434 }, `1b ${f} is 660 x 1434, half the 1320 x 2868 store size`);
  }
  const rest = APP.slice(0, start) + APP.slice(end);
  t.eq([...rest.matchAll(/app-screens\/[\w.-]+/g)].map(m => m[0]).sort(), ["app-screens/hero-card.jpg", "app-screens/hero-card.jpg"],
    "1c outside the strip, App.jsx points into app-screens only at the hero's card (the demo button and the plain image)");
  t.ok(!/store-screens/.test(rest), "1d …and into store-screens nowhere but the strip");

  // ── 3. public/app-screens: what still uses it, and the capture script makes exactly that ──────────
  const ai = fs.readFileSync(path.join(ROOT, "scripts", "ai-pages.mjs"), "utf8");
  const aiShots = [...new Set([...ai.matchAll(/"\/app-screens\/([\w.-]+)"/g)].map(m => m[1]))].sort();
  const shots = fs.readdirSync(DIR).filter(f => !f.startsWith(".")).sort();
  t.eq(shots, [...aiShots, "hero-card.jpg"].sort(), "3a public/app-screens holds the AI pages' four screenshot links and the hero's card, cut from home.jpg, and nothing else");
  for (const f of aiShots.filter(x => shots.includes(x))) t.eq(imageSize(path.join(DIR, f)), { width: 680, height: 1474 }, `3a2 ${f} is 680 x 1474, the capture's size`);
  const script = fs.readFileSync(path.join(ROOT, "scripts", "capture-landing-screens.mjs"), "utf8");
  const made = [...script.slice(script.indexOf("LANDING_SCREENS"), script.indexOf("];", script.indexOf("LANDING_SCREENS"))).matchAll(/file: "([^"]+)"/g)].map(m => m[1]).sort();
  t.eq(made, aiShots, "3 npm run screens:landing regenerates exactly the screenshots the AI pages link");
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  t.eq(pkg.scripts["screens:landing"], "node scripts/capture-landing-screens.mjs && node scripts/crop-hero-card.mjs", "3b the npm script runs it, then cuts the hero's card from the new home.jpg");
  // The hero's card: a crop of home.jpg, never redrawn.
  const crop = fs.readFileSync(path.join(ROOT, "scripts", "crop-hero-card.mjs"), "utf8");
  t.ok(/export const SOURCE = path\.join\(ROOT, "public", "app-screens", "home\.jpg"\);/.test(crop) && /export const CROP = \{ x: 28, y: 252, width: 624, height: 524 \};/.test(crop)
    && /page\.screenshot\(\{ path: OUT, type: "jpeg", quality: 90, clip: CROP \}\)/.test(crop) && /SOURCE_SIZE\.width/.test(crop),
    "3e the hero card is cut from home.jpg at a fixed rectangle, at the capture's own pixel size, and the script stops on a capture of another size");
  t.eq(imageSize(path.join(DIR, "hero-card.jpg")), { width: 624, height: 524 }, "3f hero-card.jpg is the 624 x 524 crop");
  t.ok(/deviceScaleFactor: SCALE/.test(script) && /const SCALE = 3;/.test(script) && /const SIZE = \{ width: 680, height: 1474 \};/.test(script)
    && /sampleLabelInFrame/.test(script), "3c it captures at device scale factor 3, saves 680 x 1474, and refuses a screen without the sample-data label");
  t.ok(/npm run screens:landing/.test(fs.readFileSync(path.join(ROOT, "docs", "ops", "OPERATING-PLAN.md"), "utf8")), "3d the release checklist says to run it after a merged UI change");

  // ── 4. The strip's markup ──────────────────────────────────────────────────────────────────────
  // The captions are the 1.1.9 store set's captions, word for word (2026-12-04).
  t.eq(entries.map(e => e.cap), ["Understand your money, not just track it", "Tap any number to see how it was worked out", "An AI coach that explains your numbers",
    "A weekly 15-minute money meeting", "See how your balance could change over 90 days", "See your balance on bill days and paydays",
    "See how extra payments could change your payoff date", "Know what's due before payday"], "4a the captions, in order");
  t.ok(/<source type="image\/webp" srcSet=\{`\$\{src\}\.webp`\} \/>/.test(strip) && /<img src=\{`\$\{src\}\.png`\} alt=\{cap\} loading="eager" decoding="async" fetchPriority="low" width=\{660\} height=\{1434\} \/>/.test(strip)
    && /<div className="fll-cap">\{cap\}<\/div>/.test(strip), "4b WebP with a PNG fallback; alt text is the caption, and the caption is the line under it; width and height are set; loading is eager, decoding async and fetch priority low");
  // 4e (2026-12-05, round 1): the strip's frames are placeholders until it is near view. loading="lazy" alone let Chrome
  // fetch all eight on a 1440 x 900 screen at page open. The ref is a callback ref kept in state, so the observer
  // attaches even when the strip mounts after the effect's first run. The browser behaviour: landingStrip.browser.test.
  const auth = APP.slice(APP.indexOf("function AuthScreen("), start);
  t.ok(APP.includes('<div className="fll-proof" ref={setProofEl}>') && /const \[proofEl, setProofEl\] = useState\(null\);/.test(auth)
    && /const \[proofNear, setProofNear\] = useState\(false\);/.test(auth) && /const el = proofEl;/.test(auth) && /\}, \[proofEl, proofNear\]\);/.test(auth)
    && /new IntersectionObserver\(\(entries\) => \{ if \(entries\.some\(\(e\) => e\.isIntersecting\)\) setProofNear\(true\); \}, \{ rootMargin: "300px 0px" \}\)/.test(auth)
    && /typeof IntersectionObserver === "undefined"\) \{ setProofNear\(true\);/.test(auth),
    "4e the source sets the strip's pictures from one observer with a 300 px margin on a callback ref (effect on the element and proofNear), and at once without IntersectionObserver");
  t.ok(/const shot = proofNear \? \(/.test(strip) && /: <span className="fll-frame fll-frame-store fll-frame-wait" role="img" aria-label=\{cap\} \/>;/.test(strip)
    && /\.fll-frame-wait\{ aspect-ratio:660\/1434; background:#e7eee4; \}/.test(APP),
    "4f before then, each frame is a placeholder of the screenshot's shape with the caption as its accessible name");
  t.ok(/<p className="fll-sample">Example, sample data\.<\/p>/.test(APP.slice(start, start + 4000)), "4c one line under the strip: \"Example, sample data.\"");
  // 4d (narrowed 2026-12-04): not every figure on Today opens its working, so no caption may claim it freely. The one
  // exception is the approved store caption for screen 02, which shows the working of safe to spend; it is the app's
  // own claim, made by its own tips on Watch and Meet ("Tap any number to see how Flourish got it.").
  const ANY = "Tap any number to see how it was worked out";
  t.ok(entries.filter(e => /any number/i.test(e.cap)).every(e => e.cap === ANY && e.file === "02") && (APP.match(/Tap any number to see how Flourish got it\./g) || []).length >= 2,
    "4d no caption claims that any number can be tapped, but the approved store caption on screen 02, which the app's own tips say");

  // ── 5. The landing page's claims (A2) ────────────────────────────────────────────────────────
  // There is no Windows build, and What-If tests a handful of decision types, not "any".
  const fn = (name) => { const i = APP.indexOf(`function ${name}(`); return i < 0 ? "" : APP.slice(i, APP.indexOf("\n}\n", i)); };
  const landing = [fn("AuthScreen"), fn("WaitlistForm"), fs.readFileSync(path.join(ROOT, "src", "lib", "waitlistConsent.js"), "utf8"), fs.readFileSync(path.join(ROOT, "index.html"), "utf8")].join("\n");
  t.ok(landing.length > 20000 && /Real screens from the app\./.test(landing), "5 (the scan reads the landing page, its waitlist form and consent, and index.html)");
  t.ok(!/windows/i.test(landing), "5a the landing page never says Windows");
  t.ok(!/any money decision/i.test(landing), "5b …or \"any money decision\"");
  t.ok(!/Coming soon/i.test(landing) && (landing.match(/<StoreBadges\/>/g) || []).length === 1
    && /<h1 className="fll-h1">Understand your money, <em>not just track it\.<\/em><\/h1>/.test(landing)
    && /See what's safe to spend until payday, how the number adds up, and what to talk about at your weekly money meeting\./.test(landing)
    && /Test a decision, like a big purchase or an extra debt payment, and see the result before you commit\./.test(landing)
    && /Join the waitlist and we'll email you the moment flourish launches in Canada\./.test(landing), "5c no \"Coming soon\" (the store badges instead, landingStoreBadges.test), the hero, the What-If card and the waitlist line, word for word");

  // ── 6. landing-voc copy (2026-10-14) ─────────────────────────────────────────────────────────
  // The hero subline, word for word: Amanda's words of 2026-12-04 (landing-understand); before, the trial-first line of Oct 22.
  t.ok(/<p className="fll-sub">See what's safe to spend until payday, how the number adds up, and what to talk about at your weekly money meeting\.<\/p>/.test(landing),
    "6a the hero subline, word for word");
  {
    const form = landing.slice(landing.indexOf('<div className="fll-hero-form">'), landing.indexOf("{/* The price box"));
    // TRIAL_PLAN_FIRST (2026-11-10): the line is a placeholder while the switch is on; off, it is this line, word for word.
    const order = ["<TrialButton onClick={goSignup}", ': "Every feature free for 14 days. Also on iPhone and Android."}</p>', "<StoreBadges/>",
      "🔒 Bank connections are read-only. flourish can't move your money.", "<FoundingListLine"].map(x => form.indexOf(x));
    t.ok(order.every((x, i) => x >= 0 && (i === 0 || x > order[i - 1])), `6a2 the hero's column: the main button, its line, the badges, the read-only line, the founding line (${order.join(", ")})`);
    t.ok((landing.match(/🔒 Bank connections are read-only\. flourish can't move your money\./g) || []).length === 1, "6a3 the read-only line moved, not copied (once on the page)");
    const trial = APP.slice(APP.indexOf("function TrialButton("), APP.indexOf("\n}\n", APP.indexOf("function TrialButton(")));
    t.ok(trial.includes('>{tpfOn ? trialWords("trialfirst-get-started") : "Try flourish free for 14 days"}</button>') && /countLanding\("main_tap"/.test(trial) && /onClick\(\);/.test(trial), "6a4 the main button's words (today's; \"Get started\" while TRIAL_PLAN_FIRST is on); a tap is counted, then opens sign-up");
  }
  {
    const demoCol = landing.slice(landing.indexOf('<div className="fll-hero-demo">'), landing.indexOf("{/* Proof"));
    const iVideo = demoCol.indexOf("<LandingHowTo/>"), iSec = demoCol.indexOf("Sound familiar?"), iBtn = demoCol.indexOf('className="fll-demo"');
    t.ok(iVideo >= 0 && iSec > iVideo && iBtn > iSec, "6b \"Sound familiar?\" sits after the videos and before the demo button");
    const sec = demoCol.slice(iSec - 200, iBtn);
    const items = [...sec.matchAll(/<li>([^<]+)<\/li>/g)].map(m => m[1]);
    t.eq(items, ["The bank balance looks fine, but rent hasn't come out yet.", "The card payment leaves chequing a few days before payday.",
      'The app says "checking" and asks for a zip code.', "You spend more time fixing the budget than understanding it."], "6c its four items, word for word and in order");
    t.ok(/<h2 className="fll-walk-t" id="fll-familiar-t">Sound familiar\?<\/h2>/.test(sec) && /<p className="fll-walk-note">flourish starts from your paydays and shows the math behind what's safe to spend\.<\/p>/.test(sec),
      "6d …its heading and closing line, in the page's existing heading and note styles");
  }
  t.ok(/"Built in Canada", "flourish speaks Canadian: chequing, not checking\. It includes Canadian terms and programs like the RRSP, TFSA and the Canada Child Benefit\. Bank connections are read-only, so flourish can't move your money\."/.test(landing),
    "6e the Built in Canada card, word for word");

  // ── 7. The PNG fallbacks' size budget (round 1, item 10) ─────────────────────────────────────────
  // Only browsers without WebP fetch them, but they are served and stored. Checked 2026-12-05: already at the best
  // standard deflate gives (Pillow optimize, ffmpeg mixed filters and a per-row brute-force filter search made nothing
  // smaller, pixel for pixel; no metadata chunks). The budget is today's size plus a little, so a refresh made another
  // way (docs/ops/STORE-SCREENS.md) cannot double them unnoticed.
  {
    const PNG_EACH = 440 * 1024, PNG_ALL = 2.8 * 1024 * 1024, WEBP_EACH = 80 * 1024;
    const pngs = onDisk.filter(f => f.endsWith(".png")), webps = onDisk.filter(f => f.endsWith(".webp"));
    const size = (f) => fs.statSync(path.join(STORE, f)).size;
    for (const f of pngs) t.ok(size(f) <= PNG_EACH, `7a ${f} is at most 440 KB (${Math.round(size(f) / 1024)} KB)`);
    const all = pngs.reduce((n, f) => n + size(f), 0);
    t.ok(all <= PNG_ALL, `7b the eight PNG fallbacks together are at most 2.8 MB (${(all / 1048576).toFixed(2)} MB)`);
    for (const f of webps) t.ok(size(f) <= WEBP_EACH, `7c ${f} is at most 80 KB (${Math.round(size(f) / 1024)} KB)`);
  }

  t.summary("landingScreens.test");
})();
