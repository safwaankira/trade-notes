// Content script: finds tweets, asks the background worker for a Trade Note, injects a collapsed pill.
(function () {
  'use strict';
  const U = globalThis.TradeNotesUI;
  const seen = new WeakMap(); // article -> { statusId, res }
  const STATUS_RE = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d{5,25})(?:\/|$)/;

  function permalink(article) {
    // The tweet's own permalink is the status link wrapping its <time>.
    const time = article.querySelector('a[href*="/status/"] time');
    const a = time ? time.closest('a') : null;
    if (!a) return null;
    const m = new URL(a.href, location.origin).pathname.match(STATUS_RE);
    return m ? { handle: m[1], statusId: m[2] } : null;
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
    const text = article.querySelector('[data-testid="tweetText"]');
    if (text && text.parentElement) text.parentElement.insertAdjacentElement('afterend', box);
    else article.appendChild(box);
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
