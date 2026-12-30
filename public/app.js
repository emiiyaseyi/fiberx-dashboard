'use strict';
const $ = (id) => document.getElementById(id);

// All router-supplied text is added as text nodes, never as HTML.
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}
function svg(tag, attrs = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}
const label = (x, y, text, anchor = 'start') => {
  const t = svg('text', { x, y, 'text-anchor': anchor });
  t.textContent = text;
  return t;
};

function bytes(n) {
  if (n === null || n === undefined) return '--';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1000 && i < units.length - 1) { n /= 1000; i += 1; }
  return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}
function speed(bytesPerSecond) {
  const bits = bytesPerSecond * 8;
  if (bits >= 1e9) return `${(bits / 1e9).toFixed(2)} Gbps`;
  if (bits >= 1e6) return `${(bits / 1e6).toFixed(1)} Mbps`;
  return `${Math.round(bits / 1e3)} Kbps`;
}
function duration(seconds) {
  const d = Math.floor(seconds / 86400), h = Math.floor(seconds / 3600) % 24, m = Math.floor(seconds / 60) % 60;
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}
const when = (t) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// Received optical power. GPON class B+ receivers work from about -27 to -8 dBm.
function signal(rx) {
  if (rx === null) return 'No reading';
  if (rx < -27 || rx > -8) return 'Out of range: report to MTN';
  return rx < -25 ? 'Weak' : 'Good';
}

function tip(event, text) {
  const t = $('tip');
  t.textContent = text;
  t.hidden = false;
  t.style.left = `${Math.min(event.clientX + 12, innerWidth - t.offsetWidth - 8)}px`;
  t.style.top = `${event.clientY - t.offsetHeight - 10}px`;
}
function hover(node, text) {
  node.addEventListener('pointermove', (e) => tip(e, text));
  node.addEventListener('pointerleave', () => { $('tip').hidden = true; });
}

function frame(host, max, format) {
  const width = Math.max(host.clientWidth, 280), height = 192;
  const root = svg('svg', { viewBox: `0 0 ${width} ${height}` });
  const plot = { left: 70, right: width, top: 8, bottom: height - 22 };
  for (const share of [0, 0.5, 1]) {
    const y = plot.bottom - share * (plot.bottom - plot.top);
    root.append(svg('line', { x1: plot.left, x2: plot.right, y1: y, y2: y, class: 'grid' }), label(0, y + 4, format(max * share)));
  }
  host.replaceChildren(root);
  return { root, plot, y: (v) => plot.bottom - (v / max) * (plot.bottom - plot.top) };
}

function speedChart(rates) {
  const host = $('speed');
  if (rates.length < 2) return host.replaceChildren(el('p', { className: 'muted', textContent: 'Collecting the first readings...' }));
  const max = Math.max(125000, ...rates.flatMap((r) => [r.down, r.up]));
  const { root, plot, y } = frame(host, max, speed);
  const step = (plot.right - plot.left) / (rates.length - 1);
  for (const key of ['down', 'up']) {
    root.append(svg('polyline', {
      points: rates.map((r, i) => `${plot.left + i * step},${y(r[key])}`).join(' '),
      fill: 'none', stroke: `var(--${key})`, 'stroke-width': 2, 'stroke-linejoin': 'round',
    }));
  }
  rates.forEach((r, i) => {
    const hit = svg('rect', { x: plot.left + (i - 0.5) * step, y: plot.top, width: step, height: plot.bottom - plot.top, fill: 'transparent' });
    hover(hit, `${new Date(r.at).toLocaleTimeString()}\nDownload ${speed(r.down)}\nUpload ${speed(r.up)}`);
    root.append(hit);
  });
}

function dailyChart(daily) {
  const host = $('daily');
  const days = Object.keys(daily).sort().slice(-31);
  if (!days.length) return host.replaceChildren(el('p', { className: 'muted', textContent: 'No usage recorded in this period.' }));
  const max = Math.max(1e6, ...days.flatMap((d) => [daily[d].down, daily[d].up]));
  const { root, plot, y } = frame(host, max, bytes);
  const slot = (plot.right - plot.left) / Math.max(days.length, 7);
  const bar = Math.min(18, slot / 3);
  days.forEach((day, i) => {
    const middle = plot.left + slot * (i + 0.5);
    const name = new Date(`${day}T00:00`).toLocaleDateString([], { day: 'numeric', month: 'short' });
    [['down', middle - bar - 1], ['up', middle + 1]].forEach(([key, x]) => {
      const top = y(daily[day][key]), h = plot.bottom - top, r = Math.min(4, h, bar / 2);
      root.append(svg('path', {
        d: `M${x},${plot.bottom}v${-(h - r)}q0,${-r} ${r},${-r}h${bar - 2 * r}q${r},0 ${r},${r}v${h - r}z`,
        fill: `var(--${key})`,
      }));
    });
    const hit = svg('rect', { x: middle - slot / 2, y: plot.top, width: slot, height: plot.bottom - plot.top, fill: 'transparent' });
    hover(hit, `${name}\nDownload ${bytes(daily[day].down)}\nUpload ${bytes(daily[day].up)}`);
    root.append(hit);
    if ((days.length - 1 - i) % Math.ceil(days.length / 8) === 0) root.append(label(middle, plot.bottom + 16, name, 'middle'));
  });
}

const row = (left, right) => el('div', {}, el('span', { textContent: left }), el('span', { textContent: right }));
const tile = (title, value, note) => el('div', { className: 'card tile' },
  el('div', { className: 'muted small', textContent: title }),
  el('div', { className: 'value', textContent: value }),
  el('div', { className: 'muted small', textContent: note }));

let state = null;

// The chosen period as inclusive day keys (YYYY-MM-DD).
const dayKey = (t) => new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 10);
function period() {
  const choice = $('range').value;
  if (choice === 'all') return ['0000-00-00', '9999-99-99'];
  if (choice === 'custom') return [$('from').value || '0000-00-00', $('to').value || '9999-99-99'];
  const from = new Date();
  from.setDate(from.getDate() - Number(choice) + 1);
  return [dayKey(from.getTime()), state.today];
}
const within = (key) => { const [from, to] = period(); return key >= from && key <= to; };
const pick = (byDay) => Object.fromEntries(Object.entries(byDay).filter(([day]) => within(day)));
const sum = (rows) => rows.reduce((a, r) => ({ down: a.down + r.down, up: a.up + r.up }), { down: 0, up: 0 });

function deviceName(d) {
  if (d.name) return d.name;
  if (d.host) return d.host;
  const android = /android-dhcp-(\d+)/.exec(d.type);
  if (android) return `Android ${android[1]} device`;
  if (/^MSFT/.test(d.type)) return 'Windows device';
  return 'Unnamed device';
}
// Phones often use a made-up "private" address, marked by this bit.
const isPrivate = (mac) => (parseInt(mac[1], 16) & 2) !== 0;

function deviceRows() {
  const query = $('search').value.trim().toLowerCase();
  const ssids = new Map(state.wifi.map((w) => [`SSID${w.id}`, `${w.ssid} (${w.band})`]));
  const [from, to] = period();
  const list = state.devices
    .filter((d) => dayKey(d.firstSeen) <= to && dayKey(d.lastOnline || d.firstSeen) >= from)
    .filter((d) => `${deviceName(d)} ${d.host} ${d.ip} ${d.mac}`.toLowerCase().includes(query))
    .sort((a, b) => b.online - a.online || (a.name || a.host).localeCompare(b.name || b.host));
  // Keep the buttons still while a change is being saved.
  if ([...$('devices').querySelectorAll('button')].some((b) => b.disabled)) return;
  $('devices').replaceChildren(...list.map((d) => {
    const rename = el('button', { textContent: 'Rename' });
    rename.addEventListener('click', async () => {
      const name = prompt('Name for this device (leave empty to clear):', d.name || d.host);
      if (name === null) return;
      await post('/api/name', { mac: d.mac, name });
      refresh();
    });
    const forget = el('button', { textContent: 'Forget', hidden: d.online });
    forget.addEventListener('click', async () => {
      if (!confirm(`Remove ${deviceName(d)} from the list?`)) return;
      await post('/api/forget', { mac: d.mac });
      refresh();
    });
    const blocked = state.blocked.includes(d.mac);
    const block = el('button', { textContent: blocked ? 'Unblock' : 'Block' });
    block.addEventListener('click', async () => {
      if (!blocked && !confirm(`Block ${deviceName(d)} from your Wi-Fi?`)) return;
      block.disabled = true;
      block.textContent = 'Saving...';
      try {
        await post('/api/block', { mac: d.mac, blocked: !blocked });
      } catch (err) {
        alert(err.message);
      }
      // Allow the table to redraw with the new state.
      block.disabled = false;
      block.textContent = blocked ? 'Unblock' : 'Block';
      refresh();
    });
    const title = el('td', {},
      el('strong', { textContent: deviceName(d) }),
      ...(d.isNew ? [el('span', { className: 'badge', textContent: 'NEW' })] : []),
      el('div', { className: 'muted small', textContent: isPrivate(d.mac) ? `${d.mac} · private address` : d.mac }));
    const link = !d.online ? '--' : d.wifi ? ssids.get(d.port) || 'Wi-Fi' : `Cable ${d.port}`;
    const [h, m] = (d.connectedFor || '0:0').split(':').map(Number);
    const status = state.blocked.includes(d.mac) ? 'Blocked' : d.online ? `Online ${duration(h * 3600 + m * 60)}`
      : d.lastOnline ? `Last seen ${when(d.lastOnline)}` : 'Offline';
    return el('tr', {}, title, el('td', { textContent: d.online ? d.ip : '--' }), el('td', { textContent: link }),
      el('td', { textContent: status, className: state.blocked.includes(d.mac) ? 'blocked' : d.online ? 'online' : 'muted' }), el('td', {}, block, ' ', rename, ' ', forget));
  }));
}

function render() {
  $('phone').hidden = !state.onThisPc;
  $('phoneStatus').textContent = state.remoteReady ? 'A password is set. Saving a new one replaces it.' : 'Set a password before opening the dashboard on your phone.';
  const { optic, info, internet, rates, daily, today, error } = state;
  $('pill').textContent = internet === null ? 'Connecting...' : internet ? '● Internet online' : '▲ Internet offline';
  $('pill').className = `pill ${internet === null ? '' : internet ? 'good' : 'bad'}`;
  $('warning').textContent = error || '';
  $('warning').hidden = !error;

  const rate = rates.at(-1) || { down: 0, up: 0 };
  const used = sum(Object.values(pick(daily)));
  const periodName = $('range').selectedOptions[0].textContent.toLowerCase();
  const uptime = info?.uptime ? info.uptime + (Date.now() - info.at) / 1000 : null;
  $('tiles').replaceChildren(
    tile('Download now', speed(rate.down), `Upload ${speed(rate.up)}`),
    tile(`Used: ${periodName}`, bytes(used.down + used.up), `${bytes(used.down)} down, ${bytes(used.up)} up`),
    tile('Fibre signal', optic?.rx != null ? `${optic.rx} dBm` : '--', optic ? signal(optic.rx) : ''),
    reliability(),
    monthTile(),
    tile('Devices online', String(state.devices.filter((d) => d.online).length), `${state.devices.length} seen in total`));

  speedChart(rates);
  dailyChart(pick(daily));
  networkRows();
  testRows();
  $('away').replaceChildren(...state.away.filter((a) => within(dayKey(a.to))).slice(0, 10).map((a) =>
    row(`While away, ${when(a.from)} to ${when(a.to)}`, `${bytes(a.down)} down, ${bytes(a.up)} up`)));
  activityRows();
  parentalForm();
  settingsForm();
  $('savedLogin').textContent = state.remembered ? 'The router password is saved on this PC, encrypted.' : 'The router password is not saved. To save it, sign out and tick the box when signing in.';
  $('forgetLogin').hidden = !state.remembered;
  $('pause').textContent = state.paused ? 'Resume' : 'Pause';
  if (state.paused) {
    $('pill').textContent = 'Tracking paused';
    $('pill').className = 'pill';
  }
  deviceRows();

  $('wifi').replaceChildren(...state.wifi.map((w) =>
    row(`${w.ssid} · ${w.band}`, w.enabled ? `On, channel ${w.channel}` : 'Off')));
  const outages = state.outages.filter((o) => within(dayKey(o.start)));
  $('outages').replaceChildren(...(outages.length ? outages.map((o) =>
    row(when(o.start), o.unknownEnd ? 'End not observed' : o.end ? `Lasted ${duration((o.end - o.start) / 1000)}` : 'Ongoing'))
    : [el('p', { className: 'muted', textContent: 'No outages recorded in this period.' })]));
  $('router').replaceChildren(
    row('Model', info?.model || '--'),
    row('Software', info?.software || '--'),
    row('Running for', uptime ? duration(uptime) : '--'),
    row('Processor / memory in use', info?.cpu != null ? `${info.cpu}% / ${info.memory}%` : '--'),
    row('Optical temperature', optic?.temperature != null ? `${optic.temperature} °C` : '--'),
    row('Laser output', optic?.tx != null ? `${optic.tx} dBm` : '--'),
    row('Data since router started', optic ? `${bytes(optic.down)} down, ${bytes(optic.up)} up` : '--'));
}

function networkRows() {
  const totals = {};
  for (const byName of Object.values(pick(state.wifiDaily))) {
    for (const [name, use] of Object.entries(byName)) totals[name] = sum([totals[name] || { down: 0, up: 0 }, use]);
  }
  const rows = Object.entries(totals).map(([name, t]) => row(name, `${bytes(t.down)} down, ${bytes(t.up)} up`));
  $('networks').replaceChildren(...(rows.length ? rows : [el('p', { className: 'muted', textContent: 'No Wi-Fi usage recorded in this period yet.' })]));
}

function testRows() {
  $('plan').textContent = state.plan;
  const tests = state.tests.filter((t) => within(dayKey(t.at)));
  const rows = tests.slice(0, 8).map((t) => {
    const line = row(when(t.at), `${t.down} Mbps down (${Math.round((t.down / state.plan) * 100)}% of plan)${t.up ? `, ${t.up} up` : ''} `);
    const remove = el('button', { textContent: 'Delete' });
    remove.addEventListener('click', async () => {
      await post('/api/test-delete', { at: t.at });
      refresh();
    });
    line.lastChild.append(remove);
    return line;
  });
  if (tests.length > 1) {
    const average = tests.reduce((a, t) => a + t.down, 0) / tests.length;
    rows.unshift(row(`Average of ${tests.length} tests`, `${average.toFixed(1)} Mbps (${Math.round((average / state.plan) * 100)}% of plan)`));
  }
  const peak = Math.max(0, ...Object.values(pick(state.daily)).map((d) => d.peak || 0));
  if (peak) rows.unshift(row('Highest total traffic, all devices (5-second burst)', speed(peak)));
  $('tests').replaceChildren(...(rows.length ? rows : [el('p', { className: 'muted', textContent: 'No speed tests in this period.' })]));
}

function reliability() {
  const days = Object.values(pick(state.health));
  const watched = days.reduce((a, h) => a + h.watched, 0);
  const offline = days.reduce((a, h) => a + h.offline, 0);
  return tile('Internet reliability', watched ? `${(100 - (offline / watched) * 100).toFixed(1)}%` : '--',
    watched ? `Over ${duration(watched / 1000)} watched` : 'Not enough data yet');
}

function eventText(e) {
  if (e.type === 'offline') return 'Internet went offline';
  if (e.type === 'online') return 'Internet came back';
  const device = state.devices.find((d) => d.mac === e.mac);
  const name = device ? deviceName(device) : e.mac;
  return { new: `New device: ${name}`, joined: `${name} connected`, left: `${name} disconnected` }[e.type];
}

function activityRows() {
  const events = state.events.filter((e) => within(dayKey(e.at))).slice(0, 100);
  $('activity').replaceChildren(...(events.length ? events.map((e) => row(eventText(e), when(e.at)))
    : [el('p', { className: 'muted', textContent: 'Nothing recorded in this period.' })]));
}

// Notifications appear only while this page is open in a tab.
let lastAlert = Date.now();
function alerts() {
  const fresh = state.events.filter((e) => e.at > lastAlert && (e.type === 'new' || e.type === 'offline'));
  if (state.events.length) lastAlert = Math.max(lastAlert, state.events[0].at);
  if (!$('alerts').checked || !window.Notification || Notification.permission !== 'granted') return;
  for (const e of fresh) new Notification('FiberX', { body: eventText(e) });
}

// The form is filled from the router until the user starts editing it.
let editing = false;
const BETTING = ['bet9ja.com', 'sportybet.com', 'betking.com', '1xbet.ng', 'betway.com.ng', 'nairabet.com', 'msport.com', 'bangbet.com'];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
$('days').append(...DAYS.map((day, i) => el('label', {}, el('input', { type: 'checkbox', value: String(i + 1), checked: true }), ` ${day}`)));
const ticked = (id) => [...$(id).querySelectorAll('input:checked')].map((i) => i.value);

function parentalForm() {
  const saved = state.parental;
  $('saveParental').disabled = !saved || $('saveParental').textContent !== 'Save to router';
  if (editing || !saved) return;
  $('everyone').checked = saved.everyone;
  $('children').replaceChildren(...state.devices.map((d) => el('label', {},
    el('input', { type: 'checkbox', value: d.mac, checked: saved.devices.includes(d.mac) }), ` ${deviceName(d)}`)));
  $('hoursOn').checked = Boolean(saved.hours);
  if (saved.hours) {
    $('hoursFrom').value = saved.hours.from;
    $('hoursTo').value = saved.hours.to;
    for (const box of $('days').querySelectorAll('input')) box.checked = saved.hours.days.includes(Number(box.value));
  }
  $('sites').value = saved.sites.join('\n');
  countSites();
}

$('parentalForm').addEventListener('input', () => { editing = true; });
const ADULT = ['pornhub.com', 'xvideos.com', 'xnxx.com', 'xhamster.com', 'redtube.com', 'youporn.com', 'spankbang.com', 'eporner.com', 'chaturbate.com', 'stripchat.com', 'onlyfans.com', 'brazzers.com'];
const siteLines = () => $('sites').value.split(/\s+/).filter(Boolean);
function countSites() {
  $('siteCount').textContent = `${siteLines().length} of 128 sites`;
}
for (const [button, list] of [['betting', BETTING], ['adult', ADULT]]) {
  $(button).addEventListener('click', () => {
    $('sites').value = [...new Set([...siteLines(), ...list])].join('\n');
    editing = true;
    countSites();
  });
}
$('sites').addEventListener('input', countSites);
$('parentalForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const status = $('parentalStatus');
  $('saveParental').disabled = true;
  $('saveParental').textContent = 'Saving, please wait...';
  status.textContent = '';
  try {
    await post('/api/parental', {
      everyone: $('everyone').checked,
      devices: ticked('children'),
      hours: $('hoursOn').checked ? { from: $('hoursFrom').value, to: $('hoursTo').value, days: ticked('days') } : null,
      sites: $('sites').value.split(/\s+/).filter(Boolean),
    });
    editing = false;
    status.className = 'online';
    status.textContent = 'Saved on the router.';
  } catch (err) {
    status.className = 'blocked';
    status.textContent = err.message;
  }
  $('saveParental').disabled = false;
  $('saveParental').textContent = 'Save to router';
  refresh();
});

function monthUse() {
  const month = state.today.slice(0, 7);
  const days = Object.entries(state.daily).filter(([day]) => day.startsWith(month)).map(([, use]) => use);
  const away = state.away.filter((a) => dayKey(a.to).startsWith(month));
  const total = sum([...days, ...away]);
  return total.down + total.up;
}
function monthTile() {
  const used = monthUse();
  if (!state.budget) return tile('This month', bytes(used), 'No limit set');
  const share = Math.round((used / (state.budget * 1e9)) * 100);
  return tile('This month', bytes(used), `${share}% of ${state.budget} GB${share >= 100 ? ': limit passed' : share >= 80 ? ': nearly there' : ''}`);
}

function settingsForm() {
  for (const [id, value] of [['setPlan', state.plan], ['setBudget', state.budget]]) {
    if (document.activeElement !== $(id)) $(id).value = value;
  }
}
$('settingsForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  await post('/api/settings', { plan: $('setPlan').value, budget: $('setBudget').value });
  document.activeElement.blur();
  refresh();
});
$('forgetLogin').addEventListener('click', async () => {
  await post('/api/forget-login', {});
  refresh();
});
$('pause').addEventListener('click', async () => {
  $('pause').disabled = true;
  try {
    await post('/api/pause', { paused: !state.paused });
  } catch (err) {
    alert(err.message);
  }
  $('pause').disabled = false;
  refresh();
});

function exportCsv() {
  const days = Object.entries(pick(state.daily)).sort();
  const text = ['date,download_bytes,upload_bytes', ...days.map(([d, u]) => `${d},${u.down},${u.up}`)].join('\n');
  const link = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/csv' })), download: 'fiberx-usage.csv' });
  link.click();
  URL.revokeObjectURL(link.href);
}

// Appearance and section choices are remembered by this browser.
function setTheme(value) {
  document.documentElement.dataset.theme = value;
  localStorage.setItem('theme', value);
}
const hidden = new Set(JSON.parse(localStorage.getItem('hidden') || '[]'));
for (const section of document.querySelectorAll('[data-section]')) {
  const name = section.dataset.section;
  const box = el('input', { type: 'checkbox', checked: !hidden.has(name) });
  section.hidden = hidden.has(name);
  box.addEventListener('change', () => {
    section.hidden = !box.checked;
    if (box.checked) hidden.delete(name);
    else hidden.add(name);
    localStorage.setItem('hidden', JSON.stringify([...hidden]));
    if (state?.signedIn) render();
  });
  $('customize').append(el('label', {}, box, ` ${name}`));
}
$('theme').value = localStorage.getItem('theme') || '';
setTheme($('theme').value);
$('theme').addEventListener('change', () => setTheme($('theme').value));
$('range').addEventListener('change', () => {
  for (const node of document.querySelectorAll('.custom')) node.hidden = $('range').value !== 'custom';
  render();
});
$('from').addEventListener('change', render);
$('to').addEventListener('change', render);
$('export').addEventListener('click', exportCsv);
$('restart').addEventListener('click', async () => {
  if (!confirm('Restart the router? Internet and Wi-Fi will drop for a few minutes for everyone.')) return;
  try {
    await post('/api/restart', {});
    alert('Restart sent. The dashboard will reconnect when the router is back.');
  } catch (err) {
    alert(err.message);
  }
});
$('alerts').checked = localStorage.getItem('alerts') === 'on' && window.Notification?.permission === 'granted';
$('alerts').addEventListener('change', async () => {
  if ($('alerts').checked && (await window.Notification?.requestPermission()) !== 'granted') $('alerts').checked = false;
  localStorage.setItem('alerts', $('alerts').checked ? 'on' : 'off');
});
$('testForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('testError').textContent = '';
  try {
    await post('/api/test', { down: $('testDown').value, up: $('testUp').value });
    $('testForm').reset();
  } catch (err) {
    $('testError').textContent = err.message;
  }
  refresh();
});

async function post(url, data) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  const answer = await res.json();
  if (!res.ok) throw new Error(answer.error);
  return answer;
}

async function refresh() {
  try {
    state = await (await fetch('/api/state')).json();
  } catch {
    $('warning').textContent = 'The dashboard program has stopped. Start it again with: node server.js';
    $('warning').hidden = false;
    return;
  }
  $('lock').hidden = !state.locked;
  if (state.locked) {
    $('signin').hidden = true;
    $('app').hidden = true;
    $('lockHint').textContent = state.passwordSet ? 'You are viewing from another device.' : 'Set a password first, in the dashboard on your PC.';
    return;
  }
  $('signin').hidden = state.signedIn;
  $('app').hidden = !state.signedIn;
  if (state.signedIn) { render(); alerts(); }
  else if (state.error) $('error').textContent = state.error;
}

async function submitPassword(url, input, error) {
  error.textContent = '';
  try {
    await post(url, { password: input.value });
    input.value = '';
    refresh();
  } catch (err) {
    error.textContent = err.message;
  }
}
$('unlockForm').addEventListener('submit', (e) => { e.preventDefault(); submitPassword('/api/unlock', $('unlockPassword'), $('unlockError')); });
$('phoneForm').addEventListener('submit', (e) => { e.preventDefault(); submitPassword('/api/remote-password', $('phonePassword'), $('phoneError')); });
$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('submit').disabled = true;
  $('submit').textContent = 'Signing in...';
  $('error').textContent = '';
  try {
    const answer = await post('/api/login', { username: $('username').value, password: $('password').value, remember: $('remember').checked });
    if (answer.warning) alert(answer.warning);
    $('password').value = '';
    await refresh();
  } catch (err) {
    $('error').textContent = err.message;
  } finally {
    $('submit').disabled = false;
    $('submit').textContent = 'Sign in';
  }
});
$('reveal').addEventListener('click', () => {
  const show = $('password').type === 'password';
  $('password').type = show ? 'text' : 'password';
  $('reveal').textContent = show ? 'Hide' : 'Show';
  $('reveal').setAttribute('aria-pressed', String(show));
});
$('signout').addEventListener('click', async () => { await post('/api/logout', {}); $('error').textContent = ''; refresh(); });
$('search').addEventListener('input', deviceRows);
refresh();
setInterval(refresh, 5000);
