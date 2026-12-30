// Protection for viewing over Tailscale: a password set on this PC, then a cookie.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, 'data', 'remote.json');
const sessions = new Map(); // token -> expiry time
let failures = [];

const stored = () => {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return null; }
};
const hash = (password, salt) => crypto.scryptSync(password, salt, 32).toString('hex');

// Only a salted hash is written to disk.
function setPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify({ salt, hash: hash(password, salt) }));
  sessions.clear();
}

// Returns a session token, or null. Five wrong tries lock it for 15 minutes.
function unlock(password) {
  const saved = stored();
  failures = failures.filter((t) => Date.now() - t < 900000);
  if (!saved || failures.length >= 5) return null;
  if (!crypto.timingSafeEqual(Buffer.from(hash(password, saved.salt)), Buffer.from(saved.hash))) {
    failures.push(Date.now());
    return null;
  }
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, Date.now() + 30 * 86400000);
  return token;
}

const allowed = (cookie = '') => sessions.get((cookie.match(/(?:^|; )fx=([a-f0-9]{64})/) || [])[1]) > Date.now();

module.exports = { setPassword, unlock, allowed, isSet: () => Boolean(stored()) };
