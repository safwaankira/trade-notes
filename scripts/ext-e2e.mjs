// End-to-end check of the Chrome extension against an X-like page and the LIVE server.
// Not a project dependency. Run with Playwright resolvable, e.g.:
//   NODE_PATH=/path/to/node_modules node scripts/ext-e2e.mjs
// Mode 1 (real extension): loads extension/ unpacked and serves test/fixtures/x-status.html AT the real
//   x.com status URL via request interception, so the manifest match, content script and service worker all run.
// Mode 2 (injected): opens the fixture on localhost, stubs chrome.runtime with a fetch to the live server,
//   then injects note.js + content.js.
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = new URL('..', import.meta.url).pathname;
const ext = join(root, 'extension');
const fixture = readFileSync(join(root, 'test/fixtures/x-status.html'), 'utf8');
const STATUS = 'https://x.com/CryptoTony__/status/2132541635430928570';
const SERVER = process.env.TN_SERVER || 'https://trade-notes.fly.dev';
const executablePath = process.env.CHROME_PATH || undefined; // a Chromium/Chrome for Testing build (branded Chrome ignores --load-extension)

async function expectPill(page, label) {
  const focal = page.locator('article[tabindex="-1"]');
  await focal.locator('.tn-ext .tn-pill').waitFor({ timeout: 20_000 });
  console.log(`${label}: pill mounted`);
  await page.waitForTimeout(5000); // past the fixture's re-render of the focal post (4.3s) and the reply's lookup
  const count = await focal.locator('.tn-ext .tn-pill').count();
  if (count !== 1) throw new Error(`${label}: ${count} pills on the focal post after X re-rendered it`);
  const text = (await focal.locator('.tn-pill').innerText()).trim();
  const others = await page.locator('article:not([tabindex="-1"]) .tn-ext').count();
  if (/notext/.test(label)) {
    // Pill must sit above the action bar and above the reply composer, not at the article's end.
    const pos = await focal.evaluate((a) => {
      const pill = a.querySelector('.tn-ext');
      const before = (el) => !!el && !!(pill.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
      return { group: before(a.querySelector('[role="group"]')), composer: before(a.querySelector('[data-testid="tweetTextarea_0"]')), stamp: before(a.querySelector('a[href$="/2132541635430928570"]')) };
    });
    console.log(`${label}: placement`, JSON.stringify(pos));
    const adj = await focal.evaluate((a) => {
      const pill = a.querySelector('.tn-ext');
      const next = pill.nextElementSibling;
      const prev = pill.previousElementSibling;
      return { nextIsRow: !!next && next.classList.contains('meta') && !!next.querySelector('a[href$="/2132541635430928570"]'), prevIsMedia: !!prev && prev.classList.contains('media'), afterText: !!a.querySelector('lang, [lang]') && !!(a.querySelector('[lang="en"]').compareDocumentPosition(pill) & Node.DOCUMENT_POSITION_FOLLOWING) };
    });
    console.log(`${label}: adjacency`, JSON.stringify(adj));
    if (!adj.nextIsRow || !adj.afterText) throw new Error(`${label}: pill is not immediately before the timestamp row and after the text`);
    if (!pos.group || !pos.composer || !pos.stamp) throw new Error(`${label}: pill is not above the timestamp row, action bar and composer`);
  }
  console.log(`${label}: pill "${text}" title="${await focal.locator('.tn-pill').getAttribute('title')}" · pills on untracked posts: ${others}`);
  await focal.locator('.tn-pill').click();
  await focal.locator('.tn-ext-body').waitFor();
  console.log(`${label}: expanded note ok`);
  if (!/EXITED/.test(text) || others !== 0) throw new Error(`${label}: unexpected result`);
}

async function realExtension(qs) {
  const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'tn-ext-')), {
    executablePath,
    headless: true,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  try {
    let [sw] = ctx.serviceWorkers();
    if (!sw) sw = await ctx.waitForEvent('serviceworker');
    console.log('service worker:', sw.url());
    const page = await ctx.newPage();
    await page.route(/^https:\/\/(x|twitter)\.com\//, (r) =>
      r.request().resourceType() === 'document' ? r.fulfill({ status: 200, contentType: 'text/html', body: fixture }) : r.abort(),
    );
    await page.goto(STATUS + qs);
    await expectPill(page, `real extension${qs}`);
    await page.screenshot({ path: join(tmpdir(), 'tn-ext-e2e.png') });
  } finally {
    await ctx.close();
  }
}

async function injected(qs) {
  const srv = http.createServer((_q, s) => s.end(fixture)).listen(0);
  const port = srv.address().port;
  const browser = await chromium.launch({ executablePath });
  try {
    const page = await browser.newPage();
    await page.addInitScript((server) => {
      globalThis.chrome = {
        runtime: {
          lastError: undefined,
          sendMessage(msg, cb) {
            const target = `https://x.com/${msg.handle}/status/${msg.statusId}`;
            fetch(`${server}/api/note?lite=1&url=${encodeURIComponent(target)}`, { headers: { accept: 'application/json' } })
              .then(async (r) => {
                const body = await r.json().catch(() => null);
                cb({ ok: r.status === 200 && !!body?.tracked && !!body?.post, status: r.status, body, server });
              })
              .catch((e) => cb({ ok: false, status: 0, error: String(e) }));
          },
        },
      };
    }, SERVER);
    await page.goto(`http://localhost:${port}/CryptoTony__/status/2132541635430928570${qs}`);
    await page.addStyleTag({ path: join(ext, 'note.css') });
    await page.addScriptTag({ path: join(ext, 'note.js') });
    await page.addScriptTag({ path: join(ext, 'content.js') });
    await expectPill(page, `injected content script${qs}`);
  } finally {
    await browser.close();
    srv.close();
  }
}

for (const qs of ['', '?notime', '?notext']) {
  await injected(qs);
  await realExtension(qs);
}
console.log('PASS');
