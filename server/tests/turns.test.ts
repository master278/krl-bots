import { test } from "node:test";
import assert from "node:assert/strict";
import type { Message } from "../types";
import { useTempData, waitFor } from "./helpers";

useTempData("krl-turns-");
const store = await import("../store");
const turns = await import("../turns");
const memory = await import("../memory");

// Keep turns fast and deterministic: no MCP child processes in tests.
store.mutate((db) => {
  for (const server of db.mcpServers) server.enabled = false;
});

async function waitForMessage(
  conversationId: string,
  predicate: (message: Message) => boolean,
  timeoutMs = 20_000
): Promise<Message> {
  return waitFor(() => {
    const messages = store.conversationMessages(conversationId, 400);
    return [...messages].reverse().find(predicate) ?? null;
  }, timeoutMs) as Promise<Message>;
}

test("a DM turn produces a reply and updates memory", async () => {
  const nova = store.getBot("bot-nova")!;
  const startedAt = Date.now();
  turns.sendUserMessage("dm:bot-nova", "hello there");
  const reply = await waitForMessage(
    "dm:bot-nova",
    (message) =>
      message.role === "assistant" &&
      message.createdAt > startedAt &&
      !message.pending &&
      message.content.length > 0
  );
  assert.ok(reply.usage, "usage should be recorded");
  await waitFor(() => memory.readBotFile(nova, "memory").includes("Asked: hello there"), 5000);
});

test("tool calls wait for approval, then run and continue", async () => {
  turns.sendUserMessage("dm:bot-nova", "run node --version");
  const pending = await waitForMessage(
    "dm:bot-nova",
    (message) => message.toolCalls?.some((toolCall) => toolCall.status === "pending") ?? false
  );
  const target = pending.toolCalls!.find((toolCall) => toolCall.status === "pending")!;
  const decision = await turns.decideToolCall(pending.id, target.id, true);
  assert.equal(decision.ok, true);

  const resolved = await waitForMessage(
    "dm:bot-nova",
    (message) => message.toolCalls?.some((toolCall) => toolCall.id === target.id && toolCall.status === "done") ?? false
  );
  const done = resolved.toolCalls!.find((toolCall) => toolCall.id === target.id)!;
  assert.equal(done.status, "done");
  assert.match(done.result?.output ?? "", /v\d+/);

  await waitForMessage(
    "dm:bot-nova",
    (message) => message.role === "assistant" && !message.pending && /run_shell/.test(message.content)
  );
});

test("denied tool calls are recorded and never execute", async () => {
  turns.sendUserMessage("dm:bot-nova", "list the files in the workspace");
  const pending = await waitForMessage(
    "dm:bot-nova",
    (message) => message.toolCalls?.some((toolCall) => toolCall.status === "pending") ?? false
  );
  const target = pending.toolCalls!.find((toolCall) => toolCall.status === "pending")!;
  await turns.decideToolCall(pending.id, target.id, false);
  const resolved = await waitForMessage(
    "dm:bot-nova",
    (message) => message.toolCalls?.some((toolCall) => toolCall.id === target.id && toolCall.status === "denied") ?? false
  );
  const denied = resolved.toolCalls!.find((toolCall) => toolCall.id === target.id)!;
  assert.equal(denied.status, "denied");
  assert.equal(denied.result?.ok, false);
});

test("stop aborts the streaming reply", async () => {
  turns.sendUserMessage("dm:bot-nova", "give me a long plan for a redesign");
  await waitForMessage("dm:bot-nova", (message) => message.role === "assistant" && message.pending === true);
  const stopped = turns.stopGeneration("dm:bot-nova");
  assert.equal(stopped, true);
  const message = await waitForMessage("dm:bot-nova", (item) => item.role === "assistant" && item.stopped === true);
  assert.equal(message.pending, false);
});

test("regenerate replaces the last reply", async () => {
  const messages = store.conversationMessages("dm:bot-nova", 400);
  const lastAssistant = [...messages]
    .reverse()
    .find((message) => message.role === "assistant" && !message.pending && message.botId)!;
  const result = turns.regenerateMessage(lastAssistant.id);
  assert.equal(result.ok, true);
  await waitForMessage(
    "dm:bot-nova",
    (message) =>
      message.id !== lastAssistant.id && message.role === "assistant" && !message.pending && message.content.length > 0
  );
});

test("editing a user message truncates and re-runs", async () => {
  const messages = store.conversationMessages("dm:bot-nova", 400);
  const lastUser = [...messages].reverse().find((message) => message.role === "user")!;
  const result = turns.editUserMessage(lastUser.id, "a shorter prompt");
  assert.equal(result.ok, true);
  assert.equal(store.findMessage(lastUser.id)?.content, "a shorter prompt");
});

test("a room mention only wakes the mentioned bot and updates room notes", async () => {
  const room = store.getDb().rooms[0];
  const conversationId = `room:${room.id}`;
  const content = "@Sage quick tip for a launch?";
  turns.sendUserMessage(conversationId, content);
  const userMessage = await waitForMessage(
    conversationId,
    (message) => message.role === "user" && message.content === content
  );
  await waitForMessage(
    conversationId,
    (message) =>
      message.role === "assistant" && message.createdAt > userMessage.createdAt && !message.pending && message.content.length > 0
  );
  const replies = store
    .conversationMessages(conversationId, 400)
    .filter((message) => message.role === "assistant" && message.createdAt > userMessage.createdAt);
  assert.ok(replies.length >= 1);
  assert.ok(replies.every((message) => message.botId === "bot-sage"));
  await waitFor(() => memory.readRoomNotes(room).includes("Asked: @Sage quick tip for a launch?"), 5000);
});
