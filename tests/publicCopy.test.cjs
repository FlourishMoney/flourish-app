// tests/publicCopy.test.cjs
// -----------------------------------------------------------------------------
// WHAT THE PUBLIC IS TOLD FLOURISH IS.
//
// Flourish ships to the App Store and Play as a native app. Nothing anyone sees may say it opens in
// a browser, that there is nothing to download, or call it a PWA or a "web app" — that is how it is
// built, not what it is, and on a store listing it reads as a reason not to install anything.
//
// This scans the copy as the copy, not the source: every file is parsed, so the string literals, the
// template text and the JSX text are checked while the comments around them are not. The comments
// must be free to say "the web app", because that is the accurate word for what Capacitor wraps.
//
// index.html is checked separately, and only where a person could read it: the title and the meta
// content that search results and link previews show. The standard meta NAMES are not copy —
// `apple-mobile-web-app-capable` is how iOS is asked for a full-screen shell, and renaming it would
// break the thing it configures.
// -----------------------------------------------------------------------------
"use strict";
const { create } = require("./_runner.cjs");
const fs = require("fs");
const path = require("path");

// Each: [regex, what it would be claiming]
const FORBIDDEN = [
  [/\bPWA\b/i, "calls the product a PWA"],
  [/\bweb ?app\b/i, "calls the product a web app"],
  [/\bprogressive web\b/i, "calls the product a progressive web app"],
  [/\bin (?:your|the|a) browser\b/i, "says it runs in a browser"],
  [/\bfrom (?:your|the) browser\b/i, "says it runs from a browser"],
  [/\bbrowser[- ]based\b/i, "calls the product browser-based"],
  [/\bno (?:download|downloads|install|installs|installation)\b/i, "says there is nothing to download or install"],
  [/\bnothing to (?:download|install)\b/i, "says there is nothing to download or install"],
  [/\bwithout (?:downloading|installing)\b/i, "says it works without installing"],
  [/\bno app store\b/i, "says the app store is not needed"],
  [/\bno need to (?:download|install)\b/i, "says there is no need to install"],
  // demo-clarity item 9: safe to spend is what is left after four lines (bills due before payday, minimum
  // debt payments, a spending buffer, a savings amount); it does not promise everything else is covered.
  [/Spending up to this leaves everything else covered/i, "promises safe to spend leaves everything else covered"],
  [/so spending up to it leaves everything else covered/i, "promises safe to spend leaves everything else covered"],
  [/\bleaves everything else covered\b/i, "promises safe to spend leaves everything else covered"],
];

(async () => {
  const t = create();
  const REPO = path.join(__dirname, "..");
  let parser;
  try { parser = require(path.join(REPO, "node_modules", "@babel", "parser")); } catch { parser = null; }
  t.ok(!!parser, "the copy check can load @babel/parser (installed with @vitejs/plugin-react)");

  // ── 1. Every user-visible string in src/ ──────────────────────────────────────────────────────
  if (parser) {
    const srcDir = path.join(REPO, "src");
    const files = [
      path.join(srcDir, "App.jsx"),
      path.join(srcDir, "main.jsx"),
      ...fs.readdirSync(path.join(srcDir, "lib")).filter(f => /\.jsx?$/.test(f)).map(f => path.join(srcDir, "lib", f)),
    ];
    const hits = [];
    for (const file of files) {
      const ast = parser.parse(fs.readFileSync(file, "utf8"), { sourceType: "module", plugins: ["jsx"] });
      (function walk(n, parent) {
        if (!n || typeof n.type !== "string") return;
        const text = n.type === "StringLiteral" ? n.value
          : n.type === "TemplateElement" ? (n.value.cooked ?? n.value.raw)
          : n.type === "JSXText" ? n.value : null;
        // A JSX attribute VALUE that is a meta/link name is configuration, not copy. There are none
        // in src/ today; this keeps the check honest if one is ever added.
        const isMetaName = parent && parent.type === "JSXAttribute" && /^(name|property|rel|httpEquiv)$/.test(parent.name?.name || "");
        if (text && !isMetaName) {
          for (const [rx, what] of FORBIDDEN) {
            if (rx.test(text)) hits.push(`${path.basename(file)}:${n.loc.start.line} ${what}: "${text.trim().slice(0, 70)}"`);
          }
        }
        for (const k of Object.keys(n)) {
          if (["loc", "start", "end", "leadingComments", "trailingComments", "innerComments", "extra"].includes(k)) continue;
          const v = n[k];
          if (Array.isArray(v)) v.forEach(x => x && typeof x.type === "string" && walk(x, n));
          else if (v && typeof v.type === "string") walk(v, n);
        }
      })(ast.program, null);
    }
    t.eq(hits, [], `no user-visible string in src/ makes a browser, download or PWA claim (${files.length} files)`);

    // The check cannot pass by scanning nothing: it must be reading real copy.
    const app = fs.readFileSync(path.join(srcDir, "App.jsx"), "utf8");
    const links = fs.readFileSync(path.join(srcDir, "lib", "storeLinks.js"), "utf8");
    t.ok(/alt: "Download on the App Store"/.test(links) && /alt: "Get it on Google Play"/.test(links) && /<StoreBadges\/>/.test(app) && !/Coming soon to iPhone and Android/.test(app),
      "sanity: the landing names the stores it ships on, with their own badges, and no longer says they are coming");
  }

  // ── 2. index.html, where a person can read it ─────────────────────────────────────────────────
  {
    const html = fs.readFileSync(path.join(REPO, "index.html"), "utf8");
    const title = (html.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "";
    t.ok(title.trim().length > 0, "index.html has a title");
    // Meta CONTENT is copy (a search result or a link preview shows it); meta NAMES are configuration.
    const metaContent = [...html.matchAll(/<meta[^>]*\b(?:name|property)="(?:description|og:[^"]*|twitter:[^"]*)"[^>]*content="([^"]*)"/gi)].map(m => m[1]);
    const bodyText = (html.match(/<body[\s\S]*?<\/body>/) || [""])[0].replace(/<[^>]*>/g, " ");
    const readable = [title, ...metaContent, bodyText].join("\n");
    const htmlHits = FORBIDDEN.filter(([rx]) => rx.test(readable)).map(([, what]) => what);
    t.eq(htmlHits, [], "index.html's readable copy makes no browser, download or PWA claim");
    // The meta names themselves are untouched: they configure the iOS shell.
    t.ok(/name="apple-mobile-web-app-capable"/.test(html), "…and the standard apple-mobile-web-app-capable meta is still there");
    // The landing's link previews, word for word. Since 2026-12-04 (landing-understand, Amanda's words) they are the
    // new H1 and subhead; before that, the trial-first lines approved Oct 22.
    // index.html carries the switch-off sentence; with TRIAL_PLAN_FIRST on (live) the build ends both with the free plan's
    // sentence instead (scripts/trial-first-meta.mjs, tests/trialSwitchWords and freeV1Words 2p).
    const D = "Understand your money, not just track it. See what's safe to spend until payday, how the number adds up, and what to talk about at your weekly money meeting. Every feature free for 14 days.";
    const meta = (attr, key) => ((html.match(new RegExp(`<meta ${attr}="${key}" content="([^"]*)"`)) || [])[1] || "").replace(/&#39;/g, "'");
    t.eq([meta("name", "description"), meta("property", "og:description")], [D, D], "2b the meta description and og:description, word for word");
    // 2c (PR #168 round 1): the page title and both link-preview titles, exactly (one of each, nothing else in them).
    const TITLE = "flourish: Understand your money";
    t.eq([title, meta("property", "og:title"), meta("name", "twitter:title")], [TITLE, TITLE, TITLE], "2c <title>, og:title and twitter:title are exactly \"flourish: Understand your money\"");
    t.eq([(html.match(/<title>/g) || []).length, (html.match(/property="og:title"/g) || []).length, (html.match(/name="twitter:title"/g) || []).length], [1, 1, 1], "2c2 …each once");
    t.eq([meta("property", "og:image"), meta("name", "twitter:image"), meta("name", "twitter:card")],
      ["https://flourishmoney.app/app-screens/hero-card.jpg", "https://flourishmoney.app/app-screens/hero-card.jpg", "summary_large_image"],
      "2c og:image and twitter:image are the sample card's absolute URL, and the card is summary_large_image");
    t.ok(fs.existsSync(path.join(REPO, "public", "app-screens", "hero-card.jpg")), "2d …and that file is served (public/app-screens/hero-card.jpg)");
  }

  // ── 2e. the trial-first landing's new lines (approved Oct 22) keep the copy rules ──────────────
  {
    const app = fs.readFileSync(path.join(REPO, "src", "App.jsx"), "utf8");
    // 2026-12-04 (landing-understand): the H1 and the subhead are Amanda's new words; the other lines are unchanged.
    const NEW_LINES = ["Understand your money, ", "not just track it.",
      "See what's safe to spend until payday, how the number adds up, and what to talk about at your weekly money meeting.",
      "Try flourish free for 14 days", "Every feature free for 14 days. Also on iPhone and Android.", "Email address", "More videos"];
    t.ok(NEW_LINES.every(l => app.includes(l)), "2e every new landing line is in the page, word for word");
    // 2026-10-29 (Amanda): the founding list form, and its two lines, are gone.
    t.ok(!/Join the founding list|Joining is free\. No payment now\.|founding-join-/.test(app), "2e2 …and the founding list form's two lines are gone with it");
    t.eq(NEW_LINES.filter(l => /[\u2014\u2013]/.test(l) || FORBIDDEN.some(([rx]) => rx.test(l))), [], "2f …none has an em or en dash, or makes a browser, download or PWA claim");
  }

  // ── 3. public/, which is served verbatim ──────────────────────────────────────────────────────
  {
    const pub = path.join(REPO, "public");
    const served = fs.readdirSync(pub).filter(f => /\.(html|txt|webmanifest|json)$/i.test(f));
    const hits = [];
    for (const f of served) {
      const body = fs.readFileSync(path.join(pub, f), "utf8");
      for (const [rx, what] of FORBIDDEN) if (rx.test(body)) hits.push(`${f}: ${what}`);
    }
    t.eq(hits, [], `nothing served from public/ makes such a claim (${served.length} text files)`);
  }

  // ── demo-clarity: the tour and the demo coach's scripted lines state facts ────────────────────
  {
    const TOUR_BANNED = [/held back/i, /holds? back/i, /sets? aside/i, /\blearns\b/i, /\bremembers\b/i, /never invents/i, /\bcovered\b/i, /\bcover you\b/i, /tempt you/i, /\bI never\b/];
    const { TOUR_STEPS } = await import("../src/lib/tour.js");
    const DC = await import("../src/lib/demoCoach.js");
    const D = await import("../src/lib/demoFixture.js");
    const lines = TOUR_STEPS.map(st => `tour ${st.title}: ${st.body}`);
    for (const c of D.DEMO_COUNTRIES) {
      const now = new Date();
      const data = { profile: D.demoProfileFor(c), accounts: D.demoAccountsFor(c), debts: D.demoDebtsFor(c, now), incomes: D.buildDemoIncomes(now, c), bills: D.buildDemoBills(now, c), transactions: D.buildDemoTxns(now, c), goals: [], demo: true };
      DC.demoCoachExchanges(data, now).forEach(x => lines.push(`coach ${c}: ${x.q} ${x.a}`));
      const fl = DC.demoFacilitatorLine(data, now); if (fl) lines.push(`facilitator ${c}: ${fl}`);
    }
    t.ok(lines.length >= 10, `(the sweep read ${lines.length} tour and scripted coach lines)`);
    t.eq(lines.filter(l => TOUR_BANNED.some(r => r.test(l))), [], "no tour step or scripted coach line says held back, holds back, sets aside, learns, remembers, never invents, covered, cover you, tempt you or I never");
  }

  t.summary("publicCopy.test");
})();
