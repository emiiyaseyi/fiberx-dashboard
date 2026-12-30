// One-time, read-only copy of the router's control pages (blocking, parental
// control, speed limits) into ./captures, so support for them can be written.
'use strict';
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, 'captures');
const WANTED = /parent|mac_?filter|wlanfilter|qos|bandwidth|speed|wlanbasic|wlancfg|guest|reset|reboot|ssmp\/(?:restore|devmanage|maintain)/i;
const EXTRA = ['/html/amp/wlaninfo/getassociateddeviceinfo.asp'];

const redact = (text) => text
  .replace(/((?:password|passwd|presharedkey|passphrase|wepkey|\bpsk)\w*["']?\s*[:=]\s*)(["'])(?:(?!\2).)*\2/gi, '$1$2[redacted]$2')
  .replace(/(<input[^>]*type=["']password["'][^>]*value=)(["'])[^"']*\2/gi, '$1$2[redacted]$2')
  .replace(/new\s+stPreSharedKey\([^)]*\)/g, 'new stPreSharedKey([redacted])');

const save = (name, text) => fs.writeFileSync(path.join(DIR, name), redact(text));

async function survey(request) {
  const done = path.join(DIR, 'menu.txt');
  if (fs.existsSync(done)) return;
  fs.mkdirSync(DIR, { recursive: true });
  const menu = await request('POST', '/asp/getMenuArray.asp', '');
  const decoded = menu.text.replace(/\\x([0-9a-fA-F]{2})/g, (_, x) => String.fromCharCode(parseInt(x, 16)));
  const links = [...decoded.matchAll(/[\w./-]+\.asp/g)].map((m) => `/${m[0].replace(/^[./]+/, '')}`);
  for (const page of [...new Set([...links.filter((l) => WANTED.test(l)), ...EXTRA])].slice(0, 20)) {
    const res = await request('GET', page);
    if (res.status === 200) save(`control_${page.slice(1).replace(/\//g, '_')}.txt`, res.text);
  }
  save('menu.txt', decoded);
}

module.exports = { survey };
