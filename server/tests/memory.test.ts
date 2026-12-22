import { test } from "node:test";
import assert from "node:assert/strict";
import { useTempData } from "./helpers";

useTempData("krl-memory-");
const memory = await import("../memory");
const store = await import("../store");

const bot = store.getDb().bots[1];
const room = store.getDb().rooms[0];

test("seeds AGENTS.md and MEMORY.md on disk", () => {
  memory.ensureBotFiles(bot);
  assert.match(memory.readBotFile(bot, "agents"), /AGENTS\.md/);
  assert.match(memory.readBotFile(bot, "memory"), /MEMORY\.md/);
});

test("appendMemory journals the exchange", () => {
  const updated = memory.appendMemory(bot, "Room · Test", "What is up?", "All good.");
  assert.match(updated, /Asked: What is up\?/);
  assert.match(updated, /Answered: All good\./);
});

test("memory auto-consolidates when it grows past the cap", () => {
  memory.writeBotFile(
    bot,
    "memory",
    `# MEMORY.md\n\n## Facts\n- Probe\n\n## Journal\n${"- filler note\n".repeat(2000)}`
  );
  const updated = memory.appendMemory(bot, "DM", "a big turn", "a reply");
  assert.ok(updated.length < 12_000, `expected consolidation, got ${updated.length} chars`);
});

test("room notes journal room activity", () => {
  const notes = memory.appendRoomNote(room, "Nova", "kick off", "launch");
  assert.match(notes, /Nova/);
  assert.match(notes, /Asked: kick off/);
});

test("refuses folder names that escape the data directory", () => {
  assert.throws(() => memory.botFolder({ ...bot, slug: "../../evil" }));
  assert.throws(() => memory.roomFolder({ ...room, id: "../evil" }));
});
