// One-time, read-only copy of the router's control pages (blocking, parental
// control, speed limits) into ./captures, so support for them can be written.
'use strict';
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, 'captures');
// Sub-pages the menu does not list: parental rules, site filters, DNS, Wi-Fi timer.
const EXTRA = [
  '/html/bbsp/parentalctrl/parentalctrlmac.asp',
  '/html/bbsp/parentalctrl/parentalctrltemplate.asp',
  '/html/bbsp/parentalctrl/parentalctrlcategory.asp',
  '/html/bbsp/dhcpservercfg/dhcp2.asp',
  '/html/bbsp/dhcp/dhcp.asp',
  '/html/amp/wifische/WlanSchedule.asp',
  '/html/bbsp/parentalctrl/parentalctrltemplatename.asp',
  '/html/bbsp/parentalctrl/parentalctrltime.asp',
  '/html/bbsp/parentalctrl/parentalctrlurl.asp',
  '/html/bbsp/parentalctrl/urlList.asp',
  '/html/bbsp/common/parentalctrlinfo.asp',
];
const fileFor = (page) => `control_${page.slice(1).replace(/\//g, '_')}.txt`;

const redact = (text) => text
  .replace(/((?:password|passwd|presharedkey|passphrase|wepkey|\bpsk)\w*["']?\s*[:=]\s*)(["'])(?:(?!\2).)*\2/gi, '$1$2[redacted]$2')
  .replace(/(<input[^>]*type=["']password["'][^>]*value=)(["'])[^"']*\2/gi, '$1$2[redacted]$2')
  .replace(/new\s+stPreSharedKey\([^)]*\)/g, 'new stPreSharedKey([redacted])');

const save = (name, text) => fs.writeFileSync(path.join(DIR, name), redact(text));

async function survey(request) {
  fs.mkdirSync(DIR, { recursive: true });
  for (const page of EXTRA) {
    if (fs.existsSync(path.join(DIR, fileFor(page)))) continue;
    const res = await request('GET', page);
    if (res.status === 200) save(fileFor(page), res.text);
  }
}

module.exports = { survey };
