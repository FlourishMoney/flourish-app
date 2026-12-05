// scripts/strip-landing-media.mjs — keep the landing page's media out of the iOS and Android builds.
// -----------------------------------------------------------------------------
// The store apps never show the landing page (AuthScreen opens on sign-in when isNativeApp(), and the
// way back to the landing is hidden there), but everything in public/ is copied into dist/, and cap sync
// copies dist/ into both apps. The landing's how-to videos alone are about 26 MB, which took the Android
// bundle from 7.3 MB to 33.7 MB (2026-10-07). build:native runs this after vite build and before cap sync;
// the web build (npm run build, which Netlify runs) never does, so the site keeps every file.
// check-native-build.mjs --artifact then refuses a native dist/ that still holds any of these.
// -----------------------------------------------------------------------------
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Everything here is used ONLY by the landing page (or by link previews of it), never by the app.
export const LANDING_ONLY = [
  "video",            // the how-to series and its posters
  "app-screens",      // the landing's screenshots and the hero card crop
  "og-image.png",     // link previews of the site
  "og-image-ca.png",
  "get",              // the device link's page (flourishmoney.app/get), with its Plausible script (2026-10-27)
  "email",            // images the emails load from the website (the wordmark, the store badges)
  "newsletter",       // the website's sign-up page (the app has its own form in Settings)
  "clarity",          // Microsoft Clarity's loader for /get and the guides (website only, 2026-11-06)
  "guide-media",      // the guides' app screens and link-preview images (website only, 2026-11-18)
  "gift",             // the gift pages: buy, redeem and the printable card (website only: Apple 3.1.1, 2026-11-20)
  "press-media",      // the press page's dark logo (/press, scripts/ai-pages.mjs, 2026-11-24)
  "store-screens",    // the landing's "Real screens from the app" strip: the 1.1.9 App Store set (2026-12-04)
];

// The landing's link-preview tags in index.html (between the LANDING-META markers): they name the website, and a
// store app never shows the landing, so a native build drops them (2026-10-22).
export const LANDING_META_RX = /[ \t]*<!-- LANDING-META[\s\S]*?<!-- \/LANDING-META -->\n?/;
export function stripLandingMeta(html) { return String(html).replace(LANDING_META_RX, ""); }

export function stripLandingMedia(distDir) {
  const removed = [];
  for (const name of LANDING_ONLY) {
    const p = path.join(distDir, name);
    if (fs.existsSync(p)) { fs.rmSync(p, { recursive: true, force: true }); removed.push(name); }
  }
  const index = path.join(distDir, "index.html");
  if (fs.existsSync(index)) {
    const html = fs.readFileSync(index, "utf8"), out = stripLandingMeta(html);
    if (out !== html) { fs.writeFileSync(index, out); removed.push("landing meta tags"); }
  }
  return removed;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf("--dir");
  const dist = path.resolve(i > 0 ? process.argv[i + 1] : "dist");
  if (!fs.existsSync(path.join(dist, "index.html"))) { console.error(`\n  ✗ ${dist} is not a built site (no index.html)\n`); process.exit(1); }
  const removed = stripLandingMedia(dist);
  console.log(`  ✓ landing-only media kept out of the native build: ${removed.length ? removed.join(", ") : "none present"}`);
}
