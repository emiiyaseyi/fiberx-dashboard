// Blocks devices with the router's own Wi-Fi MAC filter (block list mode).
// Each change is sent the way the router's page sends it, then read back.
'use strict';
const os = require('os');
const { records } = require('./parse');

const PAGE = '/html/bbsp/wlanmacfilter/wlanmacfilter.asp';
const RULE = 'InternetGatewayDevice.X_HW_Security.WLANMacFilter';

function parseFilter(text) {
  const value = (name) => (text.match(new RegExp(`var ${name}\\s*=\\s*'([^']*)'`)) || [])[1];
  const token = (text.match(/id="hwonttoken"\s+value="([^"]+)"/) || [])[1];
  if (value('enableFilter') === undefined || value('Mode') === undefined || !token) return null;
  return {
    enabled: value('enableFilter') === '1',
    allowList: value('Mode') === '1',
    token,
    rules: records(text, 'stMacFilter').map((r) => ({ domain: r[0], ssid: r[1], mac: r[3].toLowerCase() })),
  };
}

// request(method, path, body) talks to the router with the signed-in session.
function blocker(request) {
  async function read() {
    const filter = parseFilter((await request('GET', PAGE)).text);
    if (!filter) throw new Error('The router did not return its block list.');
    return filter;
  }

  async function send(action, target, fields) {
    const { token } = await read();
    const body = new URLSearchParams({ ...fields, 'x.X_HW_Token': token }).toString();
    const res = await request('POST', `/${action}.cgi?x=${target}&RequestFile=${PAGE.slice(1)}`, body);
    if (res.status !== 200) throw new Error(`The router refused the change (${res.status}).`);
  }

  async function block(mac, name, networks) {
    const own = Object.values(os.networkInterfaces()).flat().map((i) => i.mac.toLowerCase());
    if (own.includes(mac)) throw new Error('That is this PC. Blocking it would cut off the dashboard.');
    let filter = await read();
    if (filter.allowList) throw new Error('The router is in "allow list" mode. Change it to block list on the router first.');
    // One rule per network, so the device cannot get back in through another.
    for (const id of networks) {
      if (filter.rules.some((r) => r.mac === mac && r.ssid === `SSID-${id}`)) continue;
      await send('add', RULE, {
        'x.SourceMACAddress': mac.toUpperCase(),
        'x.SSIDName': `SSID-${id}`,
        'x.DeviceName': name.replace(/[^\w -]/g, '').slice(0, 20),
        'x.Enable': '1',
      });
    }
    if (!filter.enabled) await send('set', 'InternetGatewayDevice.X_HW_Security', { 'x.WlanMacFilterRight': '1' });
    filter = await read();
    const covered = networks.filter((id) => filter.rules.some((r) => r.mac === mac && r.ssid === `SSID-${id}`));
    if (!filter.enabled || covered.length !== networks.length) {
      throw new Error('The router did not save the whole block. Check Wi-Fi MAC Filtering on the router.');
    }
    return filter;
  }

  // Removes only this device's rules. The filter is left on for the others.
  async function unblock(mac) {
    const mine = (await read()).rules.filter((r) => r.mac === mac);
    if (mine.length) await send('del', RULE, Object.fromEntries(mine.map((r) => [r.domain, ''])));
    const filter = await read();
    if (filter.rules.some((r) => r.mac === mac)) throw new Error('The router did not remove the block.');
    return filter;
  }

  return { read, block, unblock };
}

module.exports = { blocker, parseFilter };
