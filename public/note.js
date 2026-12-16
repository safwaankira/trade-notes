/* Trade Notes renderer — shared by the web app and the Chrome extension.
 * Builds DOM with createElement/textContent only: post text and handles are untrusted and never parsed as HTML.
 * Exposes globalThis.TradeNotesUI = { noteBox, traderBox, postCard, noteText, pill, el, link, safeUrl, pct }.
 */
(function () {
  'use strict';

  var LABEL = { backed: 'Backed', exit_posted: 'Exit posted', talk_only: 'Talk, no trade', trimmed_after: 'Trimmed after posting', shill_exit: 'Shill → exit', exited_before: 'Exited before posting', no_data: 'Not enough data' };
  var SHORT = { backed: 'BACKED', exit_posted: 'EXIT POSTED', talk_only: 'TALK ONLY', trimmed_after: 'TRIMMED', shill_exit: 'EXITED', exited_before: 'EXITED', no_data: 'NO DATA' };
  var SEVERITY = ['shill_exit', 'exited_before', 'talk_only', 'trimmed_after', 'backed', 'exit_posted', 'no_data'];

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  function safeUrl(u) {
    if (typeof u !== 'string') return null;
    try {
      var p = new URL(u);
      return p.protocol === 'https:' || p.protocol === 'http:' ? p.href : null;
    } catch (e) {
      return null;
    }
  }

  function link(text, href, cls) {
    var url = safeUrl(href);
    if (!url) return el('span', cls, text);
    var a = el('a', cls, text);
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer nofollow';
    return a;
  }

  function pct(p, signed) {
    if (p === null || p === undefined || !isFinite(p)) return '—';
    var r = Math.round(p * 10) / 10;
    return (signed && r > 0 ? '+' : '') + r.toFixed(1).replace('-', '−') + '%';
  }

  function money(p) {
    if (p === null || p === undefined || !isFinite(p)) return '—';
    var a = Math.abs(p);
    return '$' + p.toLocaleString('en-US', { maximumFractionDigits: a >= 1000 ? 0 : a >= 1 ? 2 : 6 });
  }

  function dur(min) {
    if (min < 60) return Math.max(1, Math.round(min)) + 'm';
    if (min < 72 * 60) return Math.round(min / 60) + 'h';
    return Math.round(min / 1440) + 'd';
  }

  function day(iso) {
    return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  }

  function sym(n) {
    return '$' + (n.asset || '?');
  }

  function mainNote(post) {
    var notes = post.notes.slice().sort(function (a, b) { return SEVERITY.indexOf(a.verdict.code) - SEVERITY.indexOf(b.verdict.code); });
    return notes[0] || null;
  }

  /** One plain sentence explaining the verdict. */
  function why(n, handle) {
    var who = '@' + (handle || 'trader');
    var call = (n.direction === 'short' ? 'bearish' : 'bullish') + ' on ' + sym(n);
    switch (n.verdict.code) {
      case 'shill_exit':
        var x = n.exitAfterPost;
        return who + ' posted ' + call + ', then fully closed the ' + n.direction + ' ' + sym(n) + ' position ' + dur(x.minutes) + ' later' + (x.price != null ? ' at ' + money(x.price) : '') + '.';
      case 'trimmed_after':
        var tr = n.trimAfterPost;
        return who + ' posted ' + call + ', then reduced the position ' + dur(tr.minutes) + ' later' + (tr.price != null ? ' at ' + money(tr.price) : '') + '. A partial trim, not a full exit within 72h.';
      case 'exited_before':
        var b = n.exitBeforePost;
        return who + ' closed a ' + n.direction + ' ' + sym(n) + ' position ' + dur(b.minutes) + ' before posting ' + call + ', and held none when posting.';
      case 'talk_only':
        return who + ' posted ' + call + ' with no ' + n.direction + ' position on record: none open now, none at post time, no trade within 24h.';
      case 'backed':
        if (n.heldNow) return who + ' holds the ' + n.direction + ' ' + sym(n) + ' position they are talking about, open since ' + day(n.heldNow.openAt) + '.';
        if (n.openNearPost) return who + ' ' + (n.openNearPost.type === 'increase' ? 'added to' : 'opened') + ' ' + sym(n) + ' within 24h of this post.';
        return who + ' was in a ' + n.direction + ' ' + sym(n) + ' position when posting.';
      case 'exit_posted':
        return who + ' posted this exit publicly; Centaur recorded the close.';
      default:
        return 'Centaur has no usable position data for this call yet.';
    }
  }

  /** At most two inline stats. */
  function stats(n, record) {
    var out = [];
    var c = n.verdict.code;
    if (c === 'shill_exit') {
      out.push(['Exit after post', dur(n.exitAfterPost.minutes)]);
      out.push(['Exit price', money(n.exitAfterPost.price)]);
    } else if (c === 'trimmed_after') {
      out.push(['Trimmed after post', dur(n.trimAfterPost.minutes)]);
      out.push(['Trim price', money(n.trimAfterPost.price)]);
    } else if (c === 'exited_before') {
      out.push(['Closed before post', dur(n.exitBeforePost.minutes)]);
      out.push(['Exit price', money(n.exitBeforePost.price)]);
    } else if (c === 'backed' && n.heldNow) {
      out.push(['Entry', money(n.heldNow.openPrice)]);
      out.push(['Return now', pct(n.heldNow.currentReturnPercentage, true)]);
    } else if (c === 'backed' && n.openNearPost) {
      out.push(['Entry', money(n.openNearPost.price)]);
    } else if (c === 'talk_only' && n.assetHistory && n.assetHistory.positions90d != null) {
      out.push([sym(n) + ' positions, 90d', String(n.assetHistory.positions90d)]);
    }
    if (out.length < 2 && record && record.winRatePercentage != null) out.push(['30D win rate', pct(record.winRatePercentage)]);
    return out.slice(0, 2);
  }

  var LINK_LABEL = { held: 'Opening post', open_near: 'Trade post', exit_after: 'Exit post', exit_before: 'Exit post' };

  function glyph() {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 16 16');
    s.setAttribute('width', '16');
    s.setAttribute('height', '16');
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('class', 'tn-glyph');
    var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', 'M2 2.5h12v8.5l-4 3.5H2z M10 15v-4h4');
    p.setAttribute('fill', 'none');
    p.setAttribute('stroke', 'currentColor');
    p.setAttribute('stroke-width', '1.5');
    p.setAttribute('stroke-linejoin', 'round');
    var l = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    l.setAttribute('d', 'M4.5 6h7M4.5 8.5h4.5');
    l.setAttribute('stroke', 'currentColor');
    l.setAttribute('stroke-width', '1.5');
    l.setAttribute('stroke-linecap', 'round');
    s.appendChild(p);
    s.appendChild(l);
    return s;
  }

  /**
   * The note box shown under a post.
   * opts: { howUrl: string|null }
   */
  function noteBox(post, opts) {
    opts = opts || {};
    var n = mainNote(post);
    var box = el('section', 'tn-note tn-tone-' + (n ? n.verdict.tone : 'grey'));
    box.setAttribute('aria-label', 'Trade Note: ' + (n ? n.verdict.label : 'no data'));
    var head = el('div', 'tn-note-h');
    head.appendChild(glyph());
    head.appendChild(el('b', null, 'Trade Note'));
    head.appendChild(el('span', 'tn-note-src', 'from Centaur position data'));
    box.appendChild(head);
    if (!n) {
      box.appendChild(el('p', 'tn-why', 'Centaur found no trade or view in this post.'));
      return box;
    }
    var v = el('p', 'tn-verdict');
    v.appendChild(el('span', 'tn-dot'));
    v.appendChild(el('span', null, n.verdict.label));
    box.appendChild(v);
    box.appendChild(el('p', 'tn-why', why(n, post.author && post.author.handle)));

    var st = stats(n, post.record);
    if (st.length) {
      var row = el('dl', 'tn-stats');
      st.forEach(function (s) {
        var d = el('div');
        d.appendChild(el('dt', null, s[0]));
        d.appendChild(el('dd', null, s[1]));
        row.appendChild(d);
      });
      box.appendChild(row);
    }

    var others = post.notes.filter(function (x) { return x !== n; });
    if (others.length) {
      var ul = el('ul', 'tn-others');
      others.slice(0, 3).forEach(function (o) {
        var li = el('li', 'tn-tone-' + o.verdict.tone);
        li.appendChild(el('span', 'tn-dot'));
        li.appendChild(el('span', 'tn-other-claim', (o.direction || '').toUpperCase() + ' ' + sym(o)));
        li.appendChild(el('span', 'tn-other-label', o.verdict.label));
        ul.appendChild(li);
      });
      if (others.length > 3) ul.appendChild(el('li', 'tn-more', '+' + (others.length - 3) + ' more calls'));
      box.appendChild(ul);
    }

    var links = el('div', 'tn-links');
    var used = {};
    (n.evidence || []).forEach(function (e) {
      var label = LINK_LABEL[e.kind];
      if (!label || !e.url || used[e.url]) return;
      used[e.url] = 1;
      links.appendChild(link(label + ' ↗', e.url, 'tn-link'));
    });
    if (links.childNodes.length) box.appendChild(links);

    var foot = el('div', 'tn-note-f');
    foot.appendChild(el('span', null, 'Rule-based: matched on trader + asset + direction'));
    if (opts.howUrl) {
      foot.appendChild(el('span', null, ' · '));
      var how = link('How notes work', opts.howUrl, 'tn-link-quiet');
      if (opts.howUrl.charAt(0) === '#') { how = el('a', 'tn-link-quiet', 'How notes work'); how.href = opts.howUrl; }
      foot.appendChild(how);
    }
    box.appendChild(foot);
    return box;
  }

  /** Note box for a tracked trader whose post Centaur doesn't have. */
  function traderBox(data) {
    var box = el('section', 'tn-note tn-tone-grey');
    var head = el('div', 'tn-note-h');
    head.appendChild(glyph());
    head.appendChild(el('b', null, 'Trade Note'));
    head.appendChild(el('span', 'tn-note-src', 'from Centaur position data'));
    box.appendChild(head);
    var t = data.trader || {};
    var v = el('p', 'tn-verdict');
    v.appendChild(el('span', 'tn-dot'));
    v.appendChild(el('span', null, data.reason === 'no_call_in_post' ? 'No trade or view in this post' : 'Post not in Centaur yet'));
    box.appendChild(v);
    box.appendChild(el('p', 'tn-why', '@' + (t.handle || '?') + ' is tracked. Here is how their latest calls line up with their positions.'));
    var st = [];
    if (data.record && data.record.winRatePercentage != null) st.push(['30D win rate', pct(data.record.winRatePercentage)]);
    st.push(['Open positions', String((data.openPositions || []).length)]);
    var row = el('dl', 'tn-stats');
    st.forEach(function (s) {
      var d = el('div');
      d.appendChild(el('dt', null, s[0]));
      d.appendChild(el('dd', null, s[1]));
      row.appendChild(d);
    });
    box.appendChild(row);
    var ul = el('ul', 'tn-others');
    (data.latestViews || []).forEach(function (p) {
      p.notes.forEach(function (o) {
        var li = el('li', 'tn-tone-' + o.verdict.tone);
        li.appendChild(el('span', 'tn-dot'));
        li.appendChild(link((o.direction || '').toUpperCase() + ' ' + sym(o) + ' · ' + day(p.writtenAt), p.url, 'tn-other-claim'));
        li.appendChild(el('span', 'tn-other-label', o.verdict.label));
        ul.appendChild(li);
      });
    });
    if (!ul.childNodes.length) ul.appendChild(el('li', 'tn-more', 'No recent calls on record.'));
    box.appendChild(ul);
    return box;
  }

  function ago(iso) {
    var s = (Date.now() - Date.parse(iso)) / 1000;
    if (s < 60) return 'now';
    if (s < 3600) return Math.floor(s / 60) + 'm';
    if (s < 86400) return Math.floor(s / 3600) + 'h';
    return day(iso);
  }

  function avatar(src, name, size) {
    var url = safeUrl(src);
    if (url) {
      var img = el('img', 'tn-avatar');
      img.src = url;
      img.alt = '';
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      img.width = size || 40;
      img.height = size || 40;
      img.onerror = function () { img.replaceWith(letter(name)); };
      return img;
    }
    return letter(name);
  }
  function letter(name) {
    var f = el('div', 'tn-avatar tn-avatar-letter', (name || '?').replace(/^@/, '').slice(0, 1).toUpperCase());
    f.setAttribute('aria-hidden', 'true');
    return f;
  }

  /** X-style post with its note directly underneath. opts: {howUrl, actions:bool, letterAvatar:bool} */
  function postCard(post, opts) {
    opts = opts || {};
    var a = post.author || {};
    var card = el('article', 'tn-post');
    card.dataset.verdict = post.verdict.code;
    card.appendChild(opts.letterAvatar ? letter(a.displayName || a.handle) : avatar(a.avatarUrl, a.displayName || a.handle));
    var body = el('div', 'tn-post-body');
    var head = el('div', 'tn-post-head');
    head.appendChild(el('span', 'tn-post-name', a.displayName || a.name || a.handle || 'Unknown'));
    head.appendChild(link('@' + (a.handle || '?'), a.profileUrl, 'tn-post-handle'));
    head.appendChild(el('span', 'tn-post-time', '· ' + ago(post.writtenAt)));
    body.appendChild(head);
    var text = el('p', 'tn-post-text', post.text || '(media post, no text)');
    body.appendChild(text);
    if ((post.text || '').length > 280 || (post.text || '').split('\n').length > 6) text.classList.add('tn-clamped');
    if (opts.showOriginal !== false) body.appendChild(link('Original post on X ↗', post.url, 'tn-post-link'));
    body.appendChild(noteBox(post, opts));
    if (opts.actions) {
      var bar = el('div', 'tn-actions');
      [['save', 'Save note as image'], ['copy', 'Copy note']].forEach(function (b) {
        var btn = el('button', 'tn-btn', b[1]);
        btn.type = 'button';
        btn.dataset.action = b[0];
        bar.appendChild(btn);
      });
      body.appendChild(bar);
    }
    card.appendChild(body);
    return card;
  }

  /** Plain-text note for quote-posting on X. */
  function noteText(post, siteUrl) {
    var n = mainNote(post);
    var lines = ['Trade Note on @' + (post.author && post.author.handle) + ' (from Centaur position data):'];
    if (n) {
      lines.push(n.verdict.label);
      lines.push(why(n, post.author && post.author.handle));
    }
    post.notes.filter(function (x) { return x !== n; }).slice(0, 3).forEach(function (o) {
      lines.push('• ' + (o.direction || '').toUpperCase() + ' ' + sym(o) + ': ' + o.verdict.label);
    });
    if (siteUrl) lines.push(siteUrl + '/?url=' + encodeURIComponent(post.url || ''));
    return lines.join('\n');
  }

  function pill(post) {
    var p = el('button', 'tn-pill tn-tone-' + post.verdict.tone);
    p.type = 'button';
    p.appendChild(glyph());
    p.appendChild(el('span', null, 'Trade Note: ' + SHORT[post.verdict.code]));
    p.setAttribute('aria-expanded', 'false');
    return p;
  }

  globalThis.TradeNotesUI = { noteBox: noteBox, traderBox: traderBox, postCard: postCard, noteText: noteText, pill: pill, el: el, link: link, safeUrl: safeUrl, pct: pct, ago: ago, LABEL: LABEL };
})();
