// Issues a signed KRL BOTS license key.
// Run: node scripts/issue-license.mjs --tier pro --email you@example.com [--days 365] [--seats 1]
// Requires license-keys/private.pem (created by scripts/license-keygen.mjs).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const tier = arg("tier", "pro");
const email = arg("email", "");
const seats = Number(arg("seats", "1")) || 1;
const days = Number(arg("days", "365"));

if (!["pro", "team", "enterprise"].includes(tier)) {
  console.error(`Unknown tier "${tier}". Use pro, team or enterprise.`);
  process.exit(1);
}

const privatePath = path.resolve("license-keys", "private.pem");
if (!fs.existsSync(privatePath)) {
  console.error(`Missing ${privatePath}. Run: node scripts/license-keygen.mjs`);
  process.exit(1);
}

const payload = {
  v: 1,
  tier,
  email,
  seats,
  issuedAt: Date.now(),
  expiresAt: days > 0 ? Date.now() + days * 24 * 60 * 60 * 1000 : null
};

const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
const signature = crypto.sign(null, Buffer.from(body), fs.readFileSync(privatePath)).toString("base64url");
console.log(`KRL1.${body}.${signature}`);
