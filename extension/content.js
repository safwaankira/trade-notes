// Content script: finds tweets, asks the background worker for a Trade Note, injects a collapsed pill.
(function () {
  'use strict';
  const U = globalThis.TradeNotesUI;
  const seen = new WeakMap(); // article -> { statusId, res }
  const STATUS_RE = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d{5,25})(?:\/|$)/;

  const STATUS_SUFFIX_RE = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d{5,25})(?:\/(?:photo|video|analytics|quotes|history|retweets|likes)(?:\/\d+)?)?\/?$/;

  function pathOf(a) {
    try {
      return new URL(a.getAttribute('href') || '', location.origin).pathname;
    } catch (_) {
      return '';
    }
  }

  function permalink(article) {
    // 1. The tweet's own permalink is the status link wrapping its <time>.
    const time = article.querySelector('a[href*="/status/"] time');
    const ta = time ? time.closest('a') : null;
    if (ta) {
      const m = new URL(ta.href, location.origin).pathname.match(STATUS_RE);
      if (m) return { handle: m[1], statusId: m[2] };
    }
    const links = Array.from(article.querySelectorAll('a[href*="/status/"]'));
    // A. Post detail page with no <time>: the main article links to its own /handle/status/id[/...].
    const here = location.pathname.match(STATUS_RE);
    if (here && !(article.parentElement && article.parentElement.closest('article'))) {
      const base = `/${here[1]}/status/${here[2]}`.toLowerCase();
      const hit = links.some((a) => {
        const p = pathOf(a).toLowerCase();
        return p === base || p.startsWith(base + '/');
      });
      if (hit) return { handle: here[1], statusId: here[2] };
    }
    // B. Otherwise normalise the article's own status links, skipping ones inside a quoted tweet.
    const cands = [];
    for (const a of links) {
      const container = a.parentElement && a.parentElement.closest('[role="link"], [data-testid="quoteTweet"]');
      if (container && container !== article && article.contains(container)) continue;
      const m = pathOf(a).match(STATUS_SUFFIX_RE);
      if (!m) continue;
      cands.push({ handle: m[1], statusId: m[2], plain: pathOf(a).replace(/\/$/, '') === `/${m[1]}/status/${m[2]}`, text: (a.textContent || '').trim() });
    }
    if (!cands.length) return null;
    const distinct = new Set(cands.map((c) => c.statusId));
    const pick = distinct.size === 1 ? cands[0] : cands.find((c) => c.plain || /\d(?::\d\d)?\s?(?:[AP]M|[smhd])\b|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i.test(c.text));
    return pick ? { handle: pick.handle, statusId: pick.statusId } : null;
  }

  function mount(article, post, server) {
    if (article.querySelector(':scope .tn-ext')) return;
    const box = document.createElement('div');
    box.className = 'tn-ext';
    // Keep X's own click handlers (open tweet) away from our UI.
    ['click', 'mousedown', 'mouseup', 'pointerdown'].forEach((t) => box.addEventListener(t, (e) => e.stopPropagation()));
    const pill = U.pill(post);
    pill.title = post.verdict.label;
    box.appendChild(pill);
    let open = null;
    pill.addEventListener('click', () => {
      if (open) {
        open.remove();
        open = null;
        pill.setAttribute('aria-expanded', 'false');
        return;
      }
      open = document.createElement('div');
      open.className = 'tn-ext-body';
      open.appendChild(U.noteBox(post, { howUrl: `${server}/#how` }));
      open.appendChild(U.link('Open on Trade Notes ↗', `${server}/?url=${encodeURIComponent(post.url || '')}`, 'tn-ext-more'));
      box.appendChild(open);
      pill.setAttribute('aria-expanded', 'true');
    });
    place(article, box);
  }

  const EXACT_STATUS_RE = /^\/[^/]+\/status\/\d+\/?$/;
  const TIME_TEXT_RE = /·|\b[AP]M\b|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i;

  // The child of the lowest common ancestor of `a` and `b` that contains `a` (null if unrelated).
  function childTowards(a, b) {
    for (let n = a; n && n.parentElement; n = n.parentElement) {
      if (n.parentElement.contains(b) && !n.contains(b)) return n;
    }
    return null;
  }

  // The timestamp row: the first ancestor of the timestamp link whose parent also holds a link to the author's profile
  // (the post column with the header), while the ancestor itself does not.
  function timestampRow(stamp) {
    const m = pathOf(stamp).match(/^\/([^/]+)\/status\//);
    if (!m) return null;
    const handle = m[1].toLowerCase();
    const hasProfile = (el) => Array.from(el.querySelectorAll('a[href]')).some((a) => pathOf(a).replace(/\/$/, '').toLowerCase() === `/${handle}`);
    for (let n = stamp; n.parentElement; n = n.parentElement) {
      if (!hasProfile(n.parentElement)) continue;
      return hasProfile(n) ? null : n;
    }
    return null;
  }

  // Put the pill right under the post text, never after the reply composer (the detail-page article holds both).
  function place(article, box) {
    // 1. After the parent of the tweet text.
    const text = Array.from(article.querySelectorAll('[data-testid="tweetText"]')).find((t) => !t.closest('[data-testid="quoteTweet"]'));
    if (text && text.parentElement) return void text.parentElement.insertAdjacentElement('afterend', box);
    const group = article.querySelector('[role="group"]');
    const composer = article.querySelector('[data-testid="tweetTextarea_0"], [contenteditable="true"], [contenteditable=""]');
    // 2. Before the timestamp/views row: the status link whose path is exactly /handle/status/id and reads like a time.
    const stamp = Array.from(article.querySelectorAll('a[href*="/status/"]')).find((a) => {
      if (!EXACT_STATUS_RE.test(pathOf(a))) return false;
      const q = a.parentElement && a.parentElement.closest('[role="link"], [data-testid="quoteTweet"]');
      if (q && q !== article && article.contains(q)) return false;
      return TIME_TEXT_RE.test((a.textContent || '').trim());
    });
    if (stamp) {
      const anchor = timestampRow(stamp) || (group && childTowards(stamp, group)) || (composer && childTowards(stamp, composer));
      if (anchor) return void anchor.insertAdjacentElement('beforebegin', box);
    }
    // 3. Before the action bar.
    if (group && !(composer && group.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_PRECEDING)) {
      return void group.insertAdjacentElement('beforebegin', box);
    }
    // 4. Never after the composer: insert before its container, at the end only when there is no composer.
    if (composer) {
      let c = composer;
      while (c.parentElement && c.parentElement !== article && !c.parentElement.querySelector('[role="group"], a[href*="/status/"]')) c = c.parentElement;
      return void c.insertAdjacentElement('beforebegin', box);
    }
    article.appendChild(box);
  }

  function check(article) {
    const link = permalink(article);
    if (!link) return; // not rendered yet; the observer will call again
    // X re-renders a post's contents inside the same <article> (and can reuse it for another post),
    // which wipes our pill: remember the answer per article + status and re-mount when it goes missing.
    const prev = seen.get(article);
    if (prev && prev.statusId === link.statusId) {
      if (prev.res && !article.querySelector(':scope .tn-ext')) mount(article, prev.res.body.post, prev.res.server);
      return;
    }
    const entry = { statusId: link.statusId, res: null };
    seen.set(article, entry);
    article.querySelectorAll(':scope .tn-ext').forEach((n) => n.remove()); // stale pill from a reused article
    chrome.runtime.sendMessage({ type: 'tn-note', handle: link.handle, statusId: link.statusId }, (res) => {
      if (chrome.runtime.lastError || !res || !res.ok) return; // only tracked posts get a note
      if (seen.get(article) !== entry) return; // article now shows a different post
      entry.res = res;
      mount(article, res.body.post, res.server);
    });
  }

  function scan(root) {
    (root.querySelectorAll ? root.querySelectorAll('article') : []).forEach(check);
  }

  let pending = false;
  const mo = new MutationObserver(() => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      scan(document);
    });
  });
  mo.observe(document.body, { childList: true, subtree: true });
  scan(document);
})();
