import { test } from "node:test";
import assert from "node:assert/strict";
import { decryptBackup, encryptBackup, isEncryptedBackup, validateBackup } from "../backup";

const bundle = {
  app: "KRL BOTS",
  database: {
    bots: [{ id: "bot-a", slug: "a", name: "A" }],
    rooms: [{ id: "room-a", name: "Room" }],
    providers: [{ id: "demo", name: "Demo", baseUrl: "", models: ["krl-demo"] }],
    mcpServers: [{ id: "mcp-a", name: "M", command: "node", args: ["x.mjs"] }],
    connectors: [
      { id: "conn-a", name: "C", baseUrl: "https://api.example.com", authType: "bearer", token: "t" }
    ],
    messages: [{ id: "m1", conversationId: "dm:bot-a", role: "user", content: "hi", createdAt: 1 }],
    summaries: {},
    audit: []
  },
  botFiles: { "bot-a": { agents: "a", memory: "m" } },
  roomFiles: { "room-a": "notes" }
};

test("encrypted backups round-trip without leaking the payload", () => {
  const envelope = encryptBackup(bundle, "correct horse battery staple");
  assert.equal(isEncryptedBackup(envelope), true);
  assert.equal(JSON.stringify(envelope).includes("bot-a"), false);
  assert.deepEqual(decryptBackup(envelope, "correct horse battery staple"), bundle);
});

test("a wrong passphrase is rejected", () => {
  const envelope = encryptBackup(bundle, "right");
  assert.throws(() => decryptBackup(envelope, "wrong"), /Wrong passphrase/);
});

test("a tampered payload is rejected", () => {
  const envelope = encryptBackup(bundle, "right");
  const tampered = { ...envelope, payload: Buffer.from("tampered").toString("base64") };
  assert.throws(() => decryptBackup(tampered, "right"), /Wrong passphrase/);
});

test("a valid bundle passes validation", () => {
  assert.equal(validateBackup(bundle.database), null);
});

test("invalid folder names are rejected", () => {
  const bad = { ...bundle.database, bots: [{ id: "../../evil", slug: "evil", name: "E" }] };
  assert.match(validateBackup(bad) ?? "", /invalid id or folder name/);
});

test("MCP servers must have a string command", () => {
  const bad = { ...bundle.database, mcpServers: [{ id: "mcp-x", name: "X", command: { evil: true } }] };
  assert.match(validateBackup(bad) ?? "", /missing its command/);
});

test("connectors must use http(s) base URLs", () => {
  const bad = { ...bundle.database, connectors: [{ id: "c-x", name: "X", baseUrl: "javascript:alert(1)" }] };
  assert.match(validateBackup(bad) ?? "", /invalid base URL/);
});
