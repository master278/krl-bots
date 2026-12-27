import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./paths";
import { signLicensePayload, type LicensePayload } from "./license";

/**
 * Checkout flow (Polar.sh or Stripe).
 *
 * Polar (default for this project):
 *   Checkout Link success URL:
 *   /checkout/success?checkout_id={CHECKOUT_ID}
 *   The page verifies the checkout with GET {POLAR_API_BASE}/v1/checkouts/{id}
 *   (status must be "succeeded"), then signs a license key.
 *
 * Stripe (alternative):
 *   Payment Link confirmation URL:
 *   /checkout/success?session_id={CHECKOUT_SESSION_ID}
 *
 * Keys are idempotent per checkout. The signing key never reaches the buyer.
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

interface PolarCheckout {
  id: string;
  status?: string;
  customer_email?: string | null;
  metadata?: Record<string, string | number | boolean>;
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

export function polarConfigured(): boolean {
  return Boolean(process.env.POLAR_ACCESS_TOKEN);
}

/** The link customers pay through (Polar first, Stripe as a fallback). */
export function paymentLink(): string {
  return process.env.POLAR_CHECKOUT_LINK || process.env.STRIPE_PAYMENT_LINK || "";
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

function paidTier(value: unknown): LicensePayload["tier"] {
  return (typeof value === "string" && PAID_TIERS.has(value) ? value : "pro") as LicensePayload["tier"];
}

function issueAndStore(
  idempotencyKey: string,
  tier: LicensePayload["tier"],
  email: string,
  seats: number,
  days: number,
  pem: string,
  now: number
): CheckoutResult {
  const payload: LicensePayload = {
    v: 1,
    tier,
    email,
    seats,
    issuedAt: now,
    expiresAt: now + days * 24 * 60 * 60 * 1000
  };
  const key = signLicensePayload(payload, pem);
  const map = readIssued();
  map[idempotencyKey] = { key, tier, email, issuedAt: now };
  writeIssued(map);
  return { ok: true, key, tier, email };
}

function existingKey(idempotencyKey: string): CheckoutResult | null {
  const existing = readIssued()[idempotencyKey];
  if (!existing) return null;
  return { ok: true, key: existing.key, tier: existing.tier, email: existing.email };
}

/**
 * Polar: verify a checkout session and issue its key.
 * `deps` lets tests inject fetch and the signing key.
 */
export async function updatePolarCheckoutLinkSuccessUrl(
  linkId: string,
  successUrl: string,
  deps: { fetchFn?: typeof fetch } = {}
): Promise<{ ok: boolean; reason?: string }> {
  const token = process.env.POLAR_ACCESS_TOKEN;
  if (!token) {
    return { ok: false, reason: "Polar is not configured on this deployment." };
  }
  const base = (process.env.POLAR_API_BASE || "https://api.polar.sh").replace(/\/+$/, "");
  const fetchFn = deps.fetchFn ?? fetch;
  try {
    const response = await fetchFn(`${base}/v1/checkout-links/${encodeURIComponent(linkId)}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ success_url: successUrl })
    });
    if (!response.ok) {
      const text = await response.text();
      return { ok: false, reason: `Polar returned ${response.status}: ${text.slice(0, 200)}` };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: "Polar could not be reached. Try again in a minute." };
  }
}
export async function issueKeyForPolarCheckout(
  checkoutId: string,
  deps: { fetchFn?: typeof fetch; privateKey?: string; now?: number } = {}
): Promise<CheckoutResult> {
  if (!/^[0-9a-fA-F-]{36}$/.test(checkoutId)) {
    return { ok: false, reason: "That checkout id is not valid." };
  }
  const cacheKey = `polar:${checkoutId}`;
  const cached = existingKey(cacheKey);
  if (cached) return cached;

  const token = process.env.POLAR_ACCESS_TOKEN;
  if (!token) {
    return { ok: false, reason: "Polar is not configured on this deployment." };
  }

  const fetchFn = deps.fetchFn ?? fetch;
  const base = (process.env.POLAR_API_BASE || "https://api.polar.sh").replace(/\/+$/, "");
  let checkout: PolarCheckout;
  try {
    const response = await fetchFn(`${base}/v1/checkouts/${encodeURIComponent(checkoutId)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }
    });
    if (!response.ok) {
      return { ok: false, reason: "Polar could not find that checkout." };
    }
    checkout = (await response.json()) as PolarCheckout;
  } catch {
    return { ok: false, reason: "Polar could not be reached. Try again in a minute." };
  }

  if (checkout.status !== "succeeded") {
    return { ok: false, reason: "That checkout has not completed yet. Pay first, then reload this page." };
  }

  const pem = deps.privateKey ?? privateKeyPem();
  if (!pem) {
    return { ok: false, reason: "The license signing key is not configured on this deployment." };
  }

  const meta = checkout.metadata ?? {};
  const seats = Math.max(1, Number(meta.seats) || 1);
  const days = Math.max(1, Number(meta.days) || 365);
  return issueAndStore(
    cacheKey,
    paidTier(meta.tier),
    checkout.customer_email ?? "",
    seats,
    days,
    pem,
    deps.now ?? Date.now()
  );
}

/** Stripe: verify a checkout session and issue its key. */
export async function issueKeyForSession(
  sessionId: string,
  deps: { fetchFn?: typeof fetch; privateKey?: string; now?: number } = {}
): Promise<CheckoutResult> {
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
    return { ok: false, reason: "That checkout session id is not valid." };
  }

  const cacheKey = `stripe:${sessionId}`;
  const cached = existingKey(cacheKey);
  if (cached) return cached;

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

  const meta = session.metadata ?? {};
  const seats = Math.max(1, Number(meta.seats) || 1);
  const days = Math.max(1, Number(meta.days) || 365);
  return issueAndStore(
    cacheKey,
    paidTier(meta.tier),
    session.customer_details?.email ?? "",
    seats,
    days,
    pem,
    deps.now ?? Date.now()
  );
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
      <p class="muted">If you were charged, reply to your purchase receipt and we will send your key.</p>`;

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
