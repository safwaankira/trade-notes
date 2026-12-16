const $ = (id) => document.getElementById(id);
const status = (t) => ($('status').textContent = t);

tnGetServer().then((s) => ($('server').value = s));

$('save').addEventListener('click', async () => {
  let url;
  try {
    url = new URL($('server').value.trim());
  } catch {
    return status('Not a valid URL.');
  }
  if (!/^https?:$/.test(url.protocol)) return status('Use http(s).');
  const origin = url.origin;
  if (origin !== TN_DEFAULT_SERVER) {
    const granted = await chrome.permissions.request({ origins: [`${origin}/*`] });
    if (!granted) return status(`Access to ${origin} was not granted.`);
  }
  await tnSetServer(origin);
  chrome.runtime.sendMessage({ type: 'tn-clear' });
  status(`Saved: ${origin}. Reload x.com tabs.`);
});

$('test').addEventListener('click', () => {
  status('Checking…');
  chrome.runtime.sendMessage({ type: 'tn-health' }, (r) => {
    if (!r || !r.ok) return status(`Could not reach the server: ${r?.error || 'HTTP error'}`);
    status(`OK · ${r.body.posts} posts · last refresh ${r.body.lastRefresh}`);
  });
});
