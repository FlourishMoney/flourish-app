# Refreshing the landing's "Real screens from the app" strip

The strip on the landing page shows the current App Store screenshot set, at half size, in the store's upload order,
with each store caption as its alt text and as the line under it. The files live in `public/store-screens/`
(`01.webp` … `08.webp`, plus a PNG fallback of each). They are website-only media: the native apps do not ship them
(`scripts/strip-landing-media.mjs`, `tests/nativeLandingMedia.test.cjs`).

Refresh the strip when a new App Store screenshot set is approved. Do it on a branch, as part of a PR.

## 1. Source

- Folder: `~/Documents/Flourish/03 App Store screenshots/<version> (<month year>)/1320x2868/`.
  The set in the strip today is `1.1.9 (Dec 2026)/1320x2868/`.
- Use the framed iPhone 6.9" set (1320 x 2868, the phone and its caption already drawn in). Not the raw captures,
  not the iPad, Duo or 1080 x 1920 sets.
- Eight files, `01.png` to `08.png`, in the order they were uploaded to App Store Connect. The strip keeps that
  order: 01 is first.

## 2. Captions

The caption of each screenshot is its App Store caption, word for word, without a closing full stop. The 1.1.9 set:

| File | Caption |
|---|---|
| 01 | Understand your money, not just track it |
| 02 | Tap any number to see how it was worked out |
| 03 | An AI coach that explains your numbers |
| 04 | A weekly 15-minute money meeting |
| 05 | See how your balance could change over 90 days |
| 06 | See your balance on bill days and paydays |
| 07 | See how extra payments could change your payoff date |
| 08 | Know what's due before payday |

A new set's captions go into every place that quotes them, in the same order:

- `src/App.jsx`: the strip's list in `AuthScreen` (search for `"/store-screens/01"`);
- `scripts/build-seo.mjs`: llms.txt's facts quote some of them, and the build stops if a quoted line is no longer on the page;
- the tests: `tests/landingScreens.test.cjs` (4a), `tests/landingDemo.browser.test.cjs` and
  `tests/landingStrip.browser.test.cjs` (`CAPTIONS`), `tests/seoPages.test.cjs`.

Check any caption that makes a claim against the app before it goes on the website (landingScreens 4d: only screen 02
may say "any number", because the app's own tips say it).

## 3. Making the WebP and PNG files

Each file is the 1320 x 2868 screenshot at exactly half size, 660 x 1434: a Lanczos resize in Pillow, saved as an
optimised PNG; the WebP is made from that PNG with `cwebp` at quality 82, method 6, no metadata. These commands
reproduce the 1.1.9 files byte for byte (checked 2026-12-05), so a refresh changes only what the new screenshots change.
They need the Mac's own Python 3 (`/usr/bin/python3`, which has Pillow) and `cwebp` (Homebrew `webp`).

```bash
SRC="$HOME/Documents/Flourish/03 App Store screenshots/1.1.9 (Dec 2026)/1320x2868"
```

```bash
cd "$(git rev-parse --show-toplevel)/public/store-screens" && /usr/bin/python3 -c 'import sys,os; from PIL import Image; [Image.open(os.path.join(sys.argv[1], f"{n:02d}.png")).convert("RGB").resize((660, 1434), Image.LANCZOS).save(f"{n:02d}.png", optimize=True) for n in range(1, 9)]' "$SRC"
```

```bash
cd "$(git rev-parse --show-toplevel)/public/store-screens" && for n in 01 02 03 04 05 06 07 08; do cwebp -quiet -q 82 -m 6 -metadata none $n.png -o $n.webp; done
```

Change `SRC` to the new set's folder. Then:

- the folder holds exactly the 16 files the strip uses (landingScreens 1 and 2);
- every file is 660 x 1434 (landingScreens 1b);
- the sizes stay inside the budget: each PNG at most 440 KB, all eight PNGs together at most 2.8 MB, each WebP at most
  80 KB (landingScreens 7). The 1.1.9 PNGs are about 300 to 430 KB and the WebPs about 50 to 66 KB. Those PNGs are already as small
  as standard deflate makes them; a set much over budget usually means the wrong source (a 1320 x 2868 file not halved,
  or an alpha channel).

## 4. Visual check

Before the PR:

1. Open the source set's contact sheet (`contact-sheet-1320x2868.png` in the set's folder) beside the eight new WebP
   files and check the order, that each WebP is the screenshot its caption describes, and that nothing is cropped,
   stretched or blurred.
2. Build (`npm run build`), serve `dist/` and look at the strip at 390 x 844 and at 1440 x 900: scroll down to it,
   swipe through all eight on the phone size, and check each frame shows its screenshot with its caption under it and
   the "Example, sample data." line under the strip.
3. Run the strip's checks: `node tests/landingScreens.test.cjs`, `node tests/landingStrip.browser.test.cjs` and
   `node tests/landingDemo.browser.test.cjs` (tapping each frame opens the demo).
4. Run the full gate, `npm run test:math`, before opening the PR.
