/* Trade Notes web app. All untrusted strings go through textContent (TradeNotesUI.el). */
(function () {
  'use strict';
  var U = window.TradeNotesUI;
  var el = U.el;
  var $ = function (id) { return document.getElementById(id); };
  var SITE = location.origin;
  var HTML2IMG = 'https://cdn.jsdelivr.net/npm/html-to-image@1.11.13/dist/html-to-image.js';
  var HTML2IMG_SRI = 'sha384-Tha/42qsYmpYmQ07pX+nJzkKumO0BzKJxK/uzVc7xyBQxVCUgQBhQIG8L7vXK+9C';

  var state = { posts: [], filter: 'all', board: null, boardSort: 'talk', boardAll: false };

  function getJSON(url) {
    return fetch(url, { headers: { accept: 'application/json' } }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (body) { return { status: r.status, body: body }; });
    });
  }

  function toast(msg) {
    var t = el('div', 'toast', msg);
    t.setAttribute('role', 'status');
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 2400);
  }

  function hhmm(iso) {
    return iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—';
  }

  // Honest freshness: when Centaur rate-limits us, say so and show the snapshot time.
  function freshness(body) {
    var b = $('banner');
    if (body && (body.stale || body.rateLimitedUntil)) {
      b.textContent = 'Live refresh is paused' + (body.rateLimitedUntil ? ' (Centaur rate limit, resumes about ' + hhmm(body.rateLimitedUntil) + ')' : '') + '. Showing data as of ' + hhmm(body.lastRefresh || body.computedAt) + '.';
      b.hidden = false;
      $('kicker-text').textContent = 'Snapshot as of ' + hhmm(body.lastRefresh || body.computedAt) + ' · last 7 days';
    } else if (body) {
      b.hidden = true;
    }
  }

  // ---------- image export + copy ----------
  var loader = null;
  function loadHtmlToImage() {
    if (window.htmlToImage) return Promise.resolve(window.htmlToImage);
    if (!loader) {
      loader = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = HTML2IMG;
        s.integrity = HTML2IMG_SRI;
        s.crossOrigin = 'anonymous';
        s.onload = function () { resolve(window.htmlToImage); };
        s.onerror = function () { loader = null; reject(new Error('could not load the image library')); };
        document.head.appendChild(s);
      });
    }
    return loader;
  }

  function exportCard(post) {
    var root = el('div', 'export');
    var top = el('div', 'export-top');
    var wm = document.querySelector('.top .wordmark').cloneNode(true);
    wm.removeAttribute('href');
    var tag = wm.querySelector('.wm-tag');
    if (tag) tag.remove();
    top.appendChild(wm);
    top.appendChild(el('span', 'export-src', 'Community Notes for trading calls · data: Centaur API v2'));
    root.appendChild(top);
    root.appendChild(U.postCard(post, { letterAvatar: true, showOriginal: false }));
    var foot = el('div', 'export-foot');
    foot.appendChild(el('span', null, (post.url || '').replace(/^https?:\/\//, '')));
    foot.appendChild(el('span', null, location.host + ' · ' + new Date(post.computedAt || Date.now()).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'));
    root.appendChild(foot);
    var t = root.querySelector('.tn-post-time');
    if (t) t.textContent = '· ' + new Date(post.writtenAt).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
    return root;
  }

  function saveImage(post) {
    var node = exportCard(post);
    document.body.appendChild(node);
    var opts = { width: 1200, height: 675, pixelRatio: 1, cacheBust: true, backgroundColor: '#000', style: { left: '0', position: 'static' } };
    return loadHtmlToImage()
      .then(function (h) {
        return h.toPng(node, opts).catch(function () { return h.toPng(node, Object.assign({ skipFonts: true }, opts)); });
      })
      .then(function (dataUrl) {
        var a = document.createElement('a');
        a.href = dataUrl;
        a.download = 'trade-note-' + (post.author.handle || 'post') + '-' + (post.statusId || 'x') + '.png';
        document.body.appendChild(a);
        a.click();
        a.remove();
        toast('Saved a 1200×675 image, ready to quote-post');
      })
      .catch(function (e) { toast('Could not render the image: ' + e.message); })
      .finally(function () { node.remove(); });
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    var ta = el('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    var ok = document.execCommand('copy');
    ta.remove();
    return ok ? Promise.resolve() : Promise.reject(new Error('copy blocked'));
  }

  function card(post) {
    var c = U.postCard(post, { actions: true, howUrl: '#how' });
    c.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-action]');
      if (!b) return;
      if (b.dataset.action === 'save') {
        b.disabled = true;
        saveImage(post).finally(function () { b.disabled = false; });
      } else {
        copyText(U.noteText(post, SITE)).then(function () { toast('Note copied with a link back'); }, function () { toast('Copy was blocked by the browser'); });
      }
    });
    return c;
  }

  // ---------- timeline ----------
  function matches(post, f) {
    var c = post.verdict.code;
    if (f === 'exited') return c === 'shill_exit' || c === 'exited_before';
    if (f === 'talk') return c === 'talk_only';
    if (f === 'trimmed') return c === 'trimmed_after';
    if (f === 'backed') return c === 'backed' || c === 'exit_posted';
    return true;
  }

  function renderFeed() {
    var box = $('posts');
    box.textContent = '';
    box.setAttribute('aria-busy', 'false');
    document.querySelectorAll('.chip').forEach(function (c) {
      var f = c.dataset.filter;
      c.querySelector('span').textContent = state.posts.filter(function (p) { return matches(p, f); }).length;
      var on = f === state.filter;
      c.classList.toggle('is-on', on);
      c.setAttribute('aria-pressed', String(on));
    });
    var shownAbove = {};
    if (state.filter === 'all' && state.board) (state.board.damning || []).forEach(function (p) { shownAbove[p.id] = 1; });
    var list = state.posts.filter(function (p) { return matches(p, state.filter) && !shownAbove[p.id]; });
    if (!list.length) {
      box.appendChild(el('div', 'state', state.posts.length ? 'No posts with this verdict in the last 7 days.' : 'No posts in the live feed right now.'));
      return;
    }
    var frag = document.createDocumentFragment();
    list.forEach(function (p) { frag.appendChild(card(p)); });
    box.appendChild(frag);
  }

  function loadFeed(attempt) {
    attempt = attempt || 0;
    return getJSON('/api/feed').then(function (r) {
      if (r.status !== 200) throw new Error(r.body.message || 'HTTP ' + r.status);
      state.posts = r.body.posts || [];
      $('computed-at').textContent = new Date(r.body.computedAt).toLocaleString();
      $('computed-at').dateTime = r.body.computedAt;
      freshness(r.body);
      renderSamples();
      renderFeed();
    }).catch(function (e) {
      var box = $('posts');
      box.textContent = '';
      if (attempt < 35) {
        box.appendChild(el('div', 'state', 'Building notes from Centaur… (' + e.message + ')'));
        setTimeout(function () { loadFeed(attempt + 1); }, 6000);
      } else {
        var s = el('div', 'state error', 'Could not load the live timeline: ' + e.message);
        var b = el('button', 'tn-btn', 'Retry');
        b.addEventListener('click', function () { loadFeed(0); });
        s.appendChild(b);
        box.appendChild(s);
      }
    });
  }

  document.querySelector('.chips').addEventListener('click', function (e) {
    var c = e.target.closest('.chip');
    if (!c) return;
    state.filter = c.dataset.filter;
    renderFeed();
  });

  // ---------- hero, damning, board ----------
  function renderHero(b) {
    var h = b.headline;
    if (!h || !h.calls) {
      $('hero-num').textContent = '—';
      $('hero-sub').textContent = 'No calls in the last 7 days yet.';
      return;
    }
    $('hero-num').textContent = Math.round(h.notBackedPct) + '%';
    $('hero-line').textContent = 'of ' + h.calls.toLocaleString('en-US') + ' calls on X this week had no matching Centaur position on record.';
    if (h.howMatched) $('how-matched').textContent = h.howMatched;
    var sub = $('hero-sub');
    sub.textContent = '';
    sub.appendChild(document.createTextNode('Across ' + b.tradersScanned + ' traders Centaur tracks: '));
    sub.appendChild(el('b', null, h.talkOnlyPct + '% talk with no trade'));
    sub.appendChild(document.createTextNode(', '));
    sub.appendChild(el('b', null, (h.shillExits || 0) + ' full exits within 72h of posting'));
    sub.appendChild(document.createTextNode(', ' + (h.exitedBefore || 0) + ' calls made right after closing the same position, ' + (h.trimmedAfter || 0) + ' partial trims after posting.'));
  }

  function renderDamning(b) {
    var box = $('damning');
    box.textContent = '';
    var list = b.damning || [];
    if (!list.length) {
      box.appendChild(el('div', 'state', 'No contradictions in the last 7 days. Every call was backed.'));
      return;
    }
    list.forEach(function (p) { box.appendChild(card(p)); });
  }

  function sortedTraders() {
    var t = (state.board.traders || []).slice();
    var k = state.boardSort;
    t.sort(function (a, b) {
      if (k === 'talk') return b.talkOnlyPct - a.talkOnlyPct || b.calls - a.calls;
      if (k === 'backed') return b.backedPct - a.backedPct || b.calls - a.calls;
      if (k === 'exit') return (a.fastestExit ? a.fastestExit.minutes : 1e12) - (b.fastestExit ? b.fastestExit.minutes : 1e12) || b.calls - a.calls;
      return b.calls - a.calls;
    });
    return t;
  }

  function avatarSmall(t) {
    var url = U.safeUrl(t.avatarUrl);
    if (url) {
      var img = el('img', 'tn-avatar');
      img.src = url; img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer'; img.width = 24; img.height = 24;
      return img;
    }
    return el('div', 'tn-avatar tn-avatar-letter', (t.handle || '?').slice(0, 1).toUpperCase());
  }

  function renderBoard() {
    var tb = $('board-rows');
    tb.textContent = '';
    var rows = sortedTraders();
    if (!rows.length) {
      var tr0 = el('tr');
      var td0 = el('td', 'state', 'No trader made 2+ calls in the last 7 days.');
      td0.colSpan = 6;
      tr0.appendChild(td0);
      tb.appendChild(tr0);
      return;
    }
    (state.boardAll ? rows : rows.slice(0, 20)).forEach(function (t) {
      var tr = el('tr');
      var who = el('td');
      var w = el('div', 'who');
      w.appendChild(avatarSmall(t));
      w.appendChild(U.link('@' + (t.handle || t.name || '?'), t.profileUrl, ''));
      who.appendChild(w);
      tr.appendChild(who);
      tr.appendChild(el('td', 'num', t.calls));
      var bt = el('td');
      var bar = el('div', 'bar');
      var track = el('div', 'bar-track');
      var fill = el('div', 'bar-fill');
      fill.style.width = Math.max(0, Math.min(100, t.backedPct || 0)) + '%';
      track.appendChild(fill);
      bar.appendChild(track);
      bar.appendChild(el('span', null, Math.round(t.backedPct) + '%'));
      bar.setAttribute('aria-label', t.backedPct + '% of calls backed by a position');
      bt.appendChild(bar);
      tr.appendChild(bt);
      tr.appendChild(el('td', 'num', Math.round(t.talkOnlyPct) + '%'));
      var ex = el('td', 'num');
      if (t.fastestExit) ex.appendChild(U.link(t.fastestExit.label + ' · $' + t.fastestExit.asset, t.fastestExit.postUrl, 'exit-fast'));
      else ex.textContent = '—';
      tr.appendChild(ex);
      tr.appendChild(el('td', 'num', t.record && t.record.winRatePercentage != null ? Math.round(t.record.winRatePercentage) + '%' : '—'));
      tb.appendChild(tr);
    });
    var more = $('board-more');
    more.hidden = state.boardAll || rows.length <= 20;
    more.textContent = 'Show all ' + rows.length + ' traders';
  }

  function loadBoard(attempt) {
    attempt = attempt || 0;
    return getJSON('/api/board').then(function (r) {
      if (r.status !== 200) throw new Error(r.body.message || 'HTTP ' + r.status);
      state.board = r.body;
      freshness(r.body);
      renderHero(r.body);
      renderDamning(r.body);
      if (state.posts.length) renderFeed();
      $('board-sub').textContent = 'Traders with at least 2 calls in the last 7 days · ' + r.body.postsScanned.toLocaleString('en-US') + ' posts checked · as of ' + hhmm(r.body.computedAt) + '.';
      renderBoard();
    }).catch(function (e) {
      var waiting = attempt < 30;
      var msg = (waiting ? 'Still computing the 7-day numbers… ' : 'Numbers unavailable: ') + e.message;
      $('hero-sub').textContent = msg;
      $('damning').textContent = '';
      $('damning').appendChild(el('div', 'state' + (waiting ? '' : ' error'), msg));
      var tb = $('board-rows');
      tb.textContent = '';
      var tr = el('tr');
      var td = el('td', 'state' + (waiting ? '' : ' error'), msg);
      td.colSpan = 6;
      tr.appendChild(td);
      tb.appendChild(tr);
      if (waiting) setTimeout(function () { loadBoard(attempt + 1); }, 8000);
    });
  }

  $('board-sort').addEventListener('change', function (e) { state.boardSort = e.target.value; renderBoard(); });
  $('board-more').addEventListener('click', function () { state.boardAll = true; renderBoard(); });

  // ---------- paste box ----------
  function showNote(url) {
    var out = $('paste-result');
    var btn = document.querySelector('#paste button');
    out.textContent = '';
    out.appendChild(el('div', 'state', 'Checking the post against Centaur position data…'));
    btn.disabled = true;
    return getJSON('/api/note?url=' + encodeURIComponent(url)).then(function (r) {
      out.textContent = '';
      var b = r.body || {};
      if (r.status === 404 && b.error === 'not_tracked') {
        out.appendChild(el('div', 'state', '@' + (b.handle || '?') + ' isn’t tracked by Centaur, so there’s no position data to check. Centaur follows about 400 traders.'));
      } else if (r.status === 400) {
        out.appendChild(el('div', 'state error', b.message || 'That doesn’t look like an X post link.'));
      } else if (r.status === 429 || r.status === 503) {
        out.appendChild(el('div', 'state', (b.message || 'Lookups are paused for a moment.') + ' Posts in the timeline below still work.'));
      } else if (r.status !== 200) {
        out.appendChild(el('div', 'state error', b.message || 'Lookup failed (HTTP ' + r.status + '). Try again.'));
      } else if (b.tracked && b.post) {
        out.appendChild(card(b.post));
        return b.post;
      } else {
        var wrap = el('div', 'tn-post');
        wrap.appendChild(el('div', 'tn-avatar tn-avatar-letter', ((b.trader && b.trader.handle) || '?').slice(0, 1).toUpperCase()));
        var body = el('div', 'tn-post-body');
        var head = el('div', 'tn-post-head');
        head.appendChild(el('span', 'tn-post-name', (b.trader && (b.trader.displayName || b.trader.name)) || 'Trader'));
        head.appendChild(U.link('@' + ((b.trader && b.trader.handle) || '?'), b.trader && b.trader.profileUrl, 'tn-post-handle'));
        body.appendChild(head);
        body.appendChild(U.link('Original post on X ↗', url, 'tn-post-link'));
        body.appendChild(U.traderBox(b));
        wrap.appendChild(body);
        out.appendChild(wrap);
      }
    }).catch(function (e) {
      out.textContent = '';
      out.appendChild(el('div', 'state error', 'Network error: ' + e.message));
    }).finally(function () { btn.disabled = false; });
  }

  $('paste').addEventListener('submit', function (e) {
    e.preventDefault();
    var url = $('paste-url').value.trim();
    if (!url) return;
    history.replaceState(null, '', '?url=' + encodeURIComponent(url));
    showNote(url);
  });

  // One-click sample URLs from the live feed: one per verdict type, top-level posts only.
  function renderSamples() {
    var box = $('samples');
    while (box.childNodes.length > 1) box.removeChild(box.lastChild);
    var picks = [
      ['Exited', function (p) { return p.verdict.code === 'exited_before' || p.verdict.code === 'shill_exit'; }],
      ['Talk only', function (p) { return p.verdict.code === 'talk_only'; }],
      ['Backed', function (p) { return p.verdict.code === 'backed'; }],
    ];
    picks.forEach(function (pk) {
      var p = state.posts.find(function (x) { return !x.isReply && x.url && pk[1](x); });
      if (!p) return;
      var b = el('button', 'sample tn-tone-' + p.verdict.tone, pk[0] + ': @' + p.author.handle);
      b.type = 'button';
      b.title = p.url;
      b.addEventListener('click', function () {
        $('paste-url').value = p.url;
        history.replaceState(null, '', '?url=' + encodeURIComponent(p.url));
        showNote(p.url);
      });
      box.appendChild(b);
    });
    box.hidden = box.childNodes.length <= 1;
  }

  // ---------- boot ----------
  var qs = new URLSearchParams(location.search).get('url');
  if (qs) {
    $('paste-url').value = qs;
    var noteP = showNote(qs);
    // ?url=…&card=1 shows the 1200×675 share card on its own (the same card "Save note as image" exports).
    if (new URLSearchParams(location.search).get('card') === '1') {
      document.body.classList.add('card-mode');
      noteP.then(function (post) {
        if (!post) { document.body.classList.remove('card-mode'); return; }
        var c = exportCard(post);
        c.classList.add('export-visible');
        document.body.appendChild(c);
      });
    }
  }
  loadBoard();
  loadFeed();
})();
