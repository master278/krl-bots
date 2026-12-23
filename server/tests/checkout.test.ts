import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { useTempData } from "./helpers";

// checkout.ts persists issued keys under DATA_DIR, so isolate it first.
useTempData("krl-checkout-");
const { issueKeyForSession, issueKeyForPolarCheckout, checkoutPage } = await import("../checkout");
const { verifyLicenseKey } = await import("../license");

const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

process.env.STRIPE_SECRET_KEY = "sk_test_123";

function stripeFetch(session: Record<string, unknown>, counter = { calls: 0 }): typeof fetch {
  return (async () => {
    counter.calls += 1;
    return new Response(JSON.stringify(session), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

const paidSession = {
  id: "cs_test_paid_1",
  payment_status: "paid",
  customer_details: { email: "buyer@example.com" },
  metadata: { tier: "pro", seats: "1", days: "365" }
};

test("a paid session issues a key that verifies", async () => {
  const result = await issueKeyForSession("cs_test_paid_1", {
    fetchFn: stripeFetch(paidSession),
    privateKey: privatePem
  });
  assert.equal(result.ok, true);
  assert.equal(result.tier, "pro");
  assert.equal(result.email, "buyer@example.com");
  const status = verifyLicenseKey(result.key ?? "", publicPem);
  assert.equal(status.valid, true);
  assert.equal(status.tier, "pro");
});

test("the same session is idempotent and does not call Stripe twice", async () => {
  const counter = { calls: 0 };
  const again = await issueKeyForSession("cs_test_paid_1", {
    fetchFn: stripeFetch(paidSession, counter),
    privateKey: privatePem
  });
  assert.equal(again.ok, true);
  assert.equal(counter.calls, 0);
});

test("an unpaid session is refused", async () => {
  const result = await issueKeyForSession("cs_test_unpaid_1", {
    fetchFn: stripeFetch({ ...paidSession, id: "cs_test_unpaid_1", payment_status: "unpaid" }),
    privateKey: privatePem
  });
  assert.equal(result.ok, false);
  assert.match(result.reason ?? "", /not been paid/i);
});

test("a malformed session id is refused before any network call", async () => {
  const result = await issueKeyForSession("../../etc/passwd", {
    fetchFn: stripeFetch(paidSession),
    privateKey: privatePem
  });
  assert.equal(result.ok, false);
  assert.match(result.reason ?? "", /not valid/i);
});

test("a Stripe error response is reported, not thrown", async () => {
  const failing = (async () => new Response("{}", { status: 404 })) as typeof fetch;
  const result = await issueKeyForSession("cs_test_missing_1", { fetchFn: failing, privateKey: privatePem });
  assert.equal(result.ok, false);
  assert.match(result.reason ?? "", /could not find/i);
});

test("the success page shows the key and escapes it", () => {
  const page = checkoutPage({ ok: true, key: "KRL1.<x>&", tier: "pro", email: "a@b.c" });
  assert.match(page, /Payment received/);
  assert.match(page, /KRL1\.&lt;x&gt;&amp;/);
  assert.doesNotMatch(page, /<x>/);
  const failure = checkoutPage({ ok: false, reason: "That checkout has not been paid yet." });
  assert.match(failure, /could not issue a key/i);
});

/* ---------------------------------------------------------------- */
/* Polar                                                             */
/* ---------------------------------------------------------------- */

process.env.POLAR_ACCESS_TOKEN = "polar_oat_test";
const POLAR_ID = "11111111-1111-1111-1111-111111111111";

function polarFetch(checkout: Record<string, unknown>, counter = { calls: 0 }): typeof fetch {
  return (async () => {
    counter.calls += 1;
    return new Response(JSON.stringify(checkout), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

test("a succeeded Polar checkout issues a key that verifies", async () => {
  const result = await issueKeyForPolarCheckout(POLAR_ID, {
    fetchFn: polarFetch({
      id: POLAR_ID,
      status: "succeeded",
      customer_email: "polar-buyer@example.com",
      metadata: { tier: "team", seats: "3", days: "365" }
    }),
    privateKey: privatePem
  });
  assert.equal(result.ok, true);
  assert.equal(result.tier, "team");
  assert.equal(result.email, "polar-buyer@example.com");
  const status = verifyLicenseKey(result.key ?? "", publicPem);
  assert.equal(status.valid, true);
  assert.equal(status.tier, "team");
  assert.equal(status.seats, 3);
});

test("a Polar checkout is idempotent", async () => {
  const counter = { calls: 0 };
  const again = await issueKeyForPolarCheckout(POLAR_ID, {
    fetchFn: polarFetch({}, counter),
    privateKey: privatePem
  });
  assert.equal(again.ok, true);
  assert.equal(counter.calls, 0);
});

test("an open Polar checkout is refused", async () => {
  const result = await issueKeyForPolarCheckout("22222222-2222-2222-2222-222222222222", {
    fetchFn: polarFetch({ id: "22222222-2222-2222-2222-222222222222", status: "open" }),
    privateKey: privatePem
  });
  assert.equal(result.ok, false);
  assert.match(result.reason ?? "", /not completed/i);
});

test("a malformed Polar checkout id is refused", async () => {
  const result = await issueKeyForPolarCheckout("not-an-id", {
    fetchFn: polarFetch({ status: "succeeded" }),
    privateKey: privatePem
  });
  assert.equal(result.ok, false);
  assert.match(result.reason ?? "", /not valid/i);
});
