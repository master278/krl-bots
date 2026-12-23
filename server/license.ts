import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./paths";
import { getDb } from "./store";
import { LICENSE_PUBLIC_KEY } from "./licensePublicKey";

/**
 * Offline license keys.
 *
 * A key is `KRL1.<base64url payload>.<base64url Ed25519 signature>`.
 * The vendor signs the payload with the private key kept outside the
 * repository (license-keys/private.pem, see scripts/license-keygen.mjs);
 * every install verifies it with the embedded public key, so activation
 * needs no network call and no license server.
 */

export type LicenseTier = "free" | "pro" | "team" | "enterprise";

export interface LicensePayload {
  v: 1;
  tier: Exclude<LicenseTier, "free">;
  email: string;
  seats: number;
  issuedAt: number;
  expiresAt: number | null;
}

export interface LicenseStatus {
  tier: LicenseTier;
  valid: boolean;
  reason?: string;
  email?: string;
  seats?: number;
  issuedAt?: number;
  expiresAt?: number | null;
  keyStored: boolean;
}

export interface Entitlements {
  tier: LicenseTier;
  seats: number;
  maxBots: number | null;
  maxWorkspaces: number | null;
  customTools: boolean;
  connectors: boolean;
  observability: boolean;
  auditRetentionDays: number | null;
}

export interface UsageSummary {
  bots: number;
  rooms: number;
  tools: number;
  workspaces: number;
}

const TIER_ENTITLEMENTS: Record<LicenseTier, Omit<Entitlements, "tier">> = {
  free: {
    seats: 1,
    maxBots: 3,
    maxWorkspaces: 1,
    customTools: false,
    connectors: false,
    observability: false,
    auditRetentionDays: 7
  },
  pro: {
    seats: 1,
    maxBots: 50,
    maxWorkspaces: 10,
    customTools: true,
    connectors: true,
    observability: true,
    auditRetentionDays: 90
  },
  team: {
    seats: 10,
    maxBots: 200,
    maxWorkspaces: 50,
    customTools: true,
    connectors: true,
    observability: true,
    auditRetentionDays: 365
  },
  enterprise: {
    seats: 100,
    maxBots: null,
    maxWorkspaces: null,
    customTools: true,
    connectors: true,
    observability: true,
    auditRetentionDays: null
  }
};

function licenseFile(): string {
  return path.join(DATA_DIR, "license.json");
}

export function readStoredLicenseKey(): string | null {
  try {
    const stored = JSON.parse(fs.readFileSync(licenseFile(), "utf8")) as { key?: unknown };
    return typeof stored.key === "string" && stored.key.trim() ? stored.key.trim() : null;
  } catch {
    return null;
  }
}

export function saveLicenseKey(key: string): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(licenseFile(), JSON.stringify({ key: key.trim() }, null, 2), "utf8");
}

export function clearLicenseKey(): void {
  try {
    fs.unlinkSync(licenseFile());
  } catch {
    // already absent
  }
}

/** Verify a key offline. The public key can be injected in tests. */
export function verifyLicenseKey(
  key: string,
  publicKeyPem: string = LICENSE_PUBLIC_KEY,
  now: number = Date.now()
): LicenseStatus {
  const trimmed = key.trim();
  const parts = trimmed.split(".");
  if (parts.length !== 3 || parts[0] !== "KRL1") {
    return { tier: "free", valid: false, reason: "That does not look like a KRL BOTS license key.", keyStored: false };
  }
  const [, body, signature] = parts;
  const verified = (() => {
    try {
      return crypto.verify(
        null,
        Buffer.from(body),
        crypto.createPublicKey(publicKeyPem),
        Buffer.from(signature, "base64url")
      );
    } catch {
      return false;
    }
  })();
  if (!verified) {
    return { tier: "free", valid: false, reason: "The license signature is not valid for this app.", keyStored: false };
  }

  let payload: LicensePayload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as LicensePayload;
  } catch {
    return { tier: "free", valid: false, reason: "The license payload is unreadable.", keyStored: false };
  }
  if (payload.v !== 1 || !["pro", "team", "enterprise"].includes(payload.tier)) {
    return { tier: "free", valid: false, reason: "The license version or tier is not supported.", keyStored: false };
  }
  if (payload.expiresAt !== null && payload.expiresAt <= now) {
    return {
      tier: payload.tier,
      valid: false,
      reason: "This license has expired. The app keeps working on the Free tier.",
      email: payload.email,
      seats: payload.seats,
      issuedAt: payload.issuedAt,
      expiresAt: payload.expiresAt,
      keyStored: false
    };
  }
  return {
    tier: payload.tier,
    valid: true,
    email: payload.email,
    seats: payload.seats,
    issuedAt: payload.issuedAt,
    expiresAt: payload.expiresAt,
    keyStored: false
  };
}

/** The active license: the stored key if it verifies, otherwise Free. */
export function currentLicense(now: number = Date.now()): LicenseStatus {
  const stored = readStoredLicenseKey();
  if (!stored) {
    return { tier: "free", valid: true, keyStored: false };
  }
  const status = verifyLicenseKey(stored, undefined, now);
  return { ...status, keyStored: true };
}

export function entitlementsFor(tier: LicenseTier): Entitlements {
  return { tier, ...TIER_ENTITLEMENTS[tier] };
}

/** Sign a license payload with the vendor private key (scripts and checkout). */
export function signLicensePayload(payload: LicensePayload, privateKeyPem: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.sign(null, Buffer.from(body), privateKeyPem).toString("base64url");
  return `KRL1.${body}.${signature}`;
}

export function currentEntitlements(now: number = Date.now()): Entitlements {
  const license = currentLicense(now);
  return entitlementsFor(license.valid ? license.tier : "free");
}

/** Live usage counts that a license tier is checked against. */
export function usageSummary(workspaceCount: number): UsageSummary {
  const db = getDb();
  return {
    bots: db.bots.length,
    rooms: db.rooms.length,
    tools: db.tools.length,
    workspaces: workspaceCount
  };
}
