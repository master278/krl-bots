import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// A corrupt database must not crash the app or silently wipe the workspace.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "krl-recovery-"));
process.env.KRL_BOTS_DATA_DIR = dir;
fs.writeFileSync(path.join(dir, "krl-bots.db"), "this is definitely not a sqlite database");

const store = await import("../store");

test("a corrupt database is quarantined and the workspace still boots", () => {
  const db = store.loadDatabase();
  assert.equal(db.bots.length, 3);
  const files = fs.readdirSync(dir);
  assert.ok(
    files.some((file) => file.startsWith("krl-bots.db.corrupt-")),
    `expected a quarantined database, found: ${files.join(", ")}`
  );
});
