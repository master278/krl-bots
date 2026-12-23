import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./paths";
import { signLicensePayload, type LicensePayload } from "./license";

/**
 * Stripe checkout flow.
 *
 * A Stripe Payment Link redirects to
 *   /checkout/success?session_id={CHECKOUT_SESSION_ID}
 * This module verifies that session directly with the Stripe API, then signs
 * a license key with the vendor private key and shows it to the buyer.
 * Keys are idempotent per checkout session.
 */

export interface CheckoutResult {
  ok: boolean;
  reason?: string;
  key?: string;
  tier?: string;
  email?: string;
}

interface IssuedRecord {
  key: string;
  tier: string;
  email: string;
  issuedAt: number;
}

type IssuedMap = Record<string, IssuedRecord>;

interface StripeSession {
  id: string;
  payment_status?: string;
  customer_details?: { email?: string };
  metadata?: Record<string, string>;
}

const PAID_TIERS = new Set(["pro", "team", "enterprise"]);

function issuedFile(): string {
  return path.join(DATA_DIR, "licenses", "issued.json");
}

function readIssued(): IssuedMap {
  try {
    return JSON.parse(fs.readFileSync(issuedFile(), "utf8")) as IssuedMap;
  } catch {
    return {};
  }
}

function writeIssued(map: IssuedMap): void {
  fs.mkdirSync(path.dirname(issuedFile()), { recursive: true });
  fs.writeFileSync(issuedFile(), JSON.stringify(map, null, 2), "utf8");
}

export function stripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

export function paymentLink(): string {
  return process.env.STRIPE_PAYMENT_LINK || "";
}

function privateKeyPem(): string | null {
  const fromEnv = process.env.KRL_LICENSE_PRIVATE_KEY;
  if (fromEnv) return fromEnv.replace(/\\n/g, "\n");
  try {
    return fs.readFileSync(path.resolve("license-keys", "private.pem"), "utf8");
  } catch {
    return null;
  }
}

/**
 * Look up a paid Stripe checkout session and return (or create) its license
 * key. `deps` lets tests inject the Stripe fetch and the signing key.
 */
export async function issueKeyForSession(
  sessionId: string,
  deps: { fetchFn?: typeof fetch; privateKey?: string; now?: number } = {}
): Promise<CheckoutResult> {
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
    return { ok: false, reason: "That checkout session id is not valid." };
  }

  const existing = readIssued()[sessionId];
  if (existing) {
    return { ok: true, key: existing.key, tier: existing.tier, email: existing.email };
  }

  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) {
    return { ok: false, reason: "Stripe is not configured on this deployment." };
  }

  const fetchFn = deps.fetchFn ?? fetch;
  let session: StripeSession;
  try {
    const response = await fetchFn(
      `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`,
      { headers: { Authorization: `Bearer ${secret}` } }
    );
    if (!response.ok) {
      return { ok: false, reason: "Stripe could not find that checkout session." };
    }
    session = (await response.json()) as StripeSession;
  } catch {
    return { ok: false, reason: "Stripe could not be reached. Try again in a minute." };
  }

  if (session.payment_status !== "paid") {
    return { ok: false, reason: "That checkout has not been paid yet." };
  }

  const pem = deps.privateKey ?? privateKeyPem();
  if (!pem) {
    return { ok: false, reason: "The license signing key is not configured on this deployment." };
  }

  const requestedTier = session.metadata?.tier ?? "pro";
  const tier = (PAID_TIERS.has(requestedTier) ? requestedTier : "pro") as LicensePayload["tier"];
  const seats = Math.max(1, Number(session.metadata?.seats) || 1);
  const days = Math.max(1, Number(session.metadata?.days) || 365);
  const now = deps.now ?? Date.now();

  const payload: LicensePayload = {
    v: 1,
    tier,
    email: session.customer_details?.email ?? "",
    seats,
    issuedAt: now,
    expiresAt: now + days * 24 * 60 * 60 * 1000
  };
  const key = signLicensePayload(payload, pem);

  const map = readIssued();
  map[sessionId] = { key, tier, email: payload.email, issuedAt: now };
  writeIssued(map);

  return { ok: true, key, tier, email: payload.email };
}

const escapeHtml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Minimal branded page; inline scripts are blocked by the app's CSP. */
export function checkoutPage(result: CheckoutResult): string {
  const body = result.ok
    ? `
      <h1>Payment received</h1>
      <p>Thanks for supporting KRL BOTS${result.email ? `, ${escapeHtml(result.email)}` : ""}.
      Your <strong>${escapeHtml(result.tier ?? "pro")}</strong> license key is below.
      Copy it and paste it into the app under <strong>Observability &rarr; License</strong>.</p>
      <textarea readonly rows="4" style="width:100%;box-sizing:border-box;font:12px ui-monospace,Consolas,monospace;background:#11141c;color:#e9edf3;border:1px solid #2a3140;border-radius:10px;padding:12px;">${escapeHtml(result.key ?? "")}</textarea>
      <p class="muted">Keep this page or the key safe: it is tied to this purchase and can be reactivated on any machine.</p>`
    : `
      <h1>We could not issue a key</h1>
      <p>${escapeHtml(result.reason ?? "Something went wrong.")}</p>
      <p class="muted">If you were charged, reply to your Stripe receipt and we will send your key.</p>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>KRL BOTS &middot; License</title>
<style>
  body { margin:0; min-height:100vh; display:grid; place-items:center; background:#07080b; color:#e9edf3; font:14px/1.6 "Segoe UI",system-ui,sans-serif; }
  main { width:min(560px,92vw); padding:36px; border:1px solid #1d222d; border-radius:16px; background:#0d0f15; }
  h1 { font-size:22px; margin:0 0 12px; }
  p { color:#c3cad6; }
  strong { color:#c8f85a; }
  .muted { color:#69717f; font-size:12px; }
</style>
</head>
<body><main>${body}</main></body>
</html>`;
}
