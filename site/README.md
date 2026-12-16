# OpenSkydive homepage

Live at <https://openskydive.bot>. A static page with no build step and no external fonts or libraries:
`index.html`, `style.css`, `assets/` and `CNAME`, in three languages (see Languages). Its own scripts are
`theme.js`, the light/dark toggle (the page follows the system theme, `prefers-color-scheme`, until the toggle pins
one on `<html data-theme>`, saved in `localStorage`), and `lang.js`, the language menu.
The one outside script is the Intercom support launcher (`support.js` on the home and pricing pages; workspace `ehh8276t`, loaded after `load`): it boots
as a visitor only, takes `--orange` as its colour and follows the theme toggle; the shared workspace brand in its header is swapped for “OpenSkydive Support”
(exact text match only; “OpenSkydive 客服” on the Chinese pages, whose messenger follows `<html lang>`). Signed-in support is in the app.
It has four parts: the introduction with the drawing demo, the background-mode demo, how it works (with the
measured numbers and two comparison charts in HTML bars that take their colours from the theme variables), and
getting started.

## Languages

Every page exists in English (the site root), Simplified Chinese (`zh-CN/`) and Traditional Chinese (`zh-TW/`,
Taiwan wording), as separate static HTML so crawlers and AI search read each language without script:

| Page | English | 简体中文 | 繁體中文 |
|---|---|---|---|
| Home | `index.html` | `zh-CN/index.html` | `zh-TW/index.html` |
| Context hub | `context-hub.html` | `zh-CN/context-hub.html` | `zh-TW/context-hub.html` |
| Benchmarks | `benchmarks.html` | `zh-CN/benchmarks.html` | `zh-TW/benchmarks.html` |
| Pricing | `pricing.html` | `zh-CN/pricing.html` | `zh-TW/pricing.html` |

- A new page ships in all three languages at once, with the same file name in each folder. Chinese wording follows
  `README.zh-CN.md` and `README.zh-TW.md` (命令栏 / 指令列, 后台 / 背景, 辅助功能 / 輔助使用); do not translate word for word.
- Each page has `<html lang>` (`en`, `zh-CN`, `zh-TW`), a canonical to itself, `hreflang` links to all three
  versions plus `x-default` to English, and `og:locale` with the other two as `og:locale:alternate`. Its FAQ and
  other JSON-LD are in the page's own language.
- The nav has the language menu (`<details class="lang">`: a globe and the current language, a one-character code on
  phones) beside the theme toggle; its links point at the same page in each language. `lang.js` stores the choice
  in `localStorage` (`lang`) and keeps the `#anchor`. The site never redirects by browser language.
- Pages in `zh-CN/` and `zh-TW/` reference shared files from the root (`/style.css`, `/assets/…`, `/theme.js`);
  English pages keep relative paths.
- `pricing.js` defaults to yuan on the Simplified Chinese page (and for a zh-CN browser on the English page), US
  dollars otherwise, until the visitor picks one.
- `bench/site.js` regenerates the tool chart and the benchmarks page in every language; its text is in
  `bench/site-strings.js`. It keeps each benchmarks page's head and footer and rewrites only the description, the
  Dataset JSON-LD and `<main>`.
- `sitemap.xml` lists every language version with `xhtml:link` alternates; `llms.txt` lists the Chinese pages.

## Preview

```sh
npx --yes serve site                          # http://localhost:3000
```

Check a change at 1440 px and at a 390 px phone viewport (no horizontal scroll), in both themes and all three languages (Playwright
`colorScheme: "light" | "dark"`). Colours come from the custom properties at the top of `style.css`; never hardcode one. Headless Chrome's
`--window-size` cannot go below about 500 px, so use a real mobile viewport (Playwright `viewport` +
`isMobile`) for the phone check.

## Keep it true

Every claim on the page comes from the repository `README.md`. When one of these changes, update the page with it:

| Page section | Source |
|---|---|
| Introduction, background mode | `README.md` "Features", "Background mode", "Product interface" |
| How it works cards | `README.md` "Features", "Our own kernel" |
| Numbers | `README.md` "Speed against traditional computer use" and its tool comparison table |
| Chart "One call per intent vs a model turn per click" | `README.md` "Measured" table, headless Claude row (medians of 4 runs, 2026-12-15); same numbers as `docs/charts/build.js` `LOOP`. Bar length is each value over the step-by-step value |
| Chart "Same background tasks, three computer-use tools" | `bench/compare/results/tools/<backend>.json` read with `loadTools` from `docs/charts/tools.js` (median `wallMs` of 3 runs, run of 2026-12-16 SGT); bar length is ms / 5000. The table under it is the README tool comparison table (runs passed, fastest of the three, event taps). Re-read the medians with that loader when the results change |
| Pricing page (`pricing.html`, `pricing.css`, `pricing.js`) | `README.md` "Account and plans"; prices also in `docs/account.md` "Plans" and `src/account/cloud.js` `FALLBACK_PLANS`. The page reads live prices from `GET /api/openskydive/plans` and keeps its own numbers when that fails |
| Console link (every page's nav, after Pricing) | `docs/account.md` "Web console": `https://marsdata.ai/openskydive/console/usage`. Hidden on phones with the other plain nav links |
| Context hub page (`context-hub.html` and its translations) | `docs/context-hub.md`; keep its status line true to what ships (today: long-term memory for the command bar only). Its FAQ text is repeated in the page's FAQPage JSON-LD; change both together, in every language |
| Get started, client chips | `README.md` "Quick start", "Supported platforms" (only clients marked Verified) |

## Assets

| File | Source |
|---|---|
| `assets/openskydive-512.png`, `assets/favicon-64.png` | `design/icon/AppIcon.appiconset/` (`icon_256x256@2x`, `icon_32x32@2x`) |
| `assets/demo/demo-notes-pelican.mp4` | the original English Notes take (4096x2304, 120 fps screen recording, not in this repository): same crop and speed-ups as `docs/images/demo-notes-pelican.gif` (crop 2030:1640:720:60), 1440x1164, 30 fps, `h264_videotoolbox -q:v 62` |
| `assets/demo/demo-background-calculator.mp4` | the original English background take (5120x2880, not in this repository): crop 2470:1470:820:100 as the GIF, 1760x1048, 30 fps, same encoder settings |
| `assets/demo/demo-notes-pelican.jpg` | frame at 20.5 s of its MP4 (drawing finished) |
| `assets/demo/demo-background-calculator.jpg` | last frame of its MP4 |

## Deploy

`.github/workflows/pages.yml` publishes `site/` to GitHub Pages on every push to `main` that touches it.
`CNAME` holds the custom domain `openskydive.bot`; its DNS points the apex at GitHub Pages
(`185.199.108-111.153` and the matching AAAA records) and `www` at `mars-crm-agent.github.io`.

## Search engines

`sitemap.xml` lists every public page and `robots.txt` points at it. Add a `<url>` (with `lastmod` and the three
`xhtml:link` alternates plus `x-default`) for each language of a new page, and bump `lastmod` when a page's content changes.

`indexnow-15bd2c83dbbbae18cac32530bcfd8136.txt` is the IndexNow key file (the same public key as marsdata.ai):
maintainers push new and changed sitemap URLs to IndexNow (Bing, Yandex, Naver, Seznam) with it.
`BingSiteAuth.xml` and `google0d5c67fcd1ef3af7.html` verify the site in Bing Webmaster Tools and Google Search Console;
keep both, or the site loses its verification.
