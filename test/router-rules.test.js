// Checks blocking and parental control against a pretend router. No hardware needed.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { blocker } = require('../block');
const { parental, summary } = require('../parental');

const call = (name, args) => `new ${name}(${args.map((a) => `"${a}"`).join(',')})`;
const TOKEN = '<input id="hwonttoken" value="t">';

function fakeFilter({ allowList = '0' } = {}) {
  let enabled = '0';
  let rules = [];
  let n = 0;
  return async (method, path, body) => {
    if (method === 'POST') {
      const form = new URLSearchParams(body);
      if (path.startsWith('/add')) rules.push([`rule${(n += 1)}`, form.get('x.SSIDName'), 'x', form.get('x.SourceMACAddress')]);
      if (path.startsWith('/set')) enabled = form.get('x.WlanMacFilterRight');
      if (path.startsWith('/del')) rules = rules.filter((r) => !form.has(r[0]));
    }
    const text = `var enableFilter = '${enabled}';\nvar Mode = '${allowList}';\n${rules.map((r) => call('stMacFilter', r)).join(',')}\n${TOKEN}`;
    return { status: 200, text };
  };
}

function fakeParental() {
  const root = 'InternetGatewayDevice.X_HW_Security.ParentalCtrl';
  let set = null;
  let lists = { hours: [], sites: [], bound: [] };
  let n = 0;
  return async (method, path, body) => {
    if (method === 'GET') {
      if (!path.includes('info')) return { status: 200, text: TOKEN };
      const template = set ? call('TemplatesListClass', [`${root}.Templates.2`, 'FiberX', 0, set.sites, '', '', 0, set.hours]) : '';
      const text = `var TemplatesListArray; ${template} ${lists.hours.map((r) => call('DurationListClass', r)).join()}
        ${lists.sites.map((r) => call('UrlFilterUrlAddress', r)).join()} ${lists.bound.map((r) => call('ChildListClass', r)).join()}`;
      return { status: 200, text };
    }
    const form = new URLSearchParams(body);
    const query = path.split('?')[1];
    n += 1;
    if (path.startsWith('/add')) {
      if (query.startsWith('x_SAVE_A')) set = { sites: '0', hours: '0' };
      else if (query.includes('.Duration')) lists.hours.push([`${root}.Templates.2.Duration.${n}`, form.get('x.StartTime'), form.get('x.EndTime'), form.get('x.RepeatDay')]);
      else if (query.includes('.UrlFilter')) lists.sites.push([`${root}.Templates.2.UrlFilter.${n}`, form.get('x.UrlAddress')]);
      else lists.bound.push([`${root}.MAC.${n}`, form.get('x.MACAddress'), 'FiberX', form.get('x.TemplateInst')]);
    }
    if (form.has('x.UrlFilterRight')) set.sites = form.get('x.UrlFilterRight');
    if (form.has('x.DurationRight')) set.hours = form.get('x.DurationRight');
    if (path.startsWith('/del')) {
      lists = Object.fromEntries(Object.entries(lists).map(([key, rows]) => [key, rows.filter((r) => !form.has(r[0]))]));
    }
    return { status: 404, text: '' };
  };
}

test('blocks on every network and removes only that device', async () => {
  const api = blocker(fakeFilter());
  await api.block('aa:bb:cc:dd:ee:01', 'Phone', ['1', '5']);
  const both = await api.block('aa:bb:cc:dd:ee:02', 'TV', ['1']);
  assert.strictEqual(both.rules.length, 3);
  assert.strictEqual(both.enabled, true);
  assert.strictEqual((await api.unblock('aa:bb:cc:dd:ee:01')).rules.length, 1);
});

test('leaves an allow-list router alone', async () => {
  await assert.rejects(blocker(fakeFilter({ allowList: '1' })).block('aa:bb:cc:dd:ee:03', 'x', ['1']), /allow list/);
});

test('saves overnight hours and cleaned site names', async () => {
  const api = parental(fakeParental());
  const mac = 'aa:bb:cc:dd:ee:01';
  const hours = { from: '21:00', to: '06:00', days: [5, 7] };
  const saved = summary(await api.apply({ devices: [mac], sites: ['https://Example.com/x'], hours }));
  assert.deepStrictEqual(saved, { everyone: false, devices: [mac], sites: ['example.com'], hours });
});

test('refuses rules that would block nothing or cut everyone off', async () => {
  const api = parental(fakeParental());
  await assert.rejects(api.apply({ sites: ['example.com'] }), /at least one device/);
  await assert.rejects(api.apply({ everyone: true, hours: { from: '01:00', to: '02:00', days: [1] } }), /cut you off/);
  await assert.rejects(api.apply({ everyone: true, sites: ['not a site'] }), /not a site name/);
});
