import { test } from "node:test";
import assert from "node:assert/strict";
import { isAllowedOrigin, isLocalBind, securityHeaders } from "../http-guards";

test("origins must match the request host", () => {
  assert.equal(isAllowedOrigin(undefined, "127.0.0.1:3000"), true);
  assert.equal(isAllowedOrigin("http://127.0.0.1:3000", "127.0.0.1:3000"), true);
  assert.equal(isAllowedOrigin("http://evil.example", "127.0.0.1:3000"), false);
  assert.equal(isAllowedOrigin("null", "127.0.0.1:3000"), false);
  assert.equal(isAllowedOrigin("not a url", "127.0.0.1:3000"), false);
});

test("local binds are recognised", () => {
  assert.equal(isLocalBind("127.0.0.1"), true);
  assert.equal(isLocalBind("localhost"), true);
  assert.equal(isLocalBind("::1"), true);
  assert.equal(isLocalBind("0.0.0.0"), false);
  assert.equal(isLocalBind("192.168.1.9"), false);
});

test("production headers include CSP and frame protection", () => {
  const prod = securityHeaders(true);
  assert.match(prod["Content-Security-Policy"], /frame-ancestors 'none'/);
  assert.equal(prod["X-Frame-Options"], "DENY");
  const dev = securityHeaders(false);
  assert.equal(dev["Content-Security-Policy"], undefined);
  assert.equal(dev["X-Frame-Options"], "DENY");
});
