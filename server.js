// FiberX dashboard: local bridge between your browser and a Huawei HG8145X7 router.
// Read-only: it never changes router settings. No dependencies. Run: node server.js
'use strict';
const http = require('http');
const https = require('https');
const net = require('net');
const fs = require('fs');
const path = require('path');
const parse = require('./parse');
const store = require('./store');
const { survey } = require('./survey');
const remote = require('./remote');
const remember = require('./remember');
const { blocker } = require('./block');
const { parental, summary } = require('./parental');

const PORT = Number(process.env.PORT) || 8787;
const ROUTER = process.env.ROUTER_IP || '192.168.100.1';

let cookie = null;      // router session, memory only
let credentials = null; // memory only, used to sign in again when the session expires
let timer = null;
let signingIn = false;
let generation = 0;
let live = emptyState();

function emptyState() {
  return { optic: null, devices: [], info: null, wifi: [], blocked: [], parental: null, paused: false, internet: null, rates: [], updatedAt: null, error: null };
}

// The router uses a self-signed certificate (HTTPS on port 80), so it cannot be
// verified. This exception applies only to requests sent to the router.
function router(method, urlPath, body, cookieHeader) {
  return new Promise((resolve, reject) => {
    const headers = { Referer: `https://${ROUTER}:80/` };
    if (cookieHeader) headers.Cookie = cookieHeader;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      headers['Content-Length'] = Buffer.byteLength(body);
    }
    const req = https.request(
      { host: ROUTER, port: 80, method, path: urlPath, headers, rejectUnauthorized: false, timeout: 10000 },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
      });
    req.on('timeout', () => req.destroy(new Error('The router did not respond in time.')));
    req.on('error', reject);
    req.end(body);
  });
}

// One attempt only: the router locks the login after repeated failures.
async function login({ username, password }) {
  // With a saved login, never send the password to a different device.
  const saved = remember.stored();
  if (saved && (await remember.identify(ROUTER)) !== saved.router) {
    if (autoConnecting || credentials) throw new Error('This is not the router the login was saved for.');
  }
  const token = (await router('POST', '/asp/GetRandCount.asp', '')).text.replace(/^\uFEFF/, '').trim();
  const form = new URLSearchParams({
    UserName: username,
    PassWord: Buffer.from(password, 'utf8').toString('base64'),
    Language: 'english',
    'x.X_HW_Token': token,
  }).toString();
  const res = await router('POST', '/login.cgi', form, 'Cookie=body:Language:english:id=-1');
  const session = (res.headers['set-cookie'] || []).find((c) => /sid=/i.test(c));
  if (!session) return false;
  cookie = session.split(';')[0];
  return true;
}

const read = async (page) => (await router('GET', page, undefined, cookie)).text;
const filter = blocker((method, page, body) => router(method, page, body, cookie));
let changing = false;
let autoStopped = false; // set by Sign out, or by a rejected saved login
const family = parental((method, page, body) => router(method, page, body, cookie));

// True if a well-known public address accepts a connection from this PC.
function reach(host) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port: 443, timeout: 3000 });
    const done = (ok) => { socket.destroy(); resolve(ok); };
    socket.on('connect', () => done(true));
    socket.on('timeout', () => done(false));
    socket.on('error', () => done(false));
  });
}

function showBlocked(f) {
  live.blocked = f.enabled && !f.allowList ? [...new Set(f.rules.map((r) => r.mac))] : [];
}
// A problem with the block list must not stop the rest of the dashboard.
async function readBlocked() {
  try {
    showBlocked(await filter.read());
  } catch (err) {
    console.log(`Block list: ${err.message}`);
  }
}

async function poll(mine, tick) {
  try {
    let optic = parse.optic(await read('/html/amp/opticinfo/opticinfo.asp'));
    if (!optic) {
      // The session has expired. Try once more with the same credentials.
      if (!(await login(credentials))) return signOut('The router session ended. Please sign in again.');
      optic = parse.optic(await read('/html/amp/opticinfo/opticinfo.asp'));
      if (!optic) throw new Error('The router did not return its status page.');
    }
    const sampledAt = Date.now();
    if (mine !== generation) return;

    if (tick === 1) {
      await survey((method, page, body) => router(method, page, body, cookie))
        .catch((err) => console.log(`Control page copy failed: ${err.message}`));
    }
    if (tick % 12 === 0) {
      const info = parse.info(await read('/html/ssmp/deviceinfo/deviceinfo.asp'));
      if (info) live.info = { ...info, at: Date.now() };
    }
    if (tick % 6 === 0) {
      live.wifi = parse.wifi(await read('/html/amp/wlaninfo/wlaninfo.asp'));
      store.recordWifi(live.wifi);
      await readBlocked();
      try {
        if (!changing) live.parental = summary(await family.read());
      } catch (err) {
        console.log(`Parental control: ${err.message}`);
      }
    }
    if (tick % 6 === 0) {
      const devices = parse.devices(await read('/html/bbsp/common/GetLanUserDevInfo.asp'));
      if (devices.length) {
        live.devices = devices;
        store.recordDevices(devices);
      }
    }
    const internet = (await Promise.all([reach('1.1.1.1'), reach('8.8.8.8')])).some(Boolean);
    if (mine !== generation) return;

    live.optic = optic;
    live.internet = internet;
    store.recordInternet(internet);
    if (optic.down !== null && optic.up !== null) {
      const booted = live.info?.uptime ? live.info.at - live.info.uptime * 1000 : null;
      live.rates.push({ at: sampledAt, ...store.recordTraffic(optic.down, optic.up, booted, sampledAt) });
      live.rates = live.rates.slice(-60);
    }
    live.updatedAt = Date.now();
    live.error = null;
    store.save();
  } catch (err) {
    if (mine !== generation) return;
    live.error = `Cannot read the router: ${err.message}`;
  }
  if (mine === generation) timer = setTimeout(poll, 5000, mine, tick + 1);
}

// Frees the router's single login, as its own Logout button does.
async function releaseRouter(session) {
  if (!session) return;
  try {
    const page = await router('GET', '/html/bbsp/parentalctrl/parentalctrlmac.asp', undefined, session);
    const token = (page.text.match(/id="hwonttoken"\s+value="([^"]+)"/) || [])[1];
    if (token) await router('POST', '/logout.cgi?RequestFile=html/logout.html', new URLSearchParams({ 'x.X_HW_Token': token }).toString(), session);
  } catch {
    // The session then expires on the router by itself.
  }
}

// Stops reading the router but remembers the login until sign-out, so it can resume.
async function setPaused(paused) {
  if (paused === live.paused) return;
  if (!paused) {
    if (!(await login(credentials))) return signOut('The router rejected the saved login. Please sign in again.');
    live.paused = false;
    poll(generation, 0);
    return;
  }
  generation += 1;
  clearTimeout(timer);
  const session = cookie;
  cookie = null;
  Object.assign(live, { paused: true, rates: [], error: null });
  store.restartWatch();
  store.closeUnknown();
  store.save();
  await releaseRouter(session);
}

function signOut(message = null) {
  generation += 1;
  clearTimeout(timer);
  cookie = null;
  credentials = null;
  live = emptyState();
  live.error = message;
  store.restartWatch();
  store.closeUnknown();
  store.save();
}

// Signs in with the saved login once the home router is in reach.
let autoConnecting = false;
async function autoConnect() {
  const saved = remember.stored();
  if (!saved || credentials || signingIn || autoStopped || autoConnecting) return;
  autoConnecting = true;
  try {
    if ((await remember.identify(ROUTER)) !== saved.router) return;
    const attempt = await remember.load();
    if (await login(attempt)) {
      credentials = attempt;
      live.error = null;
      poll(generation, 0);
    } else {
      // Do not keep trying a refused password: the router would lock the login.
      autoStopped = true;
      live.error = 'The router refused the saved login. Sign in again.';
    }
  } catch (err) {
    console.log(`Automatic sign-in: ${err.message}`);
  } finally {
    autoConnecting = false;
  }
}

function snapshot() {
  const now = Date.now();
  const names = store.data.names;
  const online = new Map(live.devices.filter((d) => d.online).map((d) => [d.mac, d]));
  const devices = Object.entries(store.data.seen).map(([mac, s]) => {
    const d = online.get(mac);
    return {
      mac,
      type: s.type || '',
      name: names[mac] || '',
      host: s.host,
      ip: s.ip,
      online: Boolean(d),
      wifi: d ? d.wifi : null,
      port: d ? d.port : '',
      connectedFor: d ? d.connectedFor : '',
      firstSeen: s.first,
      lastOnline: s.lastOnline || null,
      isNew: !s.baseline && !names[mac] && now - s.first < 86400000,
    };
  });
  return {
    signedIn: Boolean(credentials),
    ...live,
    devices,
    daily: store.data.daily,
    today: store.day(now),
    outages: store.data.outages.slice().reverse(),
    wifiDaily: store.data.wifiDaily,
    tests: store.data.tests.slice().reverse(),
    plan: store.data.plan,
    budget: store.data.budget,
    remembered: Boolean(remember.stored()),
    events: store.data.events.slice(-500).reverse(),
    health: store.data.health,
    away: store.data.away.slice().reverse(),
  };
}

function send(res, status, type, body) {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'",
  });
  res.end(body);
}
const json = (res, status, data) => send(res, status, 'application/json', JSON.stringify(data));

async function body(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 8192) throw new Error('Request too large');
  }
  return JSON.parse(raw || '{}');
}

const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};

const server = http.createServer(async (req, res) => {
  // Accept this PC, or this PC's private Tailscale name. Refuse everything else.
  const host = req.headers.host || '';
  const onThisPc = [`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(host) && !req.headers['x-forwarded-for'];
  if (!onThisPc && !/^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/i.test(host)) return send(res, 403, 'text/plain', 'Forbidden');
  const unlocked = onThisPc || remote.allowed(req.headers.cookie);

  if (req.method === 'GET' && Object.hasOwn(FILES, req.url)) {
    const [file, type] = FILES[req.url];
    return send(res, 200, type, fs.readFileSync(path.join(__dirname, 'public', file)));
  }
  if (req.method === 'GET' && req.url === '/api/state') {
    if (!unlocked) return json(res, 200, { locked: true, passwordSet: remote.isSet() });
    return json(res, 200, { ...snapshot(), onThisPc, remoteReady: remote.isSet(), remembered: Boolean(remember.stored()) });
  }

  if (req.method === 'GET' && req.url === '/api/backup' && unlocked) {
    res.setHeader('Content-Disposition', 'attachment; filename="fiberx-history.json"');
    return json(res, 200, store.data);
  }
  if (req.method !== 'POST') return send(res, 404, 'text/plain', 'Not found');
  if (req.headers.origin !== `${onThisPc ? 'http' : 'https'}://${host}`) return json(res, 403, { error: 'Forbidden' });

  try {
    const input = await body(req);
    if (live.paused && ['/api/block', '/api/parental', '/api/restart'].includes(req.url)) {
      return json(res, 409, { error: 'Tracking is paused. Press Resume first.' });
    }
    if (req.url === '/api/unlock') {
      const token = remote.unlock(String(input.password || ''));
      if (!token) return json(res, 401, { error: 'Wrong password. After five wrong tries, wait 15 minutes.' });
      res.setHeader('Set-Cookie', `fx=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=2592000`);
      return json(res, 200, {});
    }
    if (!unlocked) return json(res, 403, { error: 'Enter the dashboard password first.' });
    if (req.url === '/api/remote-password') {
      const password = String(input.password || '');
      if (!onThisPc) return json(res, 403, { error: 'Set this on the PC itself.' });
      if (password.length < 10) return json(res, 400, { error: 'Use at least 10 characters.' });
      remote.setPassword(password);
      return json(res, 200, {});
    }
    if (req.url === '/api/login') {
      const attempt = { username: String(input.username || ''), password: String(input.password || '') };
      if (!attempt.username || !attempt.password) return json(res, 400, { error: 'Enter both username and password.' });
      if (signingIn) return json(res, 409, { error: 'A sign-in is already running.' });
      signingIn = true;
      try {
        signOut();
        if (!(await login(attempt))) {
          return json(res, 401, { error: 'The router rejected that login. Check it before retrying, as repeated failures lock it.' });
        }
        credentials = attempt;
        autoStopped = false;
        poll(generation, 0);
        let warning = null;
        if (input.remember && onThisPc) {
          try {
            const identity = await remember.identify(ROUTER);
            if (!identity) throw new Error('the router could not be identified');
            await remember.save(attempt, identity);
          } catch (err) {
            warning = `Signed in, but the login was not saved: ${err.message.split('\n')[0]}`;
          }
        }
        return json(res, 200, { warning });
      } finally {
        signingIn = false;
      }
    }
    if (req.url === '/api/forget-login') {
      remember.forget();
      return json(res, 200, {});
    }
    if (req.url === '/api/pause') {
      if (!credentials) return json(res, 401, { error: 'Sign in to the router first.' });
      await setPaused(Boolean(input.paused));
      return json(res, 200, {});
    }
    if (req.url === '/api/settings') {
      store.setLimits(Number(input.plan), Number(input.budget));
      return json(res, 200, {});
    }
    if (req.url === '/api/logout') {
      const session = cookie;
      autoStopped = true;
      signOut();
      await releaseRouter(session);
      return json(res, 200, {});
    }
    if (req.url === '/api/test') {
      const down = Number(input.down);
      const up = Number(input.up) || null;
      if (!(down > 0 && down < 10000)) return json(res, 400, { error: 'Enter the download speed in Mbps.' });
      store.recordTest({ at: Date.now(), down, up });
      return json(res, 200, {});
    }
    if (req.url === '/api/test-delete') {
      store.removeTest(Number(input.at));
      return json(res, 200, {});
    }
    if (req.url === '/api/parental') {
      if (!credentials) return json(res, 401, { error: 'Sign in to the router first.' });
      if (changing) return json(res, 409, { error: 'Another change is still being saved.' });
      changing = true;
      try {
        live.parental = summary(await family.apply(input));
        return json(res, 200, {});
      } catch (err) {
        return json(res, 502, { error: err.message });
      } finally {
        changing = false;
      }
    }
    if (req.url === '/api/restart') {
      if (!credentials) return json(res, 401, { error: 'Sign in to the router first.' });
      // The same request the router's own pages use to reboot it.
      const page = await read('/html/amp/opticinfo/opticinfo.asp');
      const token = (page.match(/id="onttoken1"[^>]*value="([^"]+)"/) || [])[1];
      if (!token) return json(res, 502, { error: 'The router did not give a restart token.' });
      const reply = await router('POST', '/resetBoard.cgi?&RequestFile=html/amp/opticinfo/opticinfo.asp',
        new URLSearchParams({ 'x.X_HW_Token': token }).toString(), cookie);
      if (reply.status !== 200) return json(res, 502, { error: `The router refused to restart (${reply.status}).` });
      return json(res, 200, {});
    }
    if (req.url === '/api/block') {
      const mac = String(input.mac);
      if (!credentials) return json(res, 401, { error: 'Sign in to the router first.' });
      if (!Object.hasOwn(store.data.seen, mac)) return json(res, 404, { error: 'Unknown device' });
      const device = live.devices.find((d) => d.mac === mac);
      if (device?.online && !device.wifi) return json(res, 409, { error: 'This device uses a cable, which the Wi-Fi block cannot stop.' });
      const networks = live.wifi.filter((w) => w.enabled).map((w) => w.id);
      if (!networks.length) return json(res, 409, { error: 'Wi-Fi networks are not loaded yet. Try again in a moment.' });
      if (changing) return json(res, 409, { error: 'Another change is still being saved.' });
      changing = true;
      try {
        showBlocked(input.blocked
          ? await filter.block(mac, store.data.names[mac] || store.data.seen[mac].host || 'device', networks)
          : await filter.unblock(mac));
        return json(res, 200, {});
      } catch (err) {
        return json(res, 502, { error: err.message });
      } finally {
        changing = false;
      }
    }
    if (req.url === '/api/forget') {
      const mac = String(input.mac);
      if (live.devices.some((d) => d.mac === mac && d.online)) return json(res, 409, { error: 'That device is online.' });
      if (!store.forget(mac)) return json(res, 404, { error: 'Unknown device' });
      live.devices = live.devices.filter((d) => d.mac !== mac);
      return json(res, 200, {});
    }
    if (req.url === '/api/name') {
      const ok = store.setName(String(input.mac), String(input.name || '').trim().slice(0, 40));
      return json(res, ok ? 200 : 404, ok ? {} : { error: 'Unknown device' });
    }
    return json(res, 404, { error: 'Not found' });
  } catch (err) {
    return json(res, 502, { error: `Could not reach the router: ${err.message}` });
  }
});

// A second copy, for example start.cmd while already running, just exits.
server.on('error', (err) => {
  console.log(err.code === 'EADDRINUSE' ? `FiberX is already running: http://localhost:${PORT}` : err.message);
  process.exit(err.code === 'EADDRINUSE' ? 0 : 1);
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Open http://localhost:${PORT}`);
  autoConnect();
  setInterval(autoConnect, 30000);
});
