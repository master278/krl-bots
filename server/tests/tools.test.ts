import { test } from "node:test";
import assert from "node:assert/strict";
import type { Connector, ToolCall } from "../types";
import { useTempData } from "./helpers";

useTempData("krl-tools-");
const tools = await import("../tools");
// Boot the store once so the sandbox folders the tools rely on exist.
const store = await import("../store");
store.loadDatabase();

function call(name: string, args: Record<string, unknown>): ToolCall {
  return {
    id: `t-${Math.random().toString(36).slice(2)}`,
    name,
    label: name,
    args,
    status: "pending",
    risk: "",
    requestedAt: Date.now()
  };
}

const connector: Connector = {
  id: "c1",
  name: "Acme",
  kind: "custom",
  baseUrl: "https://api.example.com",
  authType: "none",
  token: "",
  enabled: true,
  createdAt: 0,
  updatedAt: 0
};

test("writes, lists and reads files inside the sandbox", async () => {
  const write = await tools.executeTool(call("write_file", { path: "notes/hello.txt", content: "hello sandbox" }), []);
  assert.equal(write.result.ok, true);
  const read = await tools.executeTool(call("read_file", { path: "notes/hello.txt" }), []);
  assert.match(read.result.output, /hello sandbox/);
  const list = await tools.executeTool(call("list_files", { path: "." }), []);
  assert.match(list.result.output, /notes\/hello\.txt/);
});

test("blocks paths outside the sandbox", async () => {
  const write = await tools.executeTool(call("write_file", { path: "../../escape.txt", content: "x" }), []);
  assert.equal(write.result.ok, false);
  assert.match(write.result.error ?? "", /outside the sandbox/);
});

test("fetch_url blocks loopback addresses by default", async () => {
  const result = await tools.executeTool(call("fetch_url", { url: "http://127.0.0.1:3000/api/health" }), []);
  assert.equal(result.result.ok, false);
  assert.match(result.result.error ?? "", /blocked/i);
});

test("caps stored tool output", async () => {
  await tools.executeTool(call("write_file", { path: "big.txt", content: "x".repeat(50_000) }), []);
  const read = await tools.executeTool(call("read_file", { path: "big.txt" }), []);
  assert.ok(read.result.output.length <= 30_100, `stored ${read.result.output.length} chars`);
  assert.match(read.result.output, /truncated/);
});

test("connector_request refuses absolute URLs outside the connector", async () => {
  const result = await tools.executeTool(
    call("connector_request", { connector: "Acme", method: "GET", path: "https://evil.example/x" }),
    [],
    [connector]
  );
  assert.equal(result.result.ok, false);
  assert.match(result.result.error ?? "", /relative/);
});

test("connector_request requires an enabled connector", async () => {
  const result = await tools.executeTool(
    call("connector_request", { connector: "Nope", method: "GET", path: "/" }),
    [],
    [connector]
  );
  assert.equal(result.result.ok, false);
  assert.match(result.result.error ?? "", /No enabled connector/);
});
