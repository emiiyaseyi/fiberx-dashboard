// Local history: usage per day, devices seen, nicknames and internet outages.
'use strict';
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, 'data', 'history.json');
const data = { names: {}, seen: {}, daily: {}, outages: [], last: null, wifiDaily: {}, wifiLast: null, tests: [], plan: 50, budget: 0, events: [], health: {}, away: [] };
try {
  Object.assign(data, JSON.parse(fs.readFileSync(FILE, 'utf8')));
} catch (err) {
  // A missing file is a first run. A damaged one is kept aside, not overwritten.
  if (err.code !== 'ENOENT') fs.renameSync(FILE, `${FILE}.damaged-${Date.now()}`);
}

function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(data));
  fs.renameSync(`${FILE}.tmp`, FILE);
}

const day = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Adds the traffic since the previous sample to today's total. Returns bytes per second.
function recordTraffic(down, up, bootedAt, now = Date.now()) {
  const last = data.last;
  let rate = { down: 0, up: 0 };
  const sameBoot = last && down >= last.down && up >= last.up &&
    (!bootedAt || !last.bootedAt || Math.abs(bootedAt - last.bootedAt) < 180000);
  // Traffic from a gap that crosses midnight cannot be dated, so it is left out.
  if (sameBoot && day(last.at) === day(now)) {
    const total = (data.daily[day(now)] ||= { down: 0, up: 0 });
    total.down += down - last.down;
    total.up += up - last.up;
    const seconds = (now - last.at) / 1000;
    if (seconds > 0 && seconds < 60) {
      rate = { down: (down - last.down) / seconds, up: (up - last.up) / seconds };
      total.peak = Math.max(total.peak || 0, rate.down);
    }
  }
  // A gap that spans days is kept as one total, as it cannot be split by day.
  if (sameBoot && day(last.at) !== day(now)) {
    data.away = [...data.away, { from: last.at, to: now, down: down - last.down, up: up - last.up }].slice(-500);
  }
  data.last = { down, up, at: now, bootedAt: bootedAt || (sameBoot ? last.bootedAt : null) };
  return rate;
}

// Events shown in the activity log.
function log(type, mac, now) {
  data.events = [...data.events, { at: now, type, mac }].slice(-2000);
}

// Who was online at the previous check. Null until the first check after start.
let present = null;
let checkedAt = null;
function restartWatch() {
  present = null;
  checkedAt = null;
}

function recordDevices(list, now = Date.now()) {
  const online = new Set(list.filter((d) => d.online).map((d) => d.mac));
  const before = present;
  present = online;
  const firstRun = Object.keys(data.seen).length === 0;
  for (const d of list) {
    if (!firstRun && !data.seen[d.mac]) log('new', d.mac, now);
    const entry = (data.seen[d.mac] ||= { first: now, baseline: firstRun });
    Object.assign(entry, { host: d.host || entry.host || '', ip: d.ip, type: d.type || entry.type || '' });
    if (d.online) entry.lastOnline = now;
  }
  if (before) {
    for (const mac of online) if (!before.has(mac)) log('joined', mac, now);
    for (const mac of before) if (!online.has(mac)) log('left', mac, now);
  }
}

function recordInternet(up, now = Date.now()) {
  const open = data.outages.find((o) => !o.end);
  // Time actually watched, so reliability is not guessed for unwatched hours.
  if (checkedAt && now - checkedAt < 60000) {
    const h = (data.health[day(now)] ||= { watched: 0, offline: 0 });
    h.watched += now - checkedAt;
    if (!up) h.offline += now - checkedAt;
  }
  checkedAt = now;
  if (!up && !open) log('offline', null, now);
  if (up && open) log('online', null, now);
  if (!up && !open) data.outages.push({ start: now, end: null });
  if (up && open) open.end = now;
  data.outages = data.outages.slice(-1000);
}

// Usage per Wi-Fi network. These router counters can roll over at 4 GB.
function recordWifi(list, now = Date.now()) {
  const last = data.wifiLast;
  const usable = last && day(last.at) === day(now) && now - last.at < 120000;
  const counts = {};
  for (const w of list) {
    if (w.down === null || w.up === null) continue;
    counts[w.id] = { down: w.down, up: w.up };
    const before = usable && last.counts[w.id];
    if (!before) continue;
    const total = ((data.wifiDaily[day(now)] ||= {})[w.ssid] ||= { down: 0, up: 0 });
    for (const key of ['down', 'up']) {
      let delta = w[key] - before[key];
      // A small result after adding 4 GB means a rollover; otherwise it was a reset.
      if (delta < 0) delta += 2 ** 32;
      if (delta >= 0 && delta < 2e9) total[key] += delta;
    }
  }
  data.wifiLast = { at: now, counts };
}

function recordTest(result) {
  data.tests = [...data.tests, result].slice(-500);
  save();
}

function removeTest(at) {
  data.tests = data.tests.filter((t) => t.at !== at);
  save();
}

function setLimits(plan, budget) {
  if (plan > 0 && plan < 10000) data.plan = plan;
  data.budget = budget > 0 && budget < 1e6 ? budget : 0;
  save();
}

// An outage still open when monitoring stops has an unknown end.
function closeUnknown() {
  for (const o of data.outages) if (!o.end) Object.assign(o, { end: o.start, unknownEnd: true });
}

function setName(mac, name) {
  if (!Object.hasOwn(data.seen, mac)) return false;
  if (name) data.names[mac] = name;
  else delete data.names[mac];
  save();
  return true;
}

// Removes an offline device and its nickname.
function forget(mac) {
  if (!Object.hasOwn(data.seen, mac) || present?.has(mac)) return false;
  delete data.seen[mac];
  delete data.names[mac];
  data.events = data.events.filter((e) => e.mac !== mac);
  save();
  return true;
}

closeUnknown();
module.exports = { setLimits, removeTest, forget, restartWatch, data, save, day, recordWifi, recordTest, recordTraffic, recordDevices, recordInternet, closeUnknown, setName };
