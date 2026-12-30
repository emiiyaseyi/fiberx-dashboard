// Optional saved router login for automatic sign-in (Windows only).
// The login is encrypted with Windows data protection for the current user, and
// is only used when the device answering is the same router it was saved for.
'use strict';
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const tls = require('tls');

const FILE = path.join(__dirname, 'data', 'login.json');

const run = (command, args, input) => new Promise((resolve, reject) => {
  const child = execFile(command, args, { windowsHide: true, timeout: 20000 }, (err, out) => (err ? reject(err) : resolve(out.trim())));
  child.stdin.end(input || '');
});
// Secrets travel on standard input, never on the command line.
const powershell = (script, input) =>
  run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'; $in = [Console]::In.ReadToEnd().Trim(); ${script}`], input);

const encrypt = (text) => powershell(
  'ConvertTo-SecureString $in -AsPlainText -Force | ConvertFrom-SecureString', Buffer.from(text).toString('base64'));
const decrypt = async (secret) => Buffer.from(await powershell(
  "[System.Net.NetworkCredential]::new('', (ConvertTo-SecureString $in)).Password", secret), 'base64').toString();

// The router's hardware address and certificate. Null if it cannot be reached.
async function identify(host) {
  const certificate = await new Promise((resolve) => {
    const socket = tls.connect({ host, port: 80, rejectUnauthorized: false, timeout: 4000 }, () => {
      resolve(socket.getPeerCertificate().fingerprint256 || null);
      socket.end();
    });
    socket.on('timeout', () => { socket.destroy(); resolve(null); });
    socket.on('error', () => resolve(null));
  });
  if (!certificate) return null;
  const table = await run('arp', ['-a', host]).catch(() => '');
  const mac = (table.match(/([0-9a-f]{2}-){5}[0-9a-f]{2}/i) || [])[0];
  return mac ? `${mac.toLowerCase()} ${certificate}` : null;
}

const stored = (file = FILE) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
};

async function save(login, router, file = FILE) {
  const secret = await encrypt(JSON.stringify(login));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ router, secret }));
}

const load = async (file = FILE) => JSON.parse(await decrypt(stored(file).secret));
const forget = () => fs.rmSync(FILE, { force: true });

module.exports = { identify, stored, save, load, forget };
