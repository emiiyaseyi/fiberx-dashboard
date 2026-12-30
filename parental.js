// Parental control using the router's own rules, so it works while this PC is off.
// The dashboard manages one rule set on the router, named "FiberX".
'use strict';
const { records } = require('./parse');

const INFO = '/html/bbsp/common/parentalctrlinfo.asp';
const PAGE = '/html/bbsp/parentalctrl/parentalctrlmac.asp';
const ROOT = 'InternetGatewayDevice.X_HW_Security.ParentalCtrl';
const NAME = 'FiberX';
const EVERYONE = 'ff:ff:ff:ff:ff:ff';

function parseRules(text) {
  const templates = [...records(text, 'TemplatesListClass'), ...records(text, 'TemplatesListExClass')];
  const mine = templates.find((r) => r[1] === NAME);
  const id = mine ? mine[0].split('.').pop() : null;
  const under = (domain) => id !== null && domain.startsWith(`${ROOT}.Templates.${id}.`);
  return {
    id,
    sitesOn: mine?.[3] === '1',
    hoursOn: mine?.[7] === '1',
    hours: records(text, 'DurationListClass').filter((r) => under(r[0])).map((r) => ({ domain: r[0], from: r[1], to: r[2], days: r[3] })),
    sites: records(text, 'UrlFilterUrlAddress').filter((r) => under(r[0])).map((r) => ({ domain: r[0], url: r[1] })),
    bound: records(text, 'ChildListClass').map((r) => ({ domain: r[0], mac: r[1].toLowerCase(), template: r[3] })),
  };
}

const cleanSite = (s) => String(s).trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '');

// The router needs a start before the end, so an overnight block becomes two.
function periods({ from, to, days }) {
  const list = days.join(',');
  if (from < to) return [{ from, to, days: list }];
  const next = days.map((d) => (d % 7) + 1).sort().join(',');
  return [{ from, to: '23:59', days: list }, ...(to === '00:00' ? [] : [{ from: '00:00', to, days: next }])];
}

function validate(input) {
  const sites = [...new Set((input.sites || []).map(cleanSite).filter(Boolean))];
  const bad = sites.find((s) => s.length > 64 || !/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(s));
  if (bad) throw new Error(`"${bad}" is not a site name like example.com.`);
  let hours = null;
  if (input.hours) {
    const { from, to } = input.hours;
    const days = [...new Set((input.hours.days || []).map(Number))].filter((d) => d >= 1 && d <= 7).sort();
    const time = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!time.test(from) || !time.test(to) || from === to) throw new Error('Choose a start and end time that differ.');
    if (!days.length) throw new Error('Choose at least one day.');
    hours = { from, to, days };
  }
  const everyone = Boolean(input.everyone);
  const devices = everyone ? [EVERYONE] : [...new Set((input.devices || []).map((m) => String(m).toLowerCase()))];
  if (devices.some((m) => !/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(m))) throw new Error('Unknown device.');
  if (everyone && hours) throw new Error('Blocked hours for every device would cut you off too. Pick the devices instead.');
  if ((sites.length || hours) && !devices.length) throw new Error('Tick at least one device, or "Every device". Without that the rules block nothing.');
  if (devices.length > 8) throw new Error('The router allows rules for up to 8 devices.');
  if (sites.length > 128) throw new Error('The router holds up to 128 sites.');
  return { sites, hours, devices };
}

function parental(request) {
  async function read() {
    const res = await request('GET', INFO);
    if (res.status !== 200 || !res.text.includes('TemplatesListArray')) throw new Error('The router did not return its parental control rules.');
    return parseRules(res.text);
  }

  // Success is judged by reading the rules back, as the router's replies vary.
  async function send(action, query, fields) {
    const token = ((await request('GET', PAGE)).text.match(/id="hwonttoken"\s+value="([^"]+)"/) || [])[1];
    if (!token) throw new Error('The router did not give a change token.');
    const body = new URLSearchParams({ ...fields, 'x.X_HW_Token': token }).toString();
    await request('POST', `/${action}.cgi?${query}`, body);
  }
  const later = 'RequestFile=html/ipv6/not_find_file.asp';
  const remove = (rows) => rows.length && send('del', later, Object.fromEntries(rows.map((r) => [r.domain, ''])));

  async function apply(input) {
    const want = validate(input);
    let now = await read();
    if (now.id === null) {
      await send('add', `x_SAVE_A=${ROOT}.Templates&RequestFile=html/bbsp/parentalctrl/parentalctrltime.asp`,
        { 'x_SAVE_A.Name': NAME, 'x_SAVE_A.StartDate': '', 'x_SAVE_A.EndDate': '' });
      now = await read();
      if (now.id === null) throw new Error('The router did not create the rule set. It may already hold the most it allows.');
    }
    const template = `${ROOT}.Templates.${now.id}`;
    const clash = now.bound.find((b) => b.template !== now.id && want.devices.includes(b.mac));
    if (clash) throw new Error('A chosen device already has another parental rule on the router. Remove it there first.');

    // Release devices first, change the rules, then bind the chosen devices.
    await remove(now.bound.filter((b) => b.template === now.id && !want.devices.includes(b.mac)));

    await remove(now.hours);
    for (const p of want.hours ? periods(want.hours) : []) {
      await send('add', `x=${template}.Duration&y=${template}&${later}`, {
        'x.StartTime': p.from, 'x.EndTime': p.to, 'x.RepeatDay': p.days, 'y.DurationRight': '1', 'y.DurationPolicy': '0',
      });
    }
    await send('set', `x=${template}&${later}`, { 'x.DurationRight': want.hours ? '1' : '0', 'x.DurationPolicy': '0' });

    await remove(now.sites.filter((s) => !want.sites.includes(s.url)));
    for (const url of want.sites.filter((u) => !now.sites.some((s) => s.url === u))) {
      await send('add', `x=${template}.UrlFilter&${later}`, { 'x.UrlAddress': url });
    }
    await send('set', `x=${template}&${later}`, { 'x.UrlFilterPolicy': '0' });
    await send('set', `x=${template}&${later}`, { 'x.UrlFilterRight': want.sites.length ? '1' : '0' });

    for (const mac of want.devices.filter((m) => !now.bound.some((b) => b.template === now.id && b.mac === m))) {
      await send('add', `x=${ROOT}.MAC&RequestFile=html/bbsp/parentalctrl/parentalctrlmac.asp`,
        { 'x.MACAddress': mac.toUpperCase(), 'x.Description': NAME, 'x.TemplateInst': now.id });
    }

    const after = await read();
    const missing = [];
    const savedSites = after.sites.map((s) => s.url);
    if (!want.sites.every((s) => savedSites.includes(s))) missing.push(`sites (saved ${savedSites.length} of ${want.sites.length})`);
    const expected = want.hours ? periods(want.hours).length : 0;
    if (after.hours.length !== expected || after.hoursOn !== Boolean(want.hours)) missing.push('blocked hours');
    if (after.sitesOn !== Boolean(want.sites.length)) missing.push('site filter switch');
    const bound = after.bound.filter((b) => b.template === after.id).map((b) => b.mac);
    if (bound.length !== want.devices.length || !want.devices.every((m) => bound.includes(m))) missing.push('devices');
    if (missing.length) throw new Error(`The router did not save: ${missing.join(', ')}. Check Parental Control on the router.`);
    return after;
  }

  return { read, apply };
}

// The saved rules in the shape the page's form uses.
function summary(rules) {
  const mine = rules.bound.filter((b) => b.template === rules.id).map((b) => b.mac);
  const evening = rules.hours.find((h) => h.from !== '00:00') || rules.hours[0];
  const morning = rules.hours.find((h) => h !== evening);
  return {
    everyone: mine.includes(EVERYONE),
    devices: mine.filter((m) => m !== EVERYONE),
    sites: rules.sites.map((s) => s.url),
    hours: rules.hoursOn && evening
      ? { from: evening.from, to: morning ? morning.to : evening.to, days: evening.days.split(',').map(Number) }
      : null,
  };
}

module.exports = { parental, parseRules, summary };
