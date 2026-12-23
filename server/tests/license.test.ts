import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { entitlementsFor, verifyLicenseKey, type LicensePayload } from "../license";

const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();

function issue(payload: Partial<LicensePayload> = {}, expiresAt: number | null = null): string {
  const full: LicensePayload = {
    v: 1,
    tier: "pro",
    email: "buyer@example.com",
    seats: 1,
    issuedAt: Date.now(),
    expiresAt,
    ...payload
  };
  const body = Buffer.from(JSON.stringify(full)).toString("base64url");
  const signature = crypto.sign(null, Buffer.from(body), privateKey).toString("base64url");
  return `KRL1.${body}.${signature}`;
}

test("a signed key verifies and reports its tier", () => {
  const status = verifyLicenseKey(issue(), publicPem);
  assert.equal(status.valid, true);
  assert.equal(status.tier, "pro");
  assert.equal(status.email, "buyer@example.com");
});

test("each paid tier verifies", () => {
  for (const tier of ["pro", "team", "enterprise"] as const) {
    const status = verifyLicenseKey(issue({ tier }), publicPem);
    assert.equal(status.valid, true);
    assert.equal(status.tier, tier);
  }
});

test("a tampered payload is rejected", () => {
  const key = issue();
  const [prefix, body, signature] = key.split(".");
  const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  payload.tier = "enterprise";
  const tampered = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const status = verifyLicenseKey(`${prefix}.${tampered}.${signature}`, publicPem);
  assert.equal(status.valid, false);
  assert.match(status.reason ?? "", /signature/i);
});

test("a key signed by another keypair is rejected", () => {
  const other = crypto.generateKeyPairSync("ed25519");
  const payload = { v: 1, tier: "pro", email: "", seats: 1, issuedAt: Date.now(), expiresAt: null };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.sign(null, Buffer.from(body), other.privateKey).toString("base64url");
  const status = verifyLicenseKey(`KRL1.${body}.${signature}`, publicPem);
  assert.equal(status.valid, false);
});

test("an expired key is invalid but keeps its tier for display", () => {
  const status = verifyLicenseKey(issue({}, Date.now() - 1000), publicPem);
  assert.equal(status.valid, false);
  assert.equal(status.tier, "pro");
  assert.match(status.reason ?? "", /expired/i);
});

test("garbage input is rejected", () => {
  for (const key of ["", "hello", "KRL1.abc", "KRL1..", "KRL2.a.b"]) {
    const status = verifyLicenseKey(key, publicPem);
    assert.equal(status.valid, false);
  }
});

test("tier entitlements gate paid features", () => {
  const free = entitlementsFor("free");
  assert.equal(free.customTools, false);
  assert.equal(free.maxBots, 3);
  assert.equal(free.maxWorkspaces, 1);

  const pro = entitlementsFor("pro");
  assert.equal(pro.customTools, true);
  assert.ok((pro.maxBots ?? 0) > (free.maxBots ?? 0));

  const enterprise = entitlementsFor("enterprise");
  assert.equal(enterprise.maxBots, null);
  assert.equal(enterprise.maxWorkspaces, null);
});
