import { test } from "node:test";
import assert from "node:assert/strict";
import type { Connector } from "../types";
import { useTempData } from "./helpers";

useTempData("krl-providers-");
const providers = await import("../providers");
const tools = await import("../tools");
const store = await import("../store");

const demo = () => store.getDb().providers.find((provider) => provider.kind === "demo")!;
const nova = () => store.getDb().bots.find((bot) => bot.slug === "nova")!;

const connector: Connector = {
  id: "c1",
  name: "Acme",
  kind: "custom",
  baseUrl: "https://api.example.com",
  authType: "bearer",
  token: "secret",
  enabled: true,
  createdAt: 0,
  updatedAt: 0
};

test("demo provider streams text and reports usage", async () => {
  const deltas: string[] = [];
  const reply = await providers.chatStream(
    demo(),
    nova(),
    [
      { role: "system", content: "You are in a shared room." },
      { role: "user", content: "Give me a plan" }
    ],
    [],
    (delta) => deltas.push(delta)
  );
  assert.ok(reply.content.length > 0);
  assert.ok(deltas.length > 1);
  assert.ok(reply.usage && reply.usage.completionTokens > 0);
});

test("demo provider requests run_shell when asked to run something", async () => {
  const reply = await providers.chatStream(
    demo(),
    nova(),
    [
      { role: "system", content: "x" },
      { role: "user", content: "run node --version" }
    ],
    tools.builtinDefinitions,
    () => undefined
  );
  assert.equal(reply.toolCalls[0]?.name, "run_shell");
});

test("demo provider requests connector_request for a configured connector", async () => {
  const definitions = tools.connectorDefinitions([connector]);
  assert.equal(definitions.length, 1);
  const reply = await providers.chatStream(
    demo(),
    nova(),
    [
      { role: "system", content: "x" },
      { role: "user", content: "use the Acme connector to list orders" }
    ],
    definitions,
    () => undefined
  );
  assert.equal(reply.toolCalls[0]?.name, "connector_request");
  assert.equal(reply.toolCalls[0]?.arguments.connector, "Acme");
});

test("listModels returns the demo models", async () => {
  const models = await providers.listModels(demo());
  assert.ok(models.includes("krl-demo"));
});
