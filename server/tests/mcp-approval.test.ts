import { test } from "node:test";
import assert from "node:assert/strict";
import type { McpServer } from "../types";
import { useTempData } from "./helpers";

useTempData("krl-mcp-approval-");
const store = await import("../store");
const mcp = await import("../mcp");

function server(overrides: Partial<McpServer> = {}): McpServer {
  return {
    id: "mcp-test",
    name: "Test Server",
    slug: "test",
    command: "node",
    args: ["mcp/demo-server.mjs"],
    enabled: true,
    createdAt: Date.now(),
    ...overrides
  };
}

test("the approval signature is bound to the launch command", () => {
  const base = mcp.mcpSignature(server());
  assert.equal(mcp.mcpSignature(server()), base);
  assert.notEqual(mcp.mcpSignature(server({ args: ["other.mjs"] })), base);
  assert.notEqual(mcp.mcpSignature(server({ command: "npx" })), base);
});

test("servers start unapproved and reflect approve/reject state", () => {
  const item = server();
  assert.equal(mcp.mcpApprovalState(item), "pending");
  const signature = mcp.mcpSignature(item);
  assert.equal(mcp.mcpApprovalState({ ...item, approvedSignature: signature }), "approved");
  assert.equal(mcp.mcpApprovalState({ ...item, rejectedSignature: signature }), "rejected");
  assert.equal(mcp.isMcpApproved({ ...item, approvedSignature: "stale" }), false);
});

test("loading the workspace clears approvals that no longer match the command", () => {
  store.mutate((db) => {
    const target = db.mcpServers[0];
    target.approvedSignature = "not-the-current-signature";
    target.approvedAt = Date.now();
  });
  const reloaded = store.reloadDatabase();
  const target = reloaded.mcpServers[0];
  assert.equal(target.approvedSignature, undefined);
  assert.equal(target.approvedAt, undefined);
});

test("an unapproved server is excluded from the toolset without spawning", async () => {
  const definitions = await mcp.buildMcpTools([server({ approvedSignature: undefined })]);
  assert.equal(definitions.definitions.length, 0);
  assert.equal(definitions.descriptors.size, 0);
});

test("discovery refuses to launch an unapproved server", async () => {
  await assert.rejects(() => mcp.discoverMcpTools(server()), /not been approved/);
});

test("an approved server can be discovered", async () => {
  const item = server();
  const approved = { ...item, approvedSignature: mcp.mcpSignature(item), approvedAt: Date.now() };
  const tools = await mcp.discoverMcpTools(approved, true);
  assert.ok(tools.length >= 1);
  assert.ok(tools.some((tool) => tool.name === "save_note"));
});
