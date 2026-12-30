// Reads values out of Huawei status pages. The pages are JavaScript; they are
// parsed as text and never executed.
'use strict';

const decode = (s) => s.replace(/\\x([0-9a-fA-F]{2})|\\u([0-9a-fA-F]{4})|\\(.)/g,
  (_, x, u, c) => (x || u ? String.fromCharCode(parseInt(x || u, 16)) : ({ n: '\n', r: '\r', t: '\t' }[c] || c)));

// Argument lists of every `new Name("...", "...")`, one per distinct first argument.
function records(text, name) {
  const call = new RegExp(`new\\s+${name}\\s*\\(((?:\\s*(?:"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*')\\s*,?)+)\\)`, 'g');
  const found = new Map();
  for (const [, body] of text.matchAll(call)) {
    const args = [...body.matchAll(/"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'/g)].map((m) => decode(m[1] ?? m[2]));
    if (!found.has(args[0])) found.set(args[0], args);
  }
  return [...found.values()];
}

const variable = (text, name) => (text.match(new RegExp(`\\b${name}\\s*=\\s*'([^']+)'`)) || [])[1];
const num = (v) => (v === undefined || v.trim() === '' || Number.isNaN(Number(v)) ? null : Number(v));
const instance = (domain) => (domain.match(/(\d+)$/) || [])[1];

function optic(text) {
  const o = records(text, 'stOpticInfo').find((r) => /AMP\.Optic$/.test(r[0]) && r.length > 6);
  const s = records(text, 'stStats').find((r) => /GponInterafceConfig/.test(r[0]));
  if (!o && !s) return null;
  return {
    link: o ? o[1].trim() : null,
    tx: o ? num(o[2]) : null,
    rx: o ? num(o[3]) : null,
    temperature: o ? num(o[5]) : null,
    up: s ? num(s[4]) : null,
    down: s ? num(s[5]) : null,
  };
}

function devices(text) {
  return records(text, 'USERDevice').map((r) => ({
    mac: r[2].toLowerCase(),
    ip: r[1],
    port: r[3],
    online: r[6] === 'Online',
    wifi: r[7] === 'WIFI',
    connectedFor: r[8],
    host: r[9] === '--' ? '' : r[9],
    type: r[5],
  }));
}

function info(text) {
  const d = records(text, 'stDeviceInfo')[0];
  const uptime = num(variable(text, 'dev_uptime'));
  if (!d && uptime === null) return null;
  return {
    model: d ? d[4] : null,
    software: d ? d[3] : null,
    uptime,
    cpu: num((variable(text, 'cpuUsed') || '').replace('%', '')),
    memory: num((variable(text, 'memUsed') || '').replace('%', '')),
  };
}

function wifi(text) {
  const traffic = new Map(records(text, 'stPacketInfo').map((r) => [instance(r[0]), r]));
  return records(text, 'stWlan')
    .filter((r) => r.length > 13)
    .map((r) => {
      const id = instance(r[0]);
      const t = traffic.get(id);
      return {
        id,
        enabled: r[1] === '1',
        ssid: r[3],
        band: /ath[4-9]/.test(r[2]) || Number(id) >= 5 ? '5 GHz' : '2.4 GHz',
        channel: r[13],
        down: t ? num(t[1]) : null,
        up: t ? num(t[3]) : null,
      };
    });
}

module.exports = { records, optic, devices, info, wifi };
