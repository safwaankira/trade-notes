// Records the no-voice demo from the LIVE site with Playwright (Chromium) and HTML caption overlays.
// Not a project dependency. To run: mkdir /tmp/tn-video && cd /tmp/tn-video && npm i playwright && npx playwright install chromium
//   node /path/to/trade-notes/scripts/record-demo.mjs 1920 1080 ./out-h   (vertical: 1080 1350 ./out-v)
// Then encode with ffmpeg (libx264, yuv420p) and trim any page-load wait. Output videos are gitignored (demo/*.mp4).
import { chromium } from 'playwright';

const [W, H, OUT] = [Number(process.argv[2] || 1920), Number(process.argv[3] || 1080), process.argv[4] || '/tmp/tn-video/out-h'];
const SITE = 'https://trade-notes.fly.dev';
const vertical = H > W;

const board = await (await fetch(SITE + '/api/board')).json();
const feed = await (await fetch(SITE + '/api/feed')).json();
const h = board.headline;
const pasteUrl = (feed.posts.find((p) => !p.isReply && p.verdict.code === 'talk_only' && (p.author.audienceCount || 0) > 50000) || feed.posts.find((p) => p.verdict.code === 'talk_only')).url;
const cardPost = board.damning[0];

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, recordVideo: { dir: OUT, size: { width: W, height: H } }, colorScheme: 'dark' });
const page = await ctx.newPage();
// Zoom the live site (its column is 640px) before first paint on every navigation; the share card is zoomed to fit.
await page.addInitScript(([z, cardZoom]) => {
  document.addEventListener('DOMContentLoaded', () => {
    if (location.search.includes('card=1')) {
      const st = document.createElement('style');
      st.textContent = `body.card-mode{display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#000}.export-visible{zoom:${cardZoom}}`;
      document.head.appendChild(st);
    } else if (location.hostname.endsWith('fly.dev')) document.body.style.zoom = String(z);
  });
}, [1.62, Math.min(W / 1200, H / 675) * 0.92]);
const wait = (ms) => page.waitForTimeout(ms);

const CAP_CSS = `#tn-cap{position:fixed;left:50%;bottom:${vertical ? 60 : 48}px;transform:translateX(-50%);z-index:2147483647;max-width:${vertical ? 960 : 1500}px;
  background:rgba(0,0,0,.86);color:#fff;border:1px solid #3a3f44;border-radius:18px;padding:${vertical ? '18px 26px' : '16px 30px'};text-align:center;
  font:700 ${vertical ? 38 : 40}px/1.25 -apple-system,BlinkMacSystemFont,'Helvetica Neue',sans-serif;letter-spacing:-.01em;box-shadow:0 10px 40px rgba(0,0,0,.6);transition:opacity .25s}
  #tn-cap small{display:block;font-weight:500;font-size:.62em;color:#c9ccd0;margin-top:4px}`;
async function caption(text, sub = '') {
  await page.evaluate(([css, text, sub]) => {
    if (!document.getElementById('tn-cap-style')) { const s = document.createElement('style'); s.id = 'tn-cap-style'; s.textContent = css; document.head.appendChild(s); }
    let c = document.getElementById('tn-cap');
    if (!c) { c = document.createElement('div'); c.id = 'tn-cap'; document.documentElement.appendChild(c); }
    c.textContent = text;
    if (sub) { const s = document.createElement('small'); s.textContent = sub; c.appendChild(s); }
  }, [CAP_CSS, text, sub]);
}
const ZOOM = vertical ? 1.62 : 1.62;
async function zoomIn() { await page.evaluate((z) => { document.body.style.zoom = String(z); }, ZOOM); }
async function scrollTo(selector, offset = 70, ms = 900) {
  await page.evaluate(([sel, off]) => { const el = document.querySelector(sel); if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - off, behavior: 'smooth' }); }, [selector, offset]);
  await wait(ms);
}
function card(html) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;height:100%;background:#000;color:#f2efe8;font-family:'Bricolage Grotesque',-apple-system,'Helvetica Neue',sans-serif}
    .wrap{height:100%;display:flex;flex-direction:column;justify-content:center;padding:0 ${vertical ? 80 : 160}px;box-sizing:border-box}
    .num{font-size:${vertical ? 260 : 300}px;font-weight:800;line-height:.85;letter-spacing:-.04em}
    .line{font-size:${vertical ? 58 : 64}px;font-weight:700;line-height:1.12;margin-top:24px;letter-spacing:-.02em;max-width:${vertical ? 920 : 1500}px}
    .sub{font-size:${vertical ? 30 : 32}px;color:#8b9196;margin-top:26px;font-family:-apple-system,sans-serif}
    .brand{display:flex;align-items:center;gap:22px;font-size:${vertical ? 76 : 88}px;font-weight:800;letter-spacing:-.03em}
    .mark{width:${vertical ? 84 : 96}px;height:${vertical ? 84 : 96}px;border-radius:22px;background:#f2efe8;display:grid;place-items:center}
    .tag{font-size:${vertical ? 44 : 48}px;color:#c9ccd0;margin-top:20px;font-weight:600}
    .urls{margin-top:46px;font:600 ${vertical ? 36 : 40}px/1.6 'IBM Plex Mono',ui-monospace,Menlo,monospace;color:#f2efe8}
    .fade{animation:f .5s ease both}@keyframes f{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
  </style><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,800&family=IBM+Plex+Mono:wght@600&display=swap"></head>
  <body><div class="wrap">${html}</div></body></html>`;
}
const MARK = `<span class="mark"><svg viewBox="0 0 16 16" width="60%" height="60%"><path d="M2 2.5h12v8.5l-4 3.5H2z M10 15v-4h4" fill="none" stroke="#000" stroke-width="1.6" stroke-linejoin="round"/><path d="M4.5 6h7M4.5 8.5h4.5" stroke="#000" stroke-width="1.6" stroke-linecap="round"/></svg></span>`;
const pct = Math.round(h.notBackedPct);
const calls = h.calls.toLocaleString('en-US');

// Shot 1 (0–4s): payoff first.
await page.setContent(card(`<div class="num fade">${pct}%</div><div class="line fade">of ${calls} calls on X this week had no matching position on record.</div><div class="sub fade">Live from Centaur position data · last 7 days</div>`));
await page.evaluate(() => document.fonts.ready);
await wait(2400);
await page.setContent(card(`<div class="brand fade">${MARK}Trade Notes</div><div class="tag fade">Community Notes for trading calls</div><div class="sub fade">Is there a position behind the post?</div>`));
await page.evaluate(() => document.fonts.ready);
await wait(1700);

// Shot 2: the live timeline mirror — a note under every post.
await page.goto(SITE + '/', { waitUntil: 'networkidle' });
await page.waitForSelector('#posts .tn-post', { timeout: 30000 });
await page.waitForSelector('#board-rows .who', { timeout: 30000 });
await page.waitForSelector('#damning .tn-post', { timeout: 30000 });
await wait(400);
await scrollTo('#timeline', 60, 1000);
await caption('A note under every trading call', 'Built from the trader’s real positions on Centaur');
await wait(2200);
await page.evaluate(() => window.scrollBy({ top: 420, behavior: 'smooth' }));
await wait(1600);
for (const [f, label, sub] of [['exited', 'Exited: they closed the position', 'right before posting, or within 72h after'], ['talk', 'Talk only: no position on record', 'none open now, at post time, or within 24h'], ['backed', 'Backed: they hold what they post', 'entry price and current return, live']]) {
  await scrollTo('#timeline', 60, 500);
  await page.click(`.chip[data-filter="${f}"]`);
  await caption(label, sub);
  await wait(500);
  await page.evaluate(() => window.scrollBy({ top: 300, behavior: 'smooth' }));
  await wait(1700);
}

// Shot 3: paste any post → note; most damning; share card.
await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
await wait(900);
await caption('Paste any X post', 'and get its note in a second');
await page.click('#paste-url');
await page.type('#paste-url', pasteUrl, { delay: 12 });
await page.click('#paste button[type=submit]');
await page.waitForSelector('#paste-result .tn-note', { timeout: 20000 });
await scrollTo('#paste-result', vertical ? 140 : 120, 900);
await wait(2300);
await scrollTo('.damning', 60, 900);
await caption('Most damning, right now', 'live picks: exited before posting · fastest full exit · talk only');
await wait(2400);
await page.evaluate(() => window.scrollBy({ top: 520, behavior: 'smooth' }));
await wait(2200);

await page.goto(SITE + '/?url=' + encodeURIComponent(cardPost.url) + '&card=1', { waitUntil: 'networkidle' });
await page.waitForSelector('.export-visible', { timeout: 20000 });
await caption('Save note as image', '1200×675, ready to quote-post on X');
await wait(3000);

// Shot 4: board + credits.
await page.goto(SITE + '/', { waitUntil: 'networkidle' });
await page.waitForSelector('#posts .tn-post', { timeout: 30000 });
await page.waitForSelector('#board-rows .who', { timeout: 30000 });
await page.waitForSelector('#damning .tn-post', { timeout: 30000 });
await page.evaluate(() => { document.getElementById('board-sort').value = 'talk'; document.getElementById('board-sort').dispatchEvent(new Event('change')); });
await scrollTo('#board', 60, 1000);
await caption('Contradictions board', 'who talks without trading, across every tracked trader');
await wait(3000);
await page.setContent(card(`<div class="brand fade">${MARK}Trade Notes</div><div class="tag fade">Built on Centaur API v2 · live data</div><div class="urls fade">trade-notes.fly.dev<br>github.com/safwaankira/trade-notes</div><div class="sub fade">Rule-based notes. No position on record ≠ proof of private holdings.</div>`));
await page.evaluate(() => document.fonts.ready);
await wait(3600);

const video = page.video();
await ctx.close();
await browser.close();
console.log(await video.path());
console.log(JSON.stringify({ pct, calls, pasteUrl, card: cardPost.url }));
