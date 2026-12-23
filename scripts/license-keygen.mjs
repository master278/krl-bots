// Generates the Ed25519 vendor keypair used to sign license keys.
// The private key must never be committed: keep license-keys/ out of git.
// Run: node scripts/license-keygen.mjs
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const dir = path.resolve("license-keys");
fs.mkdirSync(dir, { recursive: true });

const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const privatePath = path.join(dir, "private.pem");
const publicPath = path.join(dir, "public.pem");

if (fs.existsSync(privatePath)) {
  console.error(`Refusing to overwrite ${privatePath}. Delete it first to rotate the keypair.`);
  process.exit(1);
}

fs.writeFileSync(privatePath, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
fs.writeFileSync(publicPath, publicKey.export({ type: "spki", format: "pem" }));
console.log(`Private key: ${privatePath}`);
console.log(`Public key:  ${publicPath}`);
console.log("Embed the public key in server/license.ts (LICENSE_PUBLIC_KEY).");
