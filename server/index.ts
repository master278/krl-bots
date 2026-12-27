import express, { type NextFunction, type Request, type Response } from "express";
import fs from "node:fs";
import path from "node:path";
import type { Bot, Connector, McpServer, Provider, Room, Schedule, Tool, Workspace } from "./types";
import {
  DATA_DIR,
  DIST_DIR,
  WORKSPACE_DIR
} from "./paths";
import {
  addMessage,
  conversationExists,
  conversationMessages,
  conversationTitle,
  dataSummary,
  deleteConversationMessages,
  getBot,
  getDb,
  getProvider,
  getRoom,
  loadDatabase,
  mutate,
  randomId,
  saveDatabase,
  slugify,
  storageKind,
  uniqueBotSlug
} from "./store";
import {
  ensureBotFiles,
  consolidateMemory,
  moveBotFolderToTrash,
  readBotFile,
  readRoomNotes,
  roomNotesRelativePath,
  ensureRoomFiles,
  writeBotFile,
  writeRoomNotes,
  type BotFileKind
} from "./memory";
import { chatNonStreaming, listModels } from "./providers";
import { decideToolCall, editUserMessage, regenerateMessage, sendUserMessage, stopGeneration } from "./turns";
import { startScheduler, stopScheduler, nextCronTime, RUN_INTERVAL_MS, listSchedules, saveSchedule, removeSchedule, touchSchedule, getSchedule } from "./scheduler";
import { blockedUrlReason, builtinDefinitions, testConnector } from "./tools";
import {
  clearLicenseKey,
  currentEntitlements,
  currentLicense,
  entitlementsFor,
  saveLicenseKey,
  usageSummary,
  verifyLicenseKey
} from "./license";
import { checkoutPage, issueKeyForPolarCheckout, issueKeyForSession, paymentLink, polarConfigured, stripeConfigured, updatePolarCheckoutLinkSuccessUrl } from "./checkout";
import { clearMcpCache, discoverMcpTools, mcpSignature } from "./mcp";
import { addSseClient, broadcast, clientCount, heartbeat } from "./events";
import { decryptBackup, encryptBackup, isEncryptedBackup, tokenMatches, validateBackup } from "./backup";
import { isAllowedOrigin, isLocalBind, securityHeaders } from "./http-guards";

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";
const VERSION = "1.0.0";
const startedAt = Date.now();
const isProd = process.argv.includes("--prod") || process.env.NODE_ENV === "production";

/**
 * Workspaces live next to each other as <root>/<slug>/data (desktop layout:
 * %LOCALAPPDATA%\KRL BOTS\workspaces\<slug>\data). A standalone checkout that
 * runs straight from its own data/ folder reports a single "default" workspace.
 */
function workspaceLayout(): { root: string; active: string } | null {
  if (path.basename(DATA_DIR) !== "data") return null;
  const slugDir = path.resolve(DATA_DIR, "..");
  const root = path.resolve(slugDir, "..");
  if (path.basename(root) !== "workspaces") return null;
  return { root, active: path.basename(slugDir) };
}

function listWorkspaces(): Workspace[] {
  const layout = workspaceLayout();
  if (!layout) {
    return [{ id: "ws-default", name: "default", slug: "default", createdAt: startedAt }];
  }
  const found: Workspace[] = [];
  try {
    for (const entry of fs.readdirSync(layout.root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dataDir = path.join(layout.root, entry.name, "data");
      let createdAt = startedAt;
      try {
        createdAt = fs.statSync(path.join(layout.root, entry.name)).birthtimeMs || startedAt;
      } catch {
        // keep fallback timestamp
      }
      if (!fs.existsSync(dataDir)) continue;
      found.push({ id: `ws-${entry.name}`, name: entry.name, slug: entry.name, createdAt });
    }
  } catch {
    // fall through to active-only list
  }
  if (!found.some((workspace) => workspace.slug === layout.active)) {
    found.push({ id: `ws-${layout.active}`, name: layout.active, slug: layout.active, createdAt: startedAt });
  }
  return found.sort((a, b) => a.slug.localeCompare(b.slug));
}

function activeWorkspaceSlug(): string {
  return workspaceLayout()?.active ?? "default";
}

loadDatabase();

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "3mb" }));
app.use((_req, res, next) => {
  for (const [name, value] of Object.entries(securityHeaders(isProd))) res.setHeader(name, value);
  next();
});

// CSRF guard: state-changing requests from a foreign origin are refused.
app.use((req, res, next) => {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") {
    next();
    return;
  }
  const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
  const site = req.headers["sec-fetch-site"];
  const crossSite = typeof site === "string" && site !== "same-origin" && site !== "none";
  if (!isAllowedOrigin(origin, req.headers.host) || crossSite) {
    res.status(403).json({ error: "Cross-origin request blocked." });
    return;
  }
  next();
});

/**
 * Optional access token for non-local bindings. Set KRL_BOTS_TOKEN and open the
 * app once with ?token=<value>; the token is then kept in a cookie.
 */
const ACCESS_TOKEN = process.env.KRL_BOTS_TOKEN || process.env.GROK_BOT_TOKEN || "";

function cookieValue(header: string | undefined, name: string): string {
  if (!header) return "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return "";
}

app.use((req, res, next) => {
  if (!ACCESS_TOKEN) {
    next();
    return;
  }
  // Public pages and PWA assets require no token.
  const publicPaths = [
    "/checkout/",
    "/landing.html",
    "/manifest.json",
    "/sw.js",
    "/icon.svg",
    "/icon-192.png",
    "/icon-512.png",
    "/favicon.ico",
    "/api/health",
  ];
  if (publicPaths.some((p) => req.path === p || req.path.startsWith(p))) {
    next();
    return;
  }
  const fromQuery = typeof req.query.token === "string" ? req.query.token : "";
  if (fromQuery && tokenMatches(fromQuery, ACCESS_TOKEN)) {
    res.setHeader("Set-Cookie", `krl_bots_token=${encodeURIComponent(ACCESS_TOKEN)}; HttpOnly; SameSite=Strict; Path=/`);
    next();
    return;
  }
  const header = req.headers["x-krl-bots-token"];
  const cookie = cookieValue(req.headers.cookie, "krl_bots_token");
  if (
    (typeof header === "string" && tokenMatches(header, ACCESS_TOKEN)) ||
    (cookie && tokenMatches(cookie, ACCESS_TOKEN))
  ) {
    next();
    return;
  }
  res.status(401).json({ error: "Access token required. Open the app URL with ?token=… once." });
});

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function bool(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function numberInRange(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#39;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex) => String.fromCodePoint(parseInt(hex, 16)));
}

function botPayload(bot: Bot): Bot & { files: { agents: string; memory: string } } {
  return {
    ...bot,
    files: {
      agents: `data/bots/${bot.slug}/AGENTS.md`,
      memory: `data/bots/${bot.slug}/MEMORY.md`
    }
  };
}

const CONNECTOR_KINDS = ["shopify", "github", "slack", "notion", "stripe", "linear", "webhook", "custom"] as const;
const CONNECTOR_AUTHS = ["bearer", "header", "basic", "none"] as const;

function connectorKind(value: unknown): Connector["kind"] {
  return CONNECTOR_KINDS.includes(value as (typeof CONNECTOR_KINDS)[number]) ? (value as Connector["kind"]) : "custom";
}

function connectorAuth(value: unknown): Connector["authType"] {
  return CONNECTOR_AUTHS.includes(value as (typeof CONNECTOR_AUTHS)[number])
    ? (value as Connector["authType"])
    : "bearer";
}

/** Never send full connector tokens to the browser. */
function maskConnector(connector: Connector): Connector {
  const token = connector.token;
  return { ...connector, token: token ? `••••${token.slice(-4)}` : "" };
}

/** Never send full provider API keys to the browser. */
function maskProvider(provider: Provider): Provider {
  const key = provider.apiKey;
  return { ...provider, apiKey: key ? `••••${key.slice(-4)}` : "" };
}

function normaliseModels(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean).slice(0, 80);
  }
  if (typeof value === "string") {
    return value
      .split(/[\n,]/)
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 80);
  }
  return [];
}

function normaliseArgs(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item)).slice(0, 40);
  if (typeof value === "string") {
    return value
      .match(/(?:[^\s"]+|"[^"]*")+/g)
      ?.map((part) => part.replace(/^"|"$/g, ""))
      .slice(0, 40) ?? [];
  }
  return [];
}

/* ------------------------------------------------------------------ */
/* Core bootstrap & health                                             */
/* ------------------------------------------------------------------ */

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    app: "KRL BOTS",
    version: VERSION,
    mode: isProd ? "production" : "development",
    uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    node: process.version,
    storage: storageKind(),
    sseClients: clientCount(),
    stats: dataSummary()
  });
});

app.get("/api/bootstrap", (_req, res) => {
  const db = getDb();
  const messages = [...db.messages].sort((a, b) => a.createdAt - b.createdAt).slice(-800);
  res.json({
    app: {
      name: "KRL BOTS",
      version: VERSION,
      startedAt,
      sandboxPath: "data/workspace",
      botsPath: "data/bots"
    },
    bots: db.bots.map(botPayload),
    rooms: db.rooms,
    providers: db.providers.map(maskProvider),
    mcpServers: db.mcpServers,
    connectors: db.connectors.map(maskConnector),
    messages,
    stats: dataSummary(),
    builtinTools: builtinDefinitions.map((tool) => ({
      name: tool.function.name,
      description: tool.function.description
    })),
    workspaces: listWorkspaces(),
    activeWorkspace: activeWorkspaceSlug(),
    tools: db.tools,
    license: currentLicense(),
    entitlements: currentEntitlements(),
    usage: usageSummary(listWorkspaces().length),
    auditCount: db.audit.length,
    recentAudit: db.audit
      .slice()
      .sort((a, b) => b.at - a.at)
      .slice(0, 20)
  });
});

app.get("/api/events", (req, res) => {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no"
  });
  res.write(`data: ${JSON.stringify({ type: "connected", at: Date.now() })}\n\n`);
  addSseClient(res);
  const timer = setInterval(heartbeat, 20_000);
  req.on("close", () => {
    clearInterval(timer);
    res.end();
  });
});

/* ------------------------------------------------------------------ */
/* Conversations & messages                                            */
/* ------------------------------------------------------------------ */

app.get("/api/conversations/:conversationId/messages", (req, res) => {
  const id = req.params.conversationId;
  const [kind, target] = id.split(":");
  if (kind === "dm" && !getBot(target)) {
    res.status(404).json({ error: "Bot not found." });
    return;
  }
  if (kind === "room" && !getRoom(target)) {
    res.status(404).json({ error: "Room not found." });
    return;
  }
  if (kind !== "dm" && kind !== "room") {
    res.status(400).json({ error: "Unknown conversation." });
    return;
  }
  res.json({ messages: conversationMessages(id) });
});

app.post("/api/conversations/:conversationId/messages", (req, res) => {
  const id = req.params.conversationId;
  const [kind, target] = id.split(":");
  if (kind === "dm" && !getBot(target)) {
    res.status(404).json({ error: "Bot not found." });
    return;
  }
  if (kind === "room" && !getRoom(target)) {
    res.status(404).json({ error: "Room not found." });
    return;
  }
  if (kind !== "dm" && kind !== "room") {
    res.status(400).json({ error: "Unknown conversation." });
    return;
  }
  const content = text(req.body?.content, 20_000);
  if (!content) {
    res.status(400).json({ error: "Write a message first." });
    return;
  }
  const message = sendUserMessage(id, content);
  res.status(201).json({ message });
});

app.post("/api/messages/:messageId/tool-calls/:toolCallId/decision", async (req, res) => {
  const approved = req.body?.approved;
  if (typeof approved !== "boolean") {
    res.status(400).json({ error: "approved must be true or false." });
    return;
  }
  const reason = typeof req.body?.reason === "string" ? req.body.reason : undefined;
  const result = await decideToolCall(req.params.messageId, req.params.toolCallId, approved, reason);
  if (!result.ok) {
    res.status(409).json({ error: result.error ?? "That tool call can no longer be decided." });
    return;
  }
  res.json({ ok: true, approved });
});

app.post("/api/conversations/:conversationId/stop", (req, res) => {
  const stopped = stopGeneration(req.params.conversationId);
  res.json({ ok: true, stopped });
});

app.get("/api/conversations/:conversationId/export", (req, res) => {
  const conversationId = req.params.conversationId;
  const exists = conversationExists(conversationId);
  if (!exists) {
    res.status(404).json({ error: "Conversation not found." });
    return;
  }
  const format = req.query.format === "json" ? "json" : "md";
  const messages = conversationMessages(conversationId, 4000);
  const title = conversationTitle(conversationId);
  const safeName = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "conversation";

  if (format === "json") {
    res.setHeader("Content-Disposition", `attachment; filename="${safeName}.json"`);
    res.json({ conversationId, title, exportedAt: Date.now(), app: "KRL BOTS", messages });
    return;
  }

  const lines: string[] = [`# ${title}`, "", `_Exported from KRL BOTS · ${new Date().toISOString()}_`, ""];
  for (const message of messages) {
    const who =
      message.role === "user"
        ? "You"
        : message.role === "assistant"
          ? getBot(message.botId)?.name ?? "Agent"
          : message.role;
    lines.push(`## ${who} · ${new Date(message.createdAt).toLocaleString()}`, "");
    lines.push(message.content || (message.stopped ? "_(stopped)_" : "_(empty)_"), "");
    for (const call of message.toolCalls ?? []) {
      lines.push(`> Tool \`${call.name}\` · ${call.status}`, "");
      if (call.result?.output) lines.push("```text", call.result.output.slice(0, 4000), "```", "");
    }
  }
  res.setHeader("Content-Type", "text/markdown; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${safeName}.md"`);
  res.send(lines.join("\n"));
});

app.post("/api/conversations/:conversationId/summarize", async (req, res) => {
  const conversationId = req.params.conversationId;
  const exists = conversationExists(conversationId);
  if (!exists) {
    res.status(404).json({ error: "Conversation not found." });
    return;
  }
  const body = req.body ?? {};
  const targetBotId = typeof body.botId === "string" ? body.botId : undefined;

  const [kind, target] = conversationId.split(":");
  let bot: Bot | undefined;
  if (targetBotId) {
    bot = getBot(targetBotId);
    if (!bot) {
      res.status(404).json({ error: "Bot not found." });
      return;
    }
  } else if (kind === "dm") {
    bot = getBot(target);
  } else if (kind === "room") {
    const room = getRoom(target);
    const members = (room?.memberIds.map((id) => getBot(id)).filter((item): item is Bot => Boolean(item)) ?? []);
    const messages = conversationMessages(conversationId, 400);
    const lastAssistant = [...messages].reverse().find((message) => message.role === "assistant" && message.botId);
    bot = lastAssistant ? getBot(lastAssistant.botId) : members[0];
  }
  if (!bot) {
    res.status(400).json({ error: "No bot to summarize for." });
    return;
  }

  const provider = getProvider(bot.providerId);
  if (!provider) {
    res.status(400).json({ error: "This bot has no provider." });
    return;
  }

  const messages = conversationMessages(conversationId, 400)
    .filter((message) => message.role === "user" || message.role === "assistant")
    .map((message) => {
      const who = message.role === "user" ? "You" : getBot(message.botId)?.name ?? "Agent";
      return `${who} · ${new Date(message.createdAt).toLocaleString()}: ${message.content}`;
    })
    .join("\n\n")
    .slice(0, 12_000);

  if (!messages.trim()) {
    res.status(400).json({ error: "Nothing to summarize yet." });
    return;
  }

  const title = conversationTitle(conversationId);
  const prompt = `Summarize the following conversation into a concise, durable memory entry that will be loaded into every future conversation with ${bot.name}.

Rules:
- Write in the first person as ${bot.name}.
- Capture decisions, open questions, facts learned, preferences, and next steps.
- Drop small talk and raw transcripts. Use short Markdown bullets.
- Maximum 400 words.
- Return ONLY the memory entry, no preamble or code fences.
- Begin with a short heading like "## Conversation: ${title}".

Conversation:
${messages}`;

  let content = "";
  let method: "model" | "local";
  // The demo provider is offline: it cannot generate a model summary, so use
  // the deterministic local consolidation instead.
  if (provider.kind === "demo") {
    method = "local";
  } else {
    try {
      const summary = await chatNonStreaming(provider, bot.model, [
        { role: "system", content: "You write concise, durable conversation summaries for agent memory files. Output only Markdown." },
        { role: "user", content: prompt }
      ], 700);
      const trimmed = summary.trim().replace(/^```(?:markdown)?\s*/i, "").replace(/```$/, "").trim();
      if (!trimmed) throw new Error("Empty summary");
      content = trimmed;
      method = "model";
    } catch {
      method = "local";
    }
  }

  if (method === "local") {
    content = `## Conversation: ${title}\n- Summarized ${new Date().toISOString().slice(0, 10)} (local fallback — ${provider.kind === "demo" ? "offline demo provider" : "model unavailable"}).\n- ${messages.slice(0, 180)}…`;
  }

  writeBotFile(bot, "memory", content);
  broadcast("memory_updated", {
    botId: bot.id,
    content,
    path: `data/bots/${bot.slug}/MEMORY.md`
  });

  res.json({ content, path: `data/bots/${bot.slug}/MEMORY.md`, method, bot: botPayload(bot) });
});

app.get("/api/search", (req, res) => {
  const q = text(req.query.q, 200).toLowerCase();
  if (!q) {
    res.json({ results: [] });
    return;
  }
  const db = getDb();
  const results: Array<Record<string, unknown>> = [];
  const ordered = [...db.messages].sort((a, b) => b.createdAt - a.createdAt);
  for (const message of ordered) {
    if (results.length >= 40) break;
    const index = message.content.toLowerCase().indexOf(q);
    if (index < 0) continue;
    const [kind, target] = message.conversationId.split(":");
    const title =
      kind === "dm" ? getBot(target)?.name ?? "Direct message" : getRoom(target)?.name ?? "Room";
    const start = Math.max(0, index - 60);
    results.push({
      messageId: message.id,
      conversationId: message.conversationId,
      title,
      kind,
      role: message.role,
      botId: message.botId,
      createdAt: message.createdAt,
      snippet: message.content.slice(start, start + 170).replace(/\s+/g, " ").trim()
    });
  }
  res.json({ results });
});

app.post("/api/research/remember", async (req, res) => {
  const body = req.body ?? {};
  const url = typeof body.url === "string" ? body.url.trim() : "";
  const targetKind = body.targetKind === "room" ? "room" : "bot";
  const targetId = typeof body.targetId === "string" ? body.targetId : "";

  if (!url) {
    res.status(400).json({ error: "A URL is required." });
    return;
  }
  if (!targetId) {
    res.status(400).json({ error: "A bot or room is required." });
    return;
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    res.status(400).json({ error: "That is not a valid URL." });
    return;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    res.status(400).json({ error: "Only http and https URLs are supported." });
    return;
  }

  const blocked = await blockedUrlReason(parsed);
  if (blocked) {
    res.status(403).json({ error: blocked });
    return;
  }

  let title = parsed.href;
  let text: string;
  try {
    // Follow redirects manually so every hop is checked against the private-range guard.
    let current = parsed;
    let response: globalThis.Response | null = null;
    for (let hop = 0; hop < 4; hop += 1) {
      const blockedHop = await blockedUrlReason(current);
      if (blockedHop) {
        res.status(403).json({ error: blockedHop });
        return;
      }
      response = await fetch(current, {
        redirect: "manual",
        headers: {
          "User-Agent": "KRL-BOTS/1.0 (local workspace)",
          Accept: "text/html,text/plain,application/json;q=0.9,*/*;q=0.8"
        }
      });
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        current = new URL(location, current);
        if (current.protocol !== "http:" && current.protocol !== "https:") {
          res.status(400).json({ error: "The page redirected to an unsupported protocol." });
          return;
        }
        continue;
      }
      break;
    }
    if (!response) {
      res.status(502).json({ error: "The request could not be started." });
      return;
    }

    const buffer = await response.arrayBuffer();
    const clipped = buffer.byteLength > 400_000 ? buffer.slice(0, 400_000) : buffer;
    let decoded = new TextDecoder().decode(clipped);

    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("html") || /^\s*</.test(decoded)) {
      const titleMatch = decoded.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      title = titleMatch ? decodeEntities(titleMatch[1].replace(/\s+/g, " ").trim()) : parsed.href;
      decoded = decoded
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ");
      decoded = decodeEntities(decoded);
    } else {
      title = title || parsed.href;
    }

    text = decoded.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
    if (!text) text = "(the page had no readable text)";
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : "Could not fetch the URL." });
    return;
  }

  const now = new Date().toISOString();
  const source = `## Fetched from ${parsed.href} · ${now}\n\n${text}\n`;

  let path: string;
  let content: string;
  if (targetKind === "room") {
    const room = getRoom(targetId);
    if (!room) {
      res.status(404).json({ error: "Room not found." });
      return;
    }
    ensureRoomFiles(room);
    const existing = readRoomNotes(room);
    content = existing + "\n\n" + source;
    writeRoomNotes(room, content);
    path = roomNotesRelativePath(room);
    broadcast("room_notes_updated", { roomId: room.id, content, path });
  } else {
    const bot = getBot(targetId);
    if (!bot) {
      res.status(404).json({ error: "Bot not found." });
      return;
    }
    ensureBotFiles(bot);
    const existing = readBotFile(bot, "memory");
    content = existing + "\n\n" + source;
    writeBotFile(bot, "memory", content);
    path = `data/bots/${bot.slug}/MEMORY.md`;
    broadcast("memory_updated", { botId: bot.id, content, path });
  }

  res.json({ ok: true, path, bytes: Buffer.byteLength(source, "utf8"), title: title || parsed.href });
});

app.post("/api/messages/:messageId/regenerate", (req, res) => {
  const result = regenerateMessage(req.params.messageId);
  if (!result.ok) {
    res.status(409).json({ error: result.error });
    return;
  }
  res.json({ ok: true, conversationId: result.conversationId });
});

app.patch("/api/messages/:messageId", (req, res) => {
  const content = typeof req.body?.content === "string" ? req.body.content : "";
  const result = editUserMessage(req.params.messageId, content);
  if (!result.ok) {
    res.status(409).json({ error: result.error });
    return;
  }
  res.json({ ok: true, conversationId: result.conversationId });
});

/* ------------------------------------------------------------------ */
/* Bots                                                               */
/* ------------------------------------------------------------------ */

app.get("/api/bots", (_req, res) => {
  res.json({ bots: getDb().bots.map(botPayload) });
});

app.post("/api/bots", (req, res) => {
  const name = text(req.body?.name, 40);
  if (!name) {
    res.status(400).json({ error: "Give the bot a name." });
    return;
  }
  const db = getDb();
  const limits = currentEntitlements();
  if (limits.maxBots !== null && db.bots.length >= limits.maxBots) {
    res.status(402).json({
      error: `The ${limits.tier} tier allows ${limits.maxBots} bots. Upgrade to add more.`,
      code: "limit_bots",
      limit: limits.maxBots,
      tier: limits.tier
    });
    return;
  }
  const providerId = text(req.body?.providerId, 80) || "demo";
  const provider = db.providers.find((item) => item.id === providerId) ?? db.providers[0];
  if (!provider) {
    res.status(400).json({ error: "Add a provider before creating a bot." });
    return;
  }

  const now = Date.now();
  const bot: Bot = {
    id: randomId("bot"),
    slug: uniqueBotSlug(db, name),
    name,
    emoji: text(req.body?.emoji, 8) || "🤖",
    accent: text(req.body?.accent, 16) || "#c8f85a",
    role: text(req.body?.role, 80) || "Generalist",
    systemPrompt:
      text(req.body?.systemPrompt, 8000) ||
      `You are ${name}, a thoughtful generalist in this workspace. Be concise, practical, and clear about assumptions.`,
    providerId: provider.id,
    model: text(req.body?.model, 160) || provider.models[0] || "krl-demo",
    temperature: numberInRange(req.body?.temperature, 0, 1.5, 0.7),
    toolsEnabled: bool(req.body?.toolsEnabled, true),
    createdAt: now,
    updatedAt: now
  };

  mutate((database) => {
    database.bots.push(bot);
  });
  ensureBotFiles(bot);

  const welcome = addMessage({
    id: randomId("msg"),
    conversationId: `dm:${bot.id}`,
    role: "assistant",
    botId: bot.id,
    content: `I'm **${bot.name}**, your ${bot.role.toLowerCase()}. Give me a goal and I'll turn it into a concrete next move.\n\nMy notes live in \`data/bots/${bot.slug}/MEMORY.md\` and load automatically on every turn.`,
    createdAt: Date.now()
  });
  broadcast("message", { message: welcome });
  broadcast("bot_created", { bot: botPayload(bot) });
  res.status(201).json({ bot: botPayload(bot) });
});

app.patch("/api/bots/:id", (req, res) => {
  const bot = getBot(req.params.id);
  if (!bot) {
    res.status(404).json({ error: "Bot not found." });
    return;
  }
  const body = req.body ?? {};
  if (typeof body.name === "string") {
    const name = text(body.name, 40);
    if (!name) {
      res.status(400).json({ error: "The bot needs a name." });
      return;
    }
    bot.name = name;
  }
  if (typeof body.emoji === "string") bot.emoji = text(body.emoji, 8) || bot.emoji;
  if (typeof body.accent === "string") bot.accent = text(body.accent, 16) || bot.accent;
  if (typeof body.role === "string") bot.role = text(body.role, 80) || bot.role;
  if (typeof body.systemPrompt === "string") bot.systemPrompt = text(body.systemPrompt, 8000);
  if (typeof body.providerId === "string") {
    const provider = getProvider(body.providerId);
    if (!provider) {
      res.status(400).json({ error: "That provider does not exist." });
      return;
    }
    bot.providerId = provider.id;
    if (typeof body.model !== "string" || !body.model.trim()) {
      bot.model = provider.models[0] || bot.model;
    }
  }
  if (typeof body.model === "string") bot.model = text(body.model, 160) || bot.model;
  if (body.temperature !== undefined) bot.temperature = numberInRange(body.temperature, 0, 1.5, bot.temperature);
  if (body.toolsEnabled !== undefined) bot.toolsEnabled = bool(body.toolsEnabled, bot.toolsEnabled);
  if (body.allowedTools === null) {
    bot.allowedTools = null;
  } else if (Array.isArray(body.allowedTools)) {
    bot.allowedTools = body.allowedTools.map((item: unknown) => String(item)).slice(0, 80);
  }
  if (body.pinned !== undefined) bot.pinned = Boolean(body.pinned);
  if (body.order !== undefined) bot.order = Number(body.order);
  bot.updatedAt = Date.now();
  saveDatabase();
  broadcast("bot_updated", { bot: botPayload(bot) });
  res.json({ bot: botPayload(bot) });
});

app.delete("/api/bots/:id", (req, res) => {
  const bot = getBot(req.params.id);
  if (!bot) {
    res.status(404).json({ error: "Bot not found." });
    return;
  }
  mutate((db) => {
    db.bots = db.bots.filter((item) => item.id !== bot.id);
    db.rooms = db.rooms.map((room) => ({
      ...room,
      memberIds: room.memberIds.filter((id) => id !== bot.id)
    }));
    db.messages = db.messages.filter(
      (message) => message.botId !== bot.id && message.conversationId !== `dm:${bot.id}`
    );
    delete db.summaries[`dm:${bot.id}`];
  });
  moveBotFolderToTrash(bot);
  broadcast("bot_deleted", { botId: bot.id });
  res.json({ ok: true });
});

app.get("/api/bots/:id/files", (req, res) => {
  const bot = getBot(req.params.id);
  if (!bot) {
    res.status(404).json({ error: "Bot not found." });
    return;
  }
  try {
    ensureBotFiles(bot);
    res.json({
      agents: readBotFile(bot, "agents"),
      memory: readBotFile(bot, "memory"),
      paths: {
        agents: `data/bots/${bot.slug}/AGENTS.md`,
        memory: `data/bots/${bot.slug}/MEMORY.md`
      }
    });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : "Could not read the bot folder." });
  }
});

app.put("/api/bots/:id/files/:kind", (req, res) => {
  const bot = getBot(req.params.id);
  if (!bot) {
    res.status(404).json({ error: "Bot not found." });
    return;
  }
  const kind = req.params.kind;
  if (kind !== "agents" && kind !== "memory") {
    res.status(400).json({ error: "kind must be agents or memory." });
    return;
  }
  const content = typeof req.body?.content === "string" ? req.body.content : "";
  if (content.length > 200_000) {
    res.status(413).json({ error: "That file is too large for the local editor." });
    return;
  }
  try {
    writeBotFile(bot, kind as BotFileKind, content);
    if (kind === "memory") {
      broadcast("memory_updated", {
        botId: bot.id,
        content,
        path: `data/bots/${bot.slug}/MEMORY.md`
      });
    }
    res.json({
      ok: true,
      path: `data/bots/${bot.slug}/${kind === "agents" ? "AGENTS.md" : "MEMORY.md"}`,
      bytes: Buffer.byteLength(content, "utf8")
    });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : "Could not write the file." });
  }
});

app.post("/api/bots/:id/consolidate", async (req, res) => {
  const bot = getBot(req.params.id);
  if (!bot) {
    res.status(404).json({ error: "Bot not found." });
    return;
  }
  const provider = getProvider(bot.providerId);
  if (!provider) {
    res.status(400).json({ error: "This bot has no provider." });
    return;
  }
  const result = await consolidateMemory(bot, provider);
  broadcast("memory_updated", {
    botId: bot.id,
    content: result.content,
    path: `data/bots/${bot.slug}/MEMORY.md`
  });
  res.json({ content: result.content, method: result.method });
});

/* ------------------------------------------------------------------ */
/* Rooms                                                              */
/* ------------------------------------------------------------------ */

app.get("/api/rooms", (_req, res) => {
  res.json({ rooms: getDb().rooms });
});

app.post("/api/rooms", (req, res) => {
  const name = text(req.body?.name, 40);
  if (!name) {
    res.status(400).json({ error: "Give the room a name." });
    return;
  }
  const db = getDb();
  const memberIds = normaliseModels(req.body?.memberIds).filter((id) => db.bots.some((bot) => bot.id === id));
  const now = Date.now();
  const room: Room = {
    id: randomId("room"),
    name,
    emoji: text(req.body?.emoji, 8) || "💬",
    description: text(req.body?.description, 240) || "A shared room for multiple agents.",
    memberIds,
    autoRespond: bool(req.body?.autoRespond, false),
    createdAt: now,
    updatedAt: now
  };
  mutate((database) => {
    database.rooms.push(room);
  });
  broadcast("room_created", { room });
  res.status(201).json({ room });
});

app.patch("/api/rooms/:id", (req, res) => {
  const room = getRoom(req.params.id);
  if (!room) {
    res.status(404).json({ error: "Room not found." });
    return;
  }
  const body = req.body ?? {};
  if (typeof body.name === "string") {
    const name = text(body.name, 40);
    if (!name) {
      res.status(400).json({ error: "The room needs a name." });
      return;
    }
    room.name = name;
  }
  if (typeof body.emoji === "string") room.emoji = text(body.emoji, 8) || room.emoji;
  if (typeof body.description === "string") room.description = text(body.description, 240);
  if (Array.isArray(body.memberIds)) {
    const ids = body.memberIds.map((id: unknown) => String(id));
    room.memberIds = ids.filter((id: string) => getDb().bots.some((bot) => bot.id === id));
  }
  if (body.autoRespond !== undefined) room.autoRespond = bool(body.autoRespond, room.autoRespond);
  if (body.pinned !== undefined) room.pinned = Boolean(body.pinned);
  if (body.order !== undefined) room.order = Number(body.order);
  room.updatedAt = Date.now();
  saveDatabase();
  broadcast("room_updated", { room });
  res.json({ room });
});

app.get("/api/rooms/:id/files", (req, res) => {
  const room = getRoom(req.params.id);
  if (!room) {
    res.status(404).json({ error: "Room not found." });
    return;
  }
  try {
    ensureRoomFiles(room);
    res.json({ notes: readRoomNotes(room), path: roomNotesRelativePath(room) });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : "Could not read the room notes." });
  }
});

app.put("/api/rooms/:id/files/notes", (req, res) => {
  const room = getRoom(req.params.id);
  if (!room) {
    res.status(404).json({ error: "Room not found." });
    return;
  }
  const notes = typeof req.body?.notes === "string" ? req.body.notes : "";
  if (notes.length > 200_000) {
    res.status(413).json({ error: "That file is too large for the local editor." });
    return;
  }
  try {
    writeRoomNotes(room, notes);
    broadcast("room_notes_updated", { roomId: room.id, content: notes, path: roomNotesRelativePath(room) });
    res.json({ ok: true, path: roomNotesRelativePath(room), bytes: Buffer.byteLength(notes, "utf8") });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : "Could not write the room notes." });
  }
});

app.delete("/api/rooms/:id", (req, res) => {
  const room = getRoom(req.params.id);
  if (!room) {
    res.status(404).json({ error: "Room not found." });
    return;
  }
  mutate((db) => {
    db.rooms = db.rooms.filter((item) => item.id !== room.id);
  });
  deleteConversationMessages(`room:${room.id}`);
  broadcast("room_deleted", { roomId: room.id });
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* Providers                                                          */
/* ------------------------------------------------------------------ */

app.get("/api/providers", (_req, res) => {
  res.json({ providers: getDb().providers.map(maskProvider) });
});

app.post("/api/providers", (req, res) => {
  const name = text(req.body?.name, 60);
  const baseUrl = text(req.body?.baseUrl, 300);
  if (!name) {
    res.status(400).json({ error: "Give the provider a name." });
    return;
  }
  if (!baseUrl) {
    res.status(400).json({ error: "An OpenAI-compatible base URL is required." });
    return;
  }
  if (!/^https?:\/\//i.test(baseUrl)) {
    res.status(400).json({ error: "The base URL must start with http:// or https://." });
    return;
  }
  const now = Date.now();
  const provider: Provider = {
    id: randomId("provider"),
    name,
    kind: "openai",
    baseUrl: baseUrl.replace(/\/+$/, ""),
    apiKey: text(req.body?.apiKey, 500),
    models: normaliseModels(req.body?.models),
    isPreset: false,
    pricePerMTokIn: numberInRange(req.body?.pricePerMTokIn, 0, 10_000, 0),
    pricePerMTokOut: numberInRange(req.body?.pricePerMTokOut, 0, 10_000, 0),
    createdAt: now,
    updatedAt: now
  };
  mutate((db) => {
    db.providers.push(provider);
  });
  broadcast("provider_created", { provider: maskProvider(provider) });
  res.status(201).json({ provider: maskProvider(provider) });
});

app.patch("/api/providers/:id", (req, res) => {
  const provider = getProvider(req.params.id);
  if (!provider) {
    res.status(404).json({ error: "Provider not found." });
    return;
  }
  const body = req.body ?? {};
  if (typeof body.name === "string") provider.name = text(body.name, 60) || provider.name;
  if (typeof body.baseUrl === "string" && body.baseUrl.trim()) {
    const url = text(body.baseUrl, 300);
    if (!/^https?:\/\//i.test(url)) {
      res.status(400).json({ error: "The base URL must start with http:// or https://." });
      return;
    }
    provider.baseUrl = url.replace(/\/+$/, "");
  }
  if (typeof body.apiKey === "string" && !body.apiKey.startsWith("••••")) {
    provider.apiKey = text(body.apiKey, 500);
  }
  if (body.pricePerMTokIn !== undefined) {
    provider.pricePerMTokIn = numberInRange(body.pricePerMTokIn, 0, 10_000, provider.pricePerMTokIn ?? 0);
  }
  if (body.pricePerMTokOut !== undefined) {
    provider.pricePerMTokOut = numberInRange(body.pricePerMTokOut, 0, 10_000, provider.pricePerMTokOut ?? 0);
  }
  if (body.models !== undefined) {
    const models = normaliseModels(body.models);
    if (models.length > 0) provider.models = models;
  }
  provider.updatedAt = Date.now();
  saveDatabase();
  broadcast("provider_updated", { provider: maskProvider(provider) });
  res.json({ provider: maskProvider(provider) });
});

app.delete("/api/providers/:id", (req, res) => {
  const provider = getProvider(req.params.id);
  if (!provider) {
    res.status(404).json({ error: "Provider not found." });
    return;
  }
  if (provider.id === "demo") {
    res.status(400).json({ error: "The Demo provider is required for offline mode." });
    return;
  }
  const used = getDb().bots.filter((bot) => bot.providerId === provider.id);
  if (used.length > 0) {
    res.status(400).json({ error: `${used.length} bot(s) still use this provider. Reassign them first.` });
    return;
  }
  mutate((db) => {
    db.providers = db.providers.filter((item) => item.id !== provider.id);
  });
  broadcast("provider_deleted", { providerId: provider.id });
  res.json({ ok: true });
});

app.post("/api/providers/:id/test", async (req, res) => {
  const provider = getProvider(req.params.id);
  if (!provider) {
    res.status(404).json({ error: "Provider not found." });
    return;
  }
  const started = Date.now();
  try {
    const models = await listModels(provider);
    res.json({ ok: true, latencyMs: Date.now() - started, models });
  } catch (error) {
    res.status(200).json({
      ok: false,
      latencyMs: Date.now() - started,
      error: error instanceof Error ? error.message : String(error)
    });
  }
});

app.post("/api/providers/:id/models", async (req, res) => {
  const provider = getProvider(req.params.id);
  if (!provider) {
    res.status(404).json({ error: "Provider not found." });
    return;
  }
  try {
    const models = await listModels(provider);
    if (models.length > 0) {
      provider.models = models.slice(0, 200);
      provider.updatedAt = Date.now();
      saveDatabase();
      broadcast("provider_updated", { provider: maskProvider(provider) });
    }
    res.json({ models });
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

/* ------------------------------------------------------------------ */
/* Custom plugin tools                                                 */
/* ------------------------------------------------------------------ */

const TOOL_NAME_RE = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;

function parseToolParams(value: unknown): Record<string, { type: string; description: string }> {
  const params: Record<string, { type: string; description: string }> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return params;
  for (const [key, raw] of Object.entries(value as Record<string, unknown>).slice(0, 40)) {
    if (!TOOL_NAME_RE.test(key)) continue;
    const def = (raw && typeof raw === "object" ? raw : {}) as { type?: unknown; description?: unknown };
    params[key] = {
      type: text(def.type, 30) || "string",
      description: text(def.description, 300)
    };
  }
  return params;
}

function reservedToolName(name: string): boolean {
  return name === "connector_request" || builtinDefinitions.some((definition) => definition.function.name === name);
}

app.get("/api/tools", (_req, res) => {
  res.json({ tools: getDb().tools });
});

app.post("/api/tools", (req, res) => {
  const limits = currentEntitlements();
  if (!limits.customTools) {
    res.status(402).json({
      error: "Custom plugin tools require the Pro tier or higher.",
      code: "feature_custom_tools",
      tier: limits.tier
    });
    return;
  }
  const body = req.body ?? {};
  const name = text(body.name, 64);
  const description = text(body.description, 1000);
  if (!TOOL_NAME_RE.test(name)) {
    res.status(400).json({ error: "Tool name must start with a letter and use only letters, digits, _ or -." });
    return;
  }
  if (reservedToolName(name)) {
    res.status(409).json({ error: `"${name}" is a built-in tool name.` });
    return;
  }
  if (getDb().tools.some((tool) => tool.name === name)) {
    res.status(409).json({ error: `A custom tool named "${name}" already exists.` });
    return;
  }
  if (!description) {
    res.status(400).json({ error: "Describe what the tool does so the LLM knows when to call it." });
    return;
  }
  const now = Date.now();
  const tool: Tool = {
    id: randomId("tool"),
    name,
    label: text(body.label, 80) || name,
    description,
    risk: text(body.risk, 400) || `Custom plugin tool: ${description}`,
    params: parseToolParams(body.params),
    enabled: bool(body.enabled, true),
    createdAt: now,
    updatedAt: now
  };
  mutate((db) => {
    db.tools.push(tool);
  });
  broadcast("tool_created", { tool });
  res.status(201).json({ tool });
});

app.patch("/api/tools/:id", (req, res) => {
  const tool = getDb().tools.find((item) => item.id === req.params.id);
  if (!tool) {
    res.status(404).json({ error: "Tool not found." });
    return;
  }
  const body = req.body ?? {};
  if (body.name !== undefined) {
    const name = text(body.name, 64);
    if (!TOOL_NAME_RE.test(name)) {
      res.status(400).json({ error: "Tool name must start with a letter and use only letters, digits, _ or -." });
      return;
    }
    if (reservedToolName(name)) {
      res.status(409).json({ error: `"${name}" is a built-in tool name.` });
      return;
    }
    if (getDb().tools.some((other) => other.id !== tool.id && other.name === name)) {
      res.status(409).json({ error: `A custom tool named "${name}" already exists.` });
      return;
    }
    tool.name = name;
  }
  if (typeof body.label === "string") tool.label = text(body.label, 80) || tool.name;
  if (typeof body.description === "string") {
    const description = text(body.description, 1000);
    if (!description) {
      res.status(400).json({ error: "Describe what the tool does so the LLM knows when to call it." });
      return;
    }
    tool.description = description;
  }
  if (typeof body.risk === "string") {
    tool.risk = text(body.risk, 400) || `Custom plugin tool: ${tool.description}`;
  }
  if (body.params !== undefined) tool.params = parseToolParams(body.params);
  if (body.enabled !== undefined) tool.enabled = bool(body.enabled, tool.enabled);
  tool.updatedAt = Date.now();
  saveDatabase();
  broadcast("tool_updated", { tool });
  res.json({ tool });
});

app.delete("/api/tools/:id", (req, res) => {
  const before = getDb().tools.length;
  mutate((db) => {
    db.tools = db.tools.filter((tool) => tool.id !== req.params.id);
  });
  if (getDb().tools.length === before) {
    res.status(404).json({ error: "Tool not found." });
    return;
  }
  broadcast("tool_deleted", { toolId: req.params.id });
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* License                                                             */
/* ------------------------------------------------------------------ */

const TIERS = ["free", "pro", "team", "enterprise"] as const;

function licensePayload(): {
  license: ReturnType<typeof currentLicense>;
  entitlements: ReturnType<typeof currentEntitlements>;
  usage: ReturnType<typeof usageSummary>;
  tiers: ReturnType<typeof entitlementsFor>[];
  checkout: { paymentLink: string; configured: boolean };
} {
  const workspaces = listWorkspaces().length;
  return {
    license: currentLicense(),
    entitlements: currentEntitlements(),
    usage: usageSummary(workspaces),
    tiers: TIERS.map((tier) => entitlementsFor(tier)),
    checkout: { paymentLink: paymentLink(), configured: stripeConfigured() || polarConfigured() }
  };
}

app.get("/checkout/success", async (req, res) => {
  const checkoutId = typeof req.query.checkout_id === "string" ? req.query.checkout_id : "";
  const sessionId = typeof req.query.session_id === "string" ? req.query.session_id : "";
  const result = checkoutId
    ? await issueKeyForPolarCheckout(checkoutId)
    : sessionId
      ? await issueKeyForSession(sessionId)
      : { ok: false, reason: "Missing checkout id. Open this page from your purchase confirmation link." };
  res.status(result.ok ? 200 : 400).type("html").send(checkoutPage(result));
});

app.post("/api/checkout-link/success-url", async (req, res) => {
  const { linkId, successUrl } = req.body ?? {};
  if (!linkId || !successUrl) {
    res.status(400).json({ error: "linkId and successUrl are required." });
    return;
  }
  const result = await updatePolarCheckoutLinkSuccessUrl(linkId, successUrl);
  res.status(result.ok ? 200 : 400).json(result);
});

app.get("/api/checkout-links", async (_req, res) => {
  const token = process.env.POLAR_ACCESS_TOKEN;
  if (!token) {
    res.status(400).json({ error: "Polar is not configured on this deployment." });
    return;
  }
  const base = (process.env.POLAR_API_BASE || "https://api.polar.sh").replace(/\/+$/, "");
  try {
    const response = await fetch(`${base}/v1/checkout-links?limit=100`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }
    });
    if (!response.ok) {
      const text = await response.text();
      res.status(response.status).json({ error: `Polar returned ${response.status}: ${text.slice(0, 200)}` });
      return;
    }
    const data = (await response.json()) as { items?: Array<{ id: string; label?: string; status?: string; success_url?: string }> };
    const items = data.items ?? [];
    res.json({ items: items.map((it) => ({ id: it.id, label: it.label, status: it.status, success_url: it.success_url })) });
  } catch {
    res.status(500).json({ error: "Polar could not be reached." });
  }
});

app.get("/api/license", (_req, res) => {
  res.json(licensePayload());
});

app.post("/api/license", (req, res) => {
  const key = text(req.body?.key, 4000);
  if (!key) {
    res.status(400).json({ error: "Paste a license key first." });
    return;
  }
  const status = verifyLicenseKey(key);
  if (!status.valid) {
    res.status(400).json({ error: status.reason ?? "That license key is not valid." });
    return;
  }
  saveLicenseKey(key);
  broadcast("license_updated", { tier: status.tier });
  res.json(licensePayload());
});

app.delete("/api/license", (_req, res) => {
  clearLicenseKey();
  broadcast("license_updated", { tier: "free" });
  res.json(licensePayload());
});

/* ------------------------------------------------------------------ */
/* Observability                                                      */
/* ------------------------------------------------------------------ */

app.get("/api/observability/audit", (req, res) => {
  const db = getDb();
  const { limit = 100 } = req.query;
  const limitNum = Number(limit);
  res.json({
    audit: db.audit
      .slice()
      .sort((a, b) => b.at - a.at)
      .slice(0, limitNum),
    total: db.audit.length
  });
});

app.get("/api/observability/stats", (req, res) => {
  const db = getDb();
  const totalTools = db.tools?.length ?? 0;
  const enabledTools = db.tools?.filter((t) => t.enabled).length ?? 0;
  const totalBots = db.bots?.length ?? 0;
  const totalRooms = db.rooms?.length ?? 0;
  const totalProviders = db.providers?.length ?? 0;
  const totalSchedules = db.schedules?.length ?? 0;
  const auditCount = db.audit?.length ?? 0;
  const recentAudit = db.audit
    .slice()
    .sort((a, b) => b.at - a.at)
    .slice(0, 20);
  res.json({
    totalTools,
    enabledTools,
    totalBots,
    totalRooms,
    totalProviders,
    totalSchedules,
    auditCount,
    recentAudit
  });
});

/* ------------------------------------------------------------------ */
/* MCP servers                                                        */
/* ------------------------------------------------------------------ */

app.get("/api/mcp/servers", (_req, res) => {
  res.json({ servers: getDb().mcpServers });
});

app.post("/api/mcp/servers", (req, res) => {
  const name = text(req.body?.name, 60);
  const command = text(req.body?.command, 300);
  if (!name || !command) {
    res.status(400).json({ error: "An MCP server needs a name and a command." });
    return;
  }
  const db = getDb();
  const base = slugify(name);
  let slug = base;
  let n = 2;
  while (db.mcpServers.some((server) => server.slug === slug)) {
    slug = `${base}-${n}`;
    n += 1;
  }
  const server: McpServer = {
    id: randomId("mcp"),
    name,
    slug,
    command,
    args: normaliseArgs(req.body?.args),
    enabled: bool(req.body?.enabled, true),
    createdAt: Date.now()
  };
  mutate((database) => {
    database.mcpServers.push(server);
  });
  clearMcpCache();
  broadcast("mcp_created", { server });
  res.status(201).json({ server });
});

app.patch("/api/mcp/servers/:id", (req, res) => {
  const server = getDb().mcpServers.find((item) => item.id === req.params.id);
  if (!server) {
    res.status(404).json({ error: "MCP server not found." });
    return;
  }
  const body = req.body ?? {};
  const previousSignature = mcpSignature(server);
  if (typeof body.name === "string") server.name = text(body.name, 60) || server.name;
  if (typeof body.command === "string") server.command = text(body.command, 300) || server.command;
  if (body.args !== undefined) server.args = normaliseArgs(body.args);
  if (body.enabled !== undefined) server.enabled = bool(body.enabled, server.enabled);
  // Any change to what would be launched invalidates prior consent.
  if (mcpSignature(server) !== previousSignature) {
    server.approvedSignature = undefined;
    server.approvedAt = undefined;
    server.rejectedSignature = undefined;
  }
  saveDatabase();
  clearMcpCache(server.id);
  broadcast("mcp_updated", { server });
  res.json({ server });
});

app.post("/api/mcp/servers/:id/approval", (req, res) => {
  const server = getDb().mcpServers.find((item) => item.id === req.params.id);
  if (!server) {
    res.status(404).json({ error: "MCP server not found." });
    return;
  }
  const approved = req.body?.approved;
  if (typeof approved !== "boolean") {
    res.status(400).json({ error: "approved must be true or false." });
    return;
  }
  const signature = mcpSignature(server);
  if (approved) {
    server.approvedSignature = signature;
    server.approvedAt = Date.now();
    server.rejectedSignature = undefined;
  } else {
    server.approvedSignature = undefined;
    server.approvedAt = undefined;
    server.rejectedSignature = signature;
  }
  saveDatabase();
  clearMcpCache(server.id);
  broadcast("mcp_updated", { server });
  res.json({ server });
});

app.delete("/api/mcp/servers/:id", (req, res) => {
  const before = getDb().mcpServers.length;
  mutate((db) => {
    db.mcpServers = db.mcpServers.filter((server) => server.id !== req.params.id);
  });
  clearMcpCache(req.params.id);
  if (getDb().mcpServers.length === before) {
    res.status(404).json({ error: "MCP server not found." });
    return;
  }
  broadcast("mcp_deleted", { serverId: req.params.id });
  res.json({ ok: true });
});

app.get("/api/mcp/servers/:id/tools", async (req, res) => {
  const server = getDb().mcpServers.find((item) => item.id === req.params.id);
  if (!server) {
    res.status(404).json({ error: "MCP server not found." });
    return;
  }
  try {
    const tools = await discoverMcpTools(server, req.query.force === "1");
    res.json({ ok: true, tools });
  } catch (error) {
    res.status(200).json({
      ok: false,
      tools: [],
      error: error instanceof Error ? error.message : String(error)
    });
  }
});

app.get("/api/mcp/health", async (_req, res) => {
  const servers = getDb().mcpServers.filter((server) => server.enabled);
  const results = await Promise.all(
    servers.map(async (server) => {
      try {
        const tools = await discoverMcpTools(server);
        return { id: server.id, name: server.name, ok: true, toolCount: tools.length };
      } catch (error) {
        return {
          id: server.id,
          name: server.name,
          ok: false,
          toolCount: 0,
          error: error instanceof Error ? error.message : String(error)
        };
      }
    })
  );
  res.json({ servers: results });
});

/* ------------------------------------------------------------------ */
/* Connectors                                                         */
/* ------------------------------------------------------------------ */

app.get("/api/connectors", (_req, res) => {
  res.json({ connectors: getDb().connectors.map(maskConnector) });
});

app.post("/api/connectors", (req, res) => {
  const name = text(req.body?.name, 60);
  const baseUrl = text(req.body?.baseUrl, 500);
  if (!name) {
    res.status(400).json({ error: "Give the connector a name." });
    return;
  }
  if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) {
    res.status(400).json({ error: "The connector needs an http(s) base URL." });
    return;
  }
  const now = Date.now();
  const connector: Connector = {
    id: randomId("connector"),
    name,
    kind: connectorKind(req.body?.kind),
    baseUrl: baseUrl.replace(/\/+$/, ""),
    authType: connectorAuth(req.body?.authType),
    token: text(req.body?.token, 2000),
    headerName: text(req.body?.headerName, 80) || undefined,
    enabled: bool(req.body?.enabled, true),
    createdAt: now,
    updatedAt: now
  };
  mutate((db) => {
    db.connectors.push(connector);
  });
  broadcast("connector_created", { connector: maskConnector(connector) });
  res.status(201).json({ connector: maskConnector(connector) });
});

app.patch("/api/connectors/:id", (req, res) => {
  const connector = getDb().connectors.find((item) => item.id === req.params.id);
  if (!connector) {
    res.status(404).json({ error: "Connector not found." });
    return;
  }
  const body = req.body ?? {};
  if (typeof body.name === "string") connector.name = text(body.name, 60) || connector.name;
  if (typeof body.baseUrl === "string" && body.baseUrl.trim()) {
    const url = text(body.baseUrl, 500);
    if (!/^https?:\/\//i.test(url)) {
      res.status(400).json({ error: "The base URL must start with http:// or https://." });
      return;
    }
    connector.baseUrl = url.replace(/\/+$/, "");
  }
  if (body.kind !== undefined) connector.kind = connectorKind(body.kind);
  if (body.authType !== undefined) connector.authType = connectorAuth(body.authType);
  if (typeof body.token === "string" && !body.token.startsWith("••••")) {
    connector.token = text(body.token, 2000);
  }
  if (typeof body.headerName === "string") connector.headerName = text(body.headerName, 80) || undefined;
  if (body.enabled !== undefined) connector.enabled = bool(body.enabled, connector.enabled);
  connector.updatedAt = Date.now();
  saveDatabase();
  broadcast("connector_updated", { connector: maskConnector(connector) });
  res.json({ connector: maskConnector(connector) });
});

app.delete("/api/connectors/:id", (req, res) => {
  const before = getDb().connectors.length;
  mutate((db) => {
    db.connectors = db.connectors.filter((connector) => connector.id !== req.params.id);
  });
  if (getDb().connectors.length === before) {
    res.status(404).json({ error: "Connector not found." });
    return;
  }
  broadcast("connector_deleted", { connectorId: req.params.id });
  res.json({ ok: true });
});

app.post("/api/connectors/:id/test", async (req, res) => {
  const connector = getDb().connectors.find((item) => item.id === req.params.id);
  if (!connector) {
    res.status(404).json({ error: "Connector not found." });
    return;
  }
  const result = await testConnector(connector);
  res.json(result);
});

/* ------------------------------------------------------------------ */
/* Schedules                                                          */
/* ------------------------------------------------------------------ */

app.get("/api/schedules", (_req, res) => {
  res.json({ schedules: listSchedules() });
});

app.post("/api/schedules", (req, res) => {
  const body = req.body ?? {};
  const name = text(body?.name, 60);
  const cron = typeof body?.cron === "string" ? body.cron.trim() : "";
  const conversationId = typeof body?.conversationId === "string" ? body.conversationId : "";
  const prompt = text(body?.prompt, 5_000);
  const enabled = body?.enabled ?? true;

  if (!name) {
    res.status(400).json({ error: "Give the schedule a name." });
    return;
  }
  if (!cron) {
    res.status(400).json({ error: "A cron expression is required." });
    return;
  }
  if (!nextCronTime(cron, new Date())) {
    res.status(400).json({ error: "That cron expression could not be parsed." });
    return;
  }
  const [kind, target] = conversationId.split(":");
  if (kind === "dm" && !getBot(target)) {
    res.status(400).json({ error: "That bot does not exist." });
    return;
  }
  if (kind === "room" && !getRoom(target)) {
    res.status(400).json({ error: "That room does not exist." });
    return;
  }
  if (kind !== "dm" && kind !== "room") {
    res.status(400).json({ error: "Unknown conversation." });
    return;
  }
  if (!prompt) {
    res.status(400).json({ error: "Write a message for the schedule to send." });
    return;
  }

  const now = Date.now();
  const schedule: Schedule = {
    id: randomId("schedule"),
    name,
    cron,
    conversationId,
    prompt,
    enabled: Boolean(enabled),
    nextRunAt: nextCronTime(cron, new Date(now))!.getTime(),
    createdAt: now,
    updatedAt: now
  };
  saveSchedule(schedule);
  broadcast("schedule_created", { schedule });
  res.status(201).json({ schedule });
});

app.patch("/api/schedules/:id", (req, res) => {
  const schedule = getSchedule(req.params.id);
  if (!schedule) {
    res.status(404).json({ error: "Schedule not found." });
    return;
  }
  const body = req.body ?? {};
  if (typeof body.name === "string") {
    const name = text(body.name, 60);
    if (!name) {
      res.status(400).json({ error: "The schedule needs a name." });
      return;
    }
    schedule.name = name;
  }
  if (typeof body.cron === "string") {
    const cron = body.cron.trim();
    const next = nextCronTime(cron, new Date());
    if (!next) {
      res.status(400).json({ error: "That cron expression could not be parsed." });
      return;
    }
    schedule.cron = cron;
    schedule.nextRunAt = next.getTime();
  }
  if (typeof body.conversationId === "string") {
    const [kind, target] = body.conversationId.split(":");
    if (kind === "dm" && !getBot(target)) {
      res.status(400).json({ error: "That bot does not exist." });
      return;
    }
    if (kind === "room" && !getRoom(target)) {
      res.status(400).json({ error: "That room does not exist." });
      return;
    }
    if (kind !== "dm" && kind !== "room") {
      res.status(400).json({ error: "Unknown conversation." });
      return;
    }
    schedule.conversationId = body.conversationId;
  }
  if (typeof body.prompt === "string") schedule.prompt = text(body.prompt, 5_000);
  if (body.enabled !== undefined) schedule.enabled = Boolean(body.enabled);
  if (!schedule.enabled && typeof body.cron !== "string") {
    // Recompute next run even when toggling off, so it's ready when re-enabled.
    schedule.nextRunAt = nextCronTime(schedule.cron, new Date())?.getTime() ?? Date.now();
  }
  schedule.updatedAt = Date.now();
  saveSchedule(schedule);
  broadcast("schedule_updated", { schedule });
  res.json({ schedule });
});

app.delete("/api/schedules/:id", (req, res) => {
  const before = getDb().schedules.length;
  const removed = removeSchedule(req.params.id);
  if (!removed) {
    res.status(404).json({ error: "Schedule not found." });
    return;
  }
  if (getDb().schedules.length === before) {
    res.status(404).json({ error: "Schedule not found." });
    return;
  }
  broadcast("schedule_deleted", { scheduleId: req.params.id });
  res.json({ ok: true });
});

app.post("/api/schedules/:id/run", (req, res) => {
  const schedule = getSchedule(req.params.id);
  if (!schedule) {
    res.status(404).json({ error: "Schedule not found." });
    return;
  }
  try {
    sendUserMessage(schedule.conversationId, schedule.prompt);
    touchSchedule(schedule.id, nextCronTime(schedule.cron, new Date())?.getTime() ?? Date.now() + RUN_INTERVAL_MS, Date.now());
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : "Could not run the schedule." });
  }
});

/* ------------------------------------------------------------------ */
/* Audit, backup & ordering                                           */
/* ------------------------------------------------------------------ */

app.get("/api/audit", (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 30));
  const entries = [...getDb().audit].sort((a, b) => b.at - a.at).slice(0, limit);
  res.json({ entries });
});

function buildBackupBundle(): Record<string, unknown> {
  const db = getDb();
  const botFiles: Record<string, { agents: string; memory: string }> = {};
  for (const bot of db.bots) {
    botFiles[bot.id] = { agents: readBotFile(bot, "agents"), memory: readBotFile(bot, "memory") };
  }
  const roomFiles: Record<string, string> = {};
  for (const room of db.rooms) roomFiles[room.id] = readRoomNotes(room);
  return { app: "KRL BOTS", version: VERSION, exportedAt: Date.now(), database: db, botFiles, roomFiles };
}

/** A backup holds every secret: never serve it on a non-local bind without a token. */
function refuseBackup(res: Response): boolean {
  if (isLocalBind(HOST) || ACCESS_TOKEN) return false;
  res.status(403).json({ error: "Backups are disabled on a non-local bind without KRL_BOTS_TOKEN." });
  return true;
}

app.get("/api/backup", (_req, res) => {
  if (refuseBackup(res)) return;
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="krl-bots-backup-${new Date().toISOString().slice(0, 10)}.json"`
  );
  res.json(buildBackupBundle());
});

app.post("/api/backup", (req, res) => {
  if (refuseBackup(res)) return;
  const passphrase = typeof req.body?.passphrase === "string" ? req.body.passphrase : "";
  res.setHeader("Cache-Control", "no-store");
  const bundle = buildBackupBundle();
  res.json(passphrase.trim() ? encryptBackup(bundle, passphrase) : bundle);
});

app.post("/api/backup/restore", (req, res) => {
  const passphrase = typeof req.body?.passphrase === "string" ? req.body.passphrase : "";
  let bundle = (req.body?.bundle ?? req.body) as
    | {
        database?: unknown;
        botFiles?: Record<string, { agents?: string; memory?: string }>;
        roomFiles?: Record<string, string>;
      }
    | undefined;
  if (bundle && typeof bundle === "object" && isEncryptedBackup(bundle)) {
    try {
      bundle = decryptBackup(bundle, passphrase) as typeof bundle;
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : "Could not decrypt the backup." });
      return;
    }
  }
  const data = bundle?.database as Record<string, unknown> | undefined;
  const problem = validateBackup(data);
  if (problem || !data) {
    res.status(400).json({ error: problem ?? "That does not look like a KRL BOTS backup file." });
    return;
  }
  mutate((db) => {
    db.providers = Array.isArray(data.providers) ? (data.providers as typeof db.providers) : [];
    db.bots = data.bots as typeof db.bots;
    db.rooms = Array.isArray(data.rooms) ? (data.rooms as typeof db.rooms) : [];
    db.messages = data.messages as typeof db.messages;
    db.mcpServers = Array.isArray(data.mcpServers)
      ? (data.mcpServers as typeof db.mcpServers).map((server) => ({
          ...server,
          // Restored servers must not inherit trust from the backup file.
          approvedSignature: undefined,
          approvedAt: undefined,
          rejectedSignature: undefined
        }))
      : [];
    db.connectors = Array.isArray(data.connectors) ? (data.connectors as typeof db.connectors) : [];
    db.summaries =
      data.summaries && typeof data.summaries === "object"
        ? (data.summaries as typeof db.summaries)
        : {};
    db.audit = Array.isArray(data.audit) ? (data.audit as typeof db.audit).slice(-300) : [];
  });
  for (const bot of getDb().bots) {
    ensureBotFiles(bot);
    const files = bundle?.botFiles?.[bot.id];
    if (files) {
      if (typeof files.agents === "string") writeBotFile(bot, "agents", files.agents);
      if (typeof files.memory === "string") writeBotFile(bot, "memory", files.memory);
    }
  }
  for (const room of getDb().rooms) {
    ensureRoomFiles(room);
    const notes = bundle?.roomFiles?.[room.id];
    if (typeof notes === "string") writeRoomNotes(room, notes);
  }
  broadcast("workspace_restored", {});
  res.json({ ok: true, bots: getDb().bots.length, messages: getDb().messages.length });
});

app.post("/api/workspace/reorder", (req, res) => {
  const botIds = Array.isArray(req.body?.bots) ? req.body.bots.map((item: unknown) => String(item)) : null;
  const roomIds = Array.isArray(req.body?.rooms) ? req.body.rooms.map((item: unknown) => String(item)) : null;
  mutate((db) => {
    if (botIds) {
      botIds.forEach((id: string, index: number) => {
        const bot = db.bots.find((item) => item.id === id);
        if (bot) bot.order = index;
      });
    }
    if (roomIds) {
      roomIds.forEach((id: string, index: number) => {
        const room = db.rooms.find((item) => item.id === id);
        if (room) room.order = index;
      });
    }
  });
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* Static app                                                         */
/* ------------------------------------------------------------------ */

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API route not found." });
});

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error("[krl-bots] request error:", error);
  if (res.headersSent) return;
  const status =
    error && typeof error === "object" && typeof (error as { status?: unknown }).status === "number"
      ? (error as { status: number }).status
      : 500;
  res.status(status).json({ error: error instanceof Error ? error.message : "Unexpected server error." });
});

async function start(): Promise<void> {
  if (isProd) {
    const indexHtml = path.join(DIST_DIR, "index.html");
    if (!fs.existsSync(indexHtml)) {
      console.warn("[krl-bots] dist/ is missing. Run `npm run build` first.");
    }
    app.use(express.static(DIST_DIR, { index: false, maxAge: "1h" }));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api/")) {
        next();
        return;
      }
      if (!fs.existsSync(indexHtml)) {
        res.status(500).send("The client build is missing. Run `npm run build` first.");
        return;
      }
      res.sendFile(indexHtml);
    });
  } else {
    const { createServer } = await import("vite");
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  }

  const server = app.listen(PORT, HOST, () => {
    console.log("");
    console.log(`  KRL BOTS ${VERSION} is running`);
    console.log(`  → http://localhost:${PORT}`);
    console.log(`  → data: ${DATA_DIR}`);
    console.log(`  → sandbox: ${WORKSPACE_DIR}`);
    console.log(`  → mode: ${isProd ? "production" : "development"}`);
    console.log("");
    startScheduler();
  });

  server.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE") {
      stopScheduler();
      console.error(`\n  Port ${PORT} is already in use. Stop the other process or run with PORT=3001.\n`);
      process.exit(1);
    }
    stopScheduler();
    console.error("[krl-bots] server error:", error);
    process.exit(1);
  });
}

void start().catch((error) => {
  console.error("[krl-bots] failed to start:", error);
  process.exit(1);
});
