import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Message, ToolCall } from "../types";
import { useTempData, waitFor } from "./helpers";

useTempData("krl-cancel-");
const store = await import("../store");
store.loadDatabase(); // creates the sandbox folders the tools rely on
const tools = await import("../tools");
const turns = await import("../turns");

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

test("stopping a shell tool marks it cancelled", async () => {
  const controller = new AbortController();
  const running = tools.executeTool(
    call("run_shell", { command: `node -e "setTimeout(()=>{}, 30000)"`, timeout_sec: 60 }),
    [],
    [],
    controller.signal
  );
  setTimeout(() => controller.abort(), 400);
  const result = await running;
  assert.equal(result.result.cancelled, true);
  assert.equal(result.result.ok, false);
  assert.match(result.result.error ?? "", /Cancelled by the user/);
  // Repeated cancellation is harmless.
  controller.abort();
  controller.abort();
});

test("stopping a shell tool terminates its child process tree", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "krl-tree-"));
  const marker = path.join(dir, "marker.txt");
  const child = path.join(dir, "child.cjs");
  fs.writeFileSync(child, `setTimeout(() => require("fs").writeFileSync(${JSON.stringify(marker)}, "alive"), 1500);`);
  const parent = path.join(dir, "parent.cjs");
  fs.writeFileSync(
    parent,
    `require("child_process").spawn(process.execPath, [${JSON.stringify(child)}], { stdio: "ignore" });\nsetTimeout(() => {}, 30000);`
  );

  const controller = new AbortController();
  const running = tools.executeTool(
    call("run_shell", { command: `node "${parent}"`, timeout_sec: 60 }),
    [],
    [],
    controller.signal
  );
  setTimeout(() => controller.abort(), 700);
  const result = await running;
  assert.equal(result.result.cancelled, true);

  await new Promise((resolve) => setTimeout(resolve, 2500));
  assert.equal(fs.existsSync(marker), false, "the grandchild process should have been terminated");
});

test("stopping an HTTP fetch cancels it", async () => {
  const previous = process.env.KRL_BOTS_ALLOW_PRIVATE_FETCH;
  process.env.KRL_BOTS_ALLOW_PRIVATE_FETCH = "1";
  const server = http.createServer(() => {
    // Accept the request and never respond.
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const port = (server.address() as AddressInfo).port;
  try {
    const controller = new AbortController();
    const running = tools.executeTool(call("fetch_url", { url: `http://127.0.0.1:${port}/slow` }), [], [], controller.signal);
    setTimeout(() => controller.abort(), 300);
    const result = await running;
    assert.equal(result.result.cancelled, true);
    assert.match(result.result.error ?? "", /Cancelled by the user/);
  } finally {
    server.closeAllConnections?.();
    server.close();
    if (previous === undefined) delete process.env.KRL_BOTS_ALLOW_PRIVATE_FETCH;
    else process.env.KRL_BOTS_ALLOW_PRIVATE_FETCH = previous;
  }
});

test("a timeout is reported as a timeout, not as a cancellation", async () => {
  const result = await tools.executeTool(
    call("run_shell", { command: `node -e "setTimeout(()=>{}, 5000)"`, timeout_sec: 1 }),
    []
  );
  assert.equal(result.result.cancelled, undefined);
  assert.equal(result.result.ok, false);
  assert.match(result.result.error ?? "", /timeout/i);
});

test("aborting after completion does not change a finished result", async () => {
  const controller = new AbortController();
  const result = await tools.executeTool(call("run_shell", { command: `node -e "console.log('done')"` }), [], [], controller.signal);
  assert.equal(result.result.ok, true);
  controller.abort();
  assert.equal(result.result.cancelled, undefined);
});

function waitForMessage(
  conversationId: string,
  predicate: (message: Message) => boolean,
  timeoutMs = 25_000
): Promise<Message> {
  return waitFor(() => {
    const messages = store.conversationMessages(conversationId, 400);
    return [...messages].reverse().find(predicate) ?? null;
  }, timeoutMs) as Promise<Message>;
}

test("stopping a running approved tool cancels it and suppresses continuation", async () => {
  store.mutate((db) => {
    for (const server of db.mcpServers) server.enabled = false;
  });
  turns.sendUserMessage("dm:bot-nova", 'run `node -e "setTimeout(()=>{}, 30000)"`');
  const pending = await waitForMessage(
    "dm:bot-nova",
    (message) => message.toolCalls?.some((toolCall) => toolCall.status === "pending") ?? false
  );
  const target = pending.toolCalls!.find((toolCall) => toolCall.status === "pending")!;
  await turns.decideToolCall(pending.id, target.id, true);
  await waitFor(() => store.findMessage(pending.id)?.toolCalls?.find((item) => item.id === target.id)?.status === "running", 10_000);

  const stopped = turns.stopGeneration("dm:bot-nova");
  assert.equal(stopped, true);

  const finished = await waitFor(
    () => {
      const item = store.findMessage(pending.id)?.toolCalls?.find((toolCall) => toolCall.id === target.id);
      return item && (item.status === "cancelled" || item.status === "done" || item.status === "error") ? item : null;
    },
    15_000
  );
  assert.equal((finished as { status: string }).status, "cancelled");
  const message = store.findMessage(pending.id)!;
  assert.equal(message.continued, true);
  assert.equal(message.toolCalls?.find((item) => item.id === target.id)?.result?.cancelled, true);

  // No continuation reply may appear after the stop.
  const countAfter = store.conversationMessages("dm:bot-nova", 400).filter(
    (item) => item.role === "assistant" && item.createdAt > (message.createdAt ?? 0)
  ).length;
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const countLater = store.conversationMessages("dm:bot-nova", 400).filter(
    (item) => item.role === "assistant" && item.createdAt > (message.createdAt ?? 0)
  ).length;
  assert.equal(countLater, countAfter, "the stopped turn must not continue");
});
