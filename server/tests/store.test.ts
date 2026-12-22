import { test } from "node:test";
import assert from "node:assert/strict";
import { useTempData } from "./helpers";

useTempData("krl-store-");
const store = await import("../store");

test("boots a seeded workspace", () => {
  const db = store.getDb();
  assert.equal(db.bots.length, 3);
  assert.equal(db.rooms.length, 1);
  assert.equal(db.providers.length, 6);
  assert.equal(db.messages.length, 6);
  assert.deepEqual(db.connectors, []);
});

test("persists mutations across reloads", () => {
  store.mutate((db) => {
    const bot = db.bots.find((item) => item.id === "bot-atlas")!;
    bot.name = "Renamed Bot";
  });
  const reloaded = store.reloadDatabase();
  assert.equal(reloaded.bots.find((item) => item.id === "bot-atlas")?.name, "Renamed Bot");
});

test("message helpers read back what was written", () => {
  const message = store.addMessage({
    id: "m-test",
    conversationId: "dm:bot-nova",
    role: "user",
    content: "hello store",
    createdAt: Date.now()
  });
  assert.ok(store.conversationMessages("dm:bot-nova").some((item) => item.id === message.id));
  assert.equal(store.findMessage("m-test")?.content, "hello store");
});

test("per-conversation cap keeps other conversations intact", () => {
  const base = Date.now();
  store.mutate((db) => {
    for (let i = 0; i < 1205; i += 1) {
      db.messages.push({
        id: `cap-${i}`,
        conversationId: "dm:bot-atlas",
        role: "user",
        content: `message ${i}`,
        createdAt: base + i
      });
    }
    db.messages.push({
      id: "other-conv",
      conversationId: "dm:bot-sage",
      role: "user",
      content: "keep me",
      createdAt: base + 5000
    });
    store.trimConversationMessages(db, "dm:bot-atlas");
  });
  assert.equal(store.conversationMessages("dm:bot-atlas", 5000).length, 1200);
  assert.ok(store.conversationMessages("dm:bot-sage").some((item) => item.id === "other-conv"));
});

test("v2 migration adds the new provider presets exactly once", () => {
  store.mutate((db) => {
    db.version = 1;
    db.providers = db.providers.filter((provider) => provider.id !== "9router" && provider.id !== "omnirouter");
  });
  const migrated = store.reloadDatabase();
  assert.equal(migrated.version, 2);
  assert.ok(migrated.providers.some((provider) => provider.id === "9router"));
  assert.ok(migrated.providers.some((provider) => provider.id === "omnirouter"));

  // Deleting a preset afterwards must stick: the migration does not run again.
  store.mutate((db) => {
    db.providers = db.providers.filter((provider) => provider.id !== "9router");
  });
  const later = store.reloadDatabase();
  assert.ok(!later.providers.some((provider) => provider.id === "9router"));
});
