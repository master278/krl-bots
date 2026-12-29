import fs from "node:fs";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import type {
  AuditEntry,
  Bot,
  Connector,
  ConversationSummary,
  Database,
  InstalledProduct,
  MarketplaceCommission,
  MarketplacePayout,
  MarketplaceProduct,
  MarketplacePurchase,
  MarketplacePurchaseReview,
  McpServer,
  Message,
  Provider,
  Room,
  Schedule,
  SellerProfile,
  Tool,
  User,
  Workspace
} from "./types";
import { DB_PATH, LEGACY_SQLITE_PATH, SQLITE_PATH, ensureDataDirs } from "./paths";
import { ensureBotFiles } from "./memory";
import { createSeedDatabase, extraPresetProviders } from "./seed";
import { mcpSignature } from "./mcp";

/* ------------------------------------------------------------------ */
/* Persistence: SQLite when the runtime supports node:sqlite,           */
/* otherwise the original JSON file store.                              */
/* ------------------------------------------------------------------ */

interface SqliteStatement {
  run(...params: unknown[]): unknown;
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

const require = createRequire(import.meta.url);

function openSqliteAt(pathname: string): SqliteDatabase | null {
  let mod: { DatabaseSync: new (path: string) => SqliteDatabase };
  try {
    mod = require("node:sqlite") as { DatabaseSync: new (path: string) => SqliteDatabase };
  } catch {
    // The runtime does not ship node:sqlite; the JSON store is used instead.
    return null;
  }
  const db = new mod.DatabaseSync(pathname);
  activeSqlitePath = pathname;
  try {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS items (
        collection TEXT NOT NULL,
        id TEXT NOT NULL,
        data TEXT NOT NULL,
        PRIMARY KEY (collection, id)
      );
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages (conversation_id, created_at);
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      -- Marketplace tables
      CREATE TABLE IF NOT EXISTS marketplace_products (
        id TEXT NOT NULL,
        seller_id TEXT NOT NULL,
        seller_name TEXT,
        category TEXT,
        name TEXT,
        description TEXT,
        price_cents INTEGER NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        version TEXT NOT NULL DEFAULT '1.0.0',
        status TEXT NOT NULL DEFAULT 'pending',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (id)
      );
      CREATE INDEX IF NOT EXISTS idx_marketplace_products_seller_id ON marketplace_products (seller_id);
      CREATE INDEX IF NOT EXISTS idx_marketplace_products_status ON marketplace_products (status);
      CREATE TABLE IF NOT EXISTS marketplace_purchases (
        id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        buyer_id TEXT NOT NULL,
        seller_id TEXT NOT NULL,
        price_cents INTEGER NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        commission_rate INTEGER NOT NULL,
        commission_cents INTEGER NOT NULL,
        seller_net_cents INTEGER NOT NULL,
        checkout_session_id TEXT UNIQUE,
        payment_status TEXT NOT NULL DEFAULT 'pending',
        metadata TEXT,
        created_at INTEGER NOT NULL,
        completed_at INTEGER,
        refunded_at INTEGER,
        refund_reason TEXT,
        PRIMARY KEY (id)
      );
      CREATE INDEX IF NOT EXISTS idx_marketplace_purchases_buyer_seller ON marketplace_purchases (buyer_id, seller_id);
      CREATE INDEX IF NOT EXISTS idx_marketplace_purchases_checkout ON marketplace_purchases (checkout_session_id);
      CREATE TABLE IF NOT EXISTS marketplace_commissions (
        id TEXT NOT NULL,
        purchase_id TEXT NOT NULL UNIQUE,
        seller_id TEXT NOT NULL,
        gross_cents INTEGER NOT NULL,
        commission_rate INTEGER NOT NULL,
        commission_cents INTEGER NOT NULL,
        seller_net_cents INTEGER NOT NULL,
        payment_processor_fee_cents INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending',
        paid_at INTEGER,
        payout_id TEXT,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (id)
      );
      CREATE INDEX IF NOT EXISTS idx_marketplace_commissions_seller_status ON marketplace_commissions (seller_id, status);
      CREATE TABLE IF NOT EXISTS marketplace_payouts (
        id TEXT NOT NULL,
        seller_id TEXT NOT NULL,
        amount_cents INTEGER NOT NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        status TEXT NOT NULL DEFAULT 'pending',
        payment_reference TEXT,
        requested_at INTEGER NOT NULL,
        approved_at INTEGER,
        approved_by TEXT,
        paid_at INTEGER,
        failure_reason TEXT,
        PRIMARY KEY (id)
      );
      CREATE INDEX IF NOT EXISTS idx_marketplace_payouts_seller_status ON marketplace_payouts (seller_id, status);
      CREATE TABLE IF NOT EXISTS seller_profiles (
        id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        display_name TEXT,
        business_name TEXT,
        business_description TEXT,
        contact_email TEXT,
        country TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        commission_rate INTEGER NOT NULL DEFAULT 20,
        total_sales INTEGER NOT NULL DEFAULT 0,
        gross_revenue_cents INTEGER NOT NULL DEFAULT 0,
        net_earnings_cents INTEGER NOT NULL DEFAULT 0,
        available_balance_cents INTEGER NOT NULL DEFAULT 0,
        pending_balance_cents INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        verified_at INTEGER,
        suspended_at INTEGER,
        suspension_reason TEXT,
        PRIMARY KEY (id)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_seller_profiles_user_id ON seller_profiles (user_id);
      CREATE INDEX IF NOT EXISTS idx_seller_profiles_status ON seller_profiles (status);
      CREATE TABLE IF NOT EXISTS installed_products (
        id TEXT NOT NULL,
        purchase_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        installed_at INTEGER NOT NULL,
        last_used_at INTEGER,
        config TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        uninstall_reason TEXT,
        PRIMARY KEY (id)
      );
      CREATE INDEX IF NOT EXISTS idx_installed_products_purchase_id ON installed_products (purchase_id);
      CREATE TABLE IF NOT EXISTS marketplace_product_reviews (
        id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        purchase_id TEXT UNIQUE,
        reviewer_id TEXT NOT NULL,
        rating INTEGER NOT NULL,
        title TEXT,
        body TEXT,
        is_verified_purchase INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (id)
      );
      CREATE INDEX IF NOT EXISTS idx_marketplace_product_reviews_product_id ON marketplace_product_reviews (product_id);
    `);
  } catch (error) {
    try {
      db.close();
    } catch {
      // already closed
    }
    throw error;
  }
  return db;
}

function openSqlite(): SqliteDatabase | null {
  // Keep existing workspaces working after the rename.
  if (!fs.existsSync(SQLITE_PATH) && fs.existsSync(LEGACY_SQLITE_PATH)) {
    for (const suffix of ["", "-wal", "-shm"]) {
      try {
        fs.renameSync(LEGACY_SQLITE_PATH + suffix, SQLITE_PATH + suffix);
      } catch {
        // The main file may be enough; sqlite recovers from a missing wal.
      }
    }
  }
  // If the legacy file survives the rename (e.g. another process still held it open),
  // keep serving it rather than silently starting from an empty database.
  const dbPath = fs.existsSync(LEGACY_SQLITE_PATH) ? LEGACY_SQLITE_PATH : SQLITE_PATH;

  try {
    return openSqliteAt(dbPath);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`[krl-bots] could not open the workspace database ${dbPath}:`, detail);
    if (/locked|busy/i.test(detail)) {
      // Someone else is using it; do not touch the file.
      return null;
    }
    if (fs.existsSync(dbPath)) {
      const backup = `${dbPath}.corrupt-${Date.now()}`;
      try {
        fs.renameSync(dbPath, backup);
        for (const suffix of ["-wal", "-shm"]) {
          try {
            fs.renameSync(dbPath + suffix, backup + suffix);
          } catch {
            // no such file
          }
        }
        console.error(`[krl-bots] moved the unreadable database to ${backup}`);
      } catch {
        console.error("[krl-bots] could not move the unreadable database aside; using the JSON store.");
        return null;
      }
    }
    try {
      return openSqliteAt(SQLITE_PATH);
    } catch (retryError) {
      console.error("[krl-bots] could not create a fresh database; using the JSON store.", retryError);
      return null;
    }
  }
}

/** Lazily open the SQLite handle once per process; null means use the JSON store. */
function sqliteDb(): SqliteDatabase | null {
  if (_sqlite === undefined) {
    _sqlite = openSqlite();
  }
  return _sqlite;
}

let _sqlite: SqliteDatabase | null | undefined;
let activeSqlitePath: string = SQLITE_PATH;
let database: Database | null = null;

function emptyDatabase(): Database {
  return {
    version: 1,
    providers: [],
    bots: [],
    rooms: [],
    messages: [],
    schedules: [],
    mcpServers: [],
    connectors: [],
    summaries: {},
    audit: [],
    workspaces: [],
    tools: [],
    users: [],
    marketplaceProducts: [],
    marketplacePurchases: [],
    marketplaceProductReviews: [],
    sellerProfiles: [],
    installedProducts: [],
    marketplaceCommissions: [],
    marketplacePayouts: []
  };
}

function loadFromSqlite(db: SqliteDatabase): Database | null {
  const itemRows = db.prepare("SELECT collection, id, data FROM items").all() as Array<{
    collection: string;
    id: string;
    data: string;
  }>;
  const messageRows = db.prepare("SELECT data FROM messages ORDER BY created_at").all() as Array<{ data: string }>;
  if (itemRows.length === 0 && messageRows.length === 0) return null;

  const data = emptyDatabase();
  for (const row of itemRows) {
    try {
      const item = JSON.parse(row.data) as unknown;
      switch (row.collection) {
        case "providers":
          data.providers.push(item as Provider);
          break;
        case "bots":
          data.bots.push(item as Bot);
          break;
        case "rooms":
          data.rooms.push(item as Room);
          break;
        case "mcpServers":
          data.mcpServers.push(item as McpServer);
          break;
        case "connectors":
          data.connectors.push(item as Connector);
          break;
        case "schedules":
          data.schedules.push(item as Schedule);
          break;
        case "summaries":
          data.summaries[row.id] = item as ConversationSummary;
          break;
        case "audit":
          data.audit.push(item as AuditEntry);
          break;
        case "workspaces":
          data.workspaces.push(item as Workspace);
          break;
        case "tools":
          data.tools.push(item as Tool);
          break;
        case "users":
          data.users.push(item as User);
          break;
        case "marketplaceProducts":
          data.marketplaceProducts.push(item as MarketplaceProduct);
          break;
        case "marketplacePurchases":
          data.marketplacePurchases.push(item as MarketplacePurchase);
          break;
        case "marketplaceProductReviews":
          data.marketplaceProductReviews.push(item as MarketplacePurchaseReview);
          break;
        case "sellerProfiles":
          data.sellerProfiles.push(item as SellerProfile);
          break;
        case "installedProducts":
          data.installedProducts.push(item as InstalledProduct);
          break;
        case "marketplaceCommissions":
          data.marketplaceCommissions.push(item as MarketplaceCommission);
          break;
        case "marketplacePayouts":
          data.marketplacePayouts.push(item as MarketplacePayout);
          break;
        default:
          break;
      }
    } catch {
      // Skip an unreadable row rather than losing the whole workspace.
    }
  }
  for (const row of messageRows) {
    try {
      data.messages.push(JSON.parse(row.data) as Message);
    } catch {
      // skip
    }
  }
  const versionRow = db.prepare("SELECT value FROM meta WHERE key = 'version'").get() as
    | { value: string }
    | undefined;
  if (versionRow) data.version = Number(versionRow.value) || 1;
  return data;
}

let persistedItems = new Map<string, string>();
let persistedMessages = new Map<string, string>();

function snapshotItems(data: Database): Map<string, string> {
  const map = new Map<string, string>();
  const add = (collection: string, id: string, value: unknown) => {
    map.set(`${collection}:${id}`, JSON.stringify(value));
  };
  for (const provider of data.providers) add("providers", provider.id, provider);
  for (const bot of data.bots) add("bots", bot.id, bot);
  for (const room of data.rooms) add("rooms", room.id, room);
  for (const server of data.mcpServers) add("mcpServers", server.id, server);
  for (const connector of data.connectors) add("connectors", connector.id, connector);
  for (const schedule of data.schedules) add("schedules", schedule.id, schedule);
  for (const [conversationId, summary] of Object.entries(data.summaries)) add("summaries", conversationId, summary);
  for (const entry of data.audit) add("audit", entry.id, entry);
  for (const ws of data.workspaces) add("workspaces", ws.id, ws);
  for (const ws of data.tools) add("tools", ws.id, ws);
  for (const user of data.users) add("users", user.id, user);
  for (const tool of data.marketplaceProducts) add("marketplaceProducts", tool.id, tool);
  for (const tool of data.marketplacePurchases) add("marketplacePurchases", tool.id, tool);
  for (const tool of data.marketplaceProductReviews) add("marketplaceProductReviews", tool.id, tool);
  for (const tool of data.sellerProfiles) add("sellerProfiles", tool.id, tool);
  for (const tool of data.installedProducts) add("installedProducts", tool.id, tool);
  for (const tool of data.marketplaceCommissions) add("marketplaceCommissions", tool.id, tool);
  for (const tool of data.marketplacePayouts) add("marketplacePayouts", tool.id, tool);
  return map;
}

function snapshotMessages(data: Database): Map<string, string> {
  return new Map(data.messages.map((message) => [message.id, JSON.stringify(message)]));
}

function splitItemKey(key: string): { collection: string; id: string } {
  const index = key.indexOf(":");
  return { collection: key.slice(0, index), id: key.slice(index + 1) };
}

function saveToSqlite(db: SqliteDatabase, data: Database): void {
  const items = snapshotItems(data);
  const messages = snapshotMessages(data);
  const upsertItem = db.prepare("INSERT OR REPLACE INTO items (collection, id, data) VALUES (?, ?, ?)");
  const deleteItem = db.prepare("DELETE FROM items WHERE collection = ? AND id = ?");
  const upsertMessage = db.prepare(
    "INSERT OR REPLACE INTO messages (id, conversation_id, created_at, data) VALUES (?, ?, ?, ?)"
  );
  const deleteMessage = db.prepare("DELETE FROM messages WHERE id = ?");
  const saveVersion = db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('version', ?)");
  const messageById = new Map(data.messages.map((message) => [message.id, message]));

  db.exec("BEGIN");
  try {
    saveVersion.run(String(data.version ?? 1));
    for (const [key, value] of items) {
      if (persistedItems.get(key) === value) continue;
      const { collection, id } = splitItemKey(key);
      upsertItem.run(collection, id, value);
    }
    for (const key of persistedItems.keys()) {
      if (items.has(key)) continue;
      const { collection, id } = splitItemKey(key);
      deleteItem.run(collection, id);
    }
    for (const [id, value] of messages) {
      if (persistedMessages.get(id) === value) continue;
      const message = messageById.get(id);
      if (!message) continue;
      upsertMessage.run(message.id, message.conversationId, message.createdAt, value);
    }
    for (const id of persistedMessages.keys()) {
      if (!messages.has(id)) deleteMessage.run(id);
    }
    db.exec("COMMIT");
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignore
    }
    throw error;
  }
  persistedItems = items;
  persistedMessages = messages;
}

function loadFromJson(): Database | null {
  if (!fs.existsSync(DB_PATH)) return null;
  try {
    const raw = fs.readFileSync(DB_PATH, "utf8");
    return JSON.parse(raw) as Database;
  } catch (error) {
    const backup = `${DB_PATH}.corrupt-${Date.now()}`;
    try {
      fs.renameSync(DB_PATH, backup);
      console.error(`[krl-bots] data/db.json could not be read; backed it up to ${backup}`);
    } catch {
      console.error("[krl-bots] data/db.json could not be read and could not be backed up.", error);
    }
    return null;
  }
}

function saveToJson(data: Database): void {
  const tmp = `${DB_PATH}.tmp`;
  const json = JSON.stringify(data, null, 2);
  try {
    fs.writeFileSync(tmp, json, "utf8");
    fs.renameSync(tmp, DB_PATH);
  } catch {
    fs.writeFileSync(DB_PATH, json, "utf8");
    try {
      fs.unlinkSync(tmp);
    } catch {
      // ignore
    }
  }
}

/* ------------------------------------------------------------------ */
/* Normalisation                                                       */
/* ------------------------------------------------------------------ */

function normalise(db: Database): Database {
  const fallbackProvider = db.providers?.[0]?.id ?? "demo";
  db.version = db.version || 1;
  db.providers = (Array.isArray(db.providers) ? db.providers : []).map((provider) => ({
    ...provider,
    models: Array.isArray(provider.models)
      ? provider.models.map((model) => (model === "grok-demo" ? "krl-demo" : model))
      : []
  }));
  db.bots = (Array.isArray(db.bots) ? db.bots : []).map((bot) => ({
    ...bot,
    emoji: bot.emoji || "🤖",
    accent: bot.accent || "#c8f85a",
    role: bot.role || "Assistant",
    systemPrompt: bot.systemPrompt || "",
    providerId: bot.providerId || fallbackProvider,
    model: bot.model === "grok-demo" ? "krl-demo" : bot.model || "krl-demo",
    temperature: typeof bot.temperature === "number" ? bot.temperature : 0.7,
    toolsEnabled: Boolean(bot.toolsEnabled),
    allowedTools: Array.isArray(bot.allowedTools)
      ? bot.allowedTools.filter((name): name is string => typeof name === "string").slice(0, 80)
      : bot.allowedTools === null
        ? null
        : undefined,
    pinned: Boolean(bot.pinned),
    order: typeof bot.order === "number" ? bot.order : undefined
  }));
  db.rooms = (Array.isArray(db.rooms) ? db.rooms : []).map((room) => ({
    ...room,
    emoji: room.emoji || "💬",
    description: room.description || "",
    memberIds: Array.isArray(room.memberIds) ? room.memberIds : [],
    autoRespond: Boolean(room.autoRespond),
    pinned: Boolean(room.pinned),
    order: typeof room.order === "number" ? room.order : undefined
  }));
  db.messages = Array.isArray(db.messages) ? db.messages : [];
  db.mcpServers = (Array.isArray(db.mcpServers) ? db.mcpServers : []).map((server) => {
    const signature = mcpSignature(server);
    const approvedSignature = server.approvedSignature === signature ? signature : undefined;
    return {
      ...server,
      args: Array.isArray(server.args) ? server.args.map(String) : [],
      enabled: Boolean(server.enabled),
      approvedSignature,
      approvedAt: approvedSignature ? server.approvedAt : undefined,
      rejectedSignature: server.rejectedSignature === signature ? signature : undefined
    };
  });
  db.connectors = (Array.isArray(db.connectors) ? db.connectors : []).map((connector) => ({
    ...connector,
    token: typeof connector.token === "string" ? connector.token : "",
    enabled: Boolean(connector.enabled)
  }));
  db.schedules = (Array.isArray(db.schedules) ? db.schedules : []).map((schedule) => ({
    ...schedule,
    enabled: Boolean(schedule.enabled),
    nextRunAt: typeof schedule.nextRunAt === "number" ? schedule.nextRunAt : Date.now()
  }));
  db.summaries = db.summaries && typeof db.summaries === "object" ? db.summaries : {};
  db.audit = Array.isArray(db.audit) ? db.audit.slice(-300) : [];
  db.users = (Array.isArray(db.users) ? db.users : []).map((user) => ({
    ...user,
    usedRefreshTokenJtis: Array.isArray(user.usedRefreshTokenJtis) ? user.usedRefreshTokenJtis : [],
    refreshTokenVersion: typeof user.refreshTokenVersion === "number" ? user.refreshTokenVersion : 0
  }));
  db.marketplaceProducts = Array.isArray(db.marketplaceProducts) ? db.marketplaceProducts : [];
  db.marketplacePurchases = Array.isArray(db.marketplacePurchases) ? db.marketplacePurchases : [];
  db.marketplaceProductReviews = Array.isArray(db.marketplaceProductReviews) ? db.marketplaceProductReviews : [];
  db.sellerProfiles = Array.isArray(db.sellerProfiles) ? db.sellerProfiles : [];
  db.installedProducts = Array.isArray(db.installedProducts) ? db.installedProducts : [];
  db.marketplaceCommissions = Array.isArray(db.marketplaceCommissions) ? db.marketplaceCommissions : [];
  db.marketplacePayouts = Array.isArray(db.marketplacePayouts) ? db.marketplacePayouts : [];

  // v2: new provider presets (9Router, OmniRouter). Runs once per workspace.
  if ((db.version ?? 1) < 2) {
    const existing = new Set(db.providers.map((provider) => provider.id));
    for (const preset of extraPresetProviders()) {
      if (!existing.has(preset.id)) db.providers.push(preset);
    }
    db.version = 2;
  }
  return db;
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

export function loadDatabase(): Database {
  ensureDataDirs();
  const sqliteHandle = sqliteDb();

  if (sqliteHandle) {
    let fromSqlite: Database | null;
    try {
      fromSqlite = loadFromSqlite(sqliteHandle);
    } catch (error) {
      console.error("[krl-bots] the workspace database could not be read:", error);
      try {
        sqliteHandle.close();
      } catch {
        // already closed
      }
      _sqlite = undefined;
      const backup = `${activeSqlitePath}.corrupt-${Date.now()}`;
      try {
        fs.renameSync(activeSqlitePath, backup);
        for (const suffix of ["-wal", "-shm"]) {
          try {
            fs.renameSync(activeSqlitePath + suffix, backup + suffix);
          } catch {
            // no such file
          }
        }
        console.error(`[krl-bots] moved the unreadable database to ${backup}; continuing with JSON/seed data.`);
      } catch {
        console.error("[krl-bots] could not move the unreadable database aside.");
      }
      fromSqlite = null;
    }
    if (fromSqlite) {
      database = normalise(fromSqlite);
      // Mirror what is already on disk so the boot save only writes real changes.
      persistedItems = snapshotItems(database);
      persistedMessages = snapshotMessages(database);
    } else {
      const fromJson = loadFromJson();
      if (fromJson) {
        database = normalise(fromJson);
        saveToSqlite(sqliteHandle, database);
        try {
          fs.renameSync(DB_PATH, `${DB_PATH}.migrated-${Date.now()}`);
        } catch {
          // The sqlite copy is already written; leaving db.json is harmless.
        }
        console.log("[krl-bots] migrated data/db.json into data/krl-bots.db");
      } else {
        database = createSeedDatabase();
      }
    }
  } else {
    database = normalise(loadFromJson() ?? createSeedDatabase());
  }

  for (const bot of database.bots) ensureBotFiles(bot);
  saveDatabase();
  return database;
}

export function saveDatabase(): void {
  if (!database) return;
  ensureDataDirs();
  const sqliteHandle = sqliteDb();
  if (sqliteHandle) {
    try {
      saveToSqlite(sqliteHandle, database);
      return;
    } catch (error) {
      console.error("[krl-bots] sqlite write failed; falling back to db.json.", error);
    }
  }
  saveToJson(database);
}

export function getDb(): Database {
  if (!database) database = loadDatabase();
  return database;
}

export function reloadDatabase(): Database {
  database = null;
  return loadDatabase();
}

export function mutate<T>(fn: (db: Database) => T): T {
  const db = getDb();
  const result = fn(db);
  saveDatabase();
  return result;
}

export function randomId(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

export function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "bot";
}

export function uniqueBotSlug(db: Database, name: string): string {
  const base = slugify(name);
  let candidate = base;
  let n = 2;
  while (db.bots.some((bot) => bot.slug === candidate)) {
    candidate = `${base}-${n}`;
    n += 1;
  }
  return candidate;
}

export function getBot(id: string | undefined): Bot | undefined {
  if (!id) return undefined;
  return getDb().bots.find((bot) => bot.id === id);
}

export function getRoom(id: string | undefined): Room | undefined {
  if (!id) return undefined;
  return getDb().rooms.find((room) => room.id === id);
}

export function getProvider(id: string | undefined): Provider | undefined {
  if (!id) return undefined;
  return getDb().providers.find((provider) => provider.id === id);
}

export function getMcpServer(id: string | undefined): McpServer | undefined {
  if (!id) return undefined;
  return getDb().mcpServers.find((server) => server.id === id);
}

export function getTool(id: string | undefined): Tool | undefined {
  if (!id) return undefined;
  return getDb().tools.find((tool) => tool.id === id);
}

export function getToolByName(conversationId: string, toolName: string): { message: Message; call: import("./types").ToolCall } | undefined {
  for (const message of getDb().messages) {
    const call = message.toolCalls?.find((item) => item.name === toolName);
    if (call) return { message, call };
  }
  return undefined;
}

export function conversationMessages(conversationId: string, limit = 400): Message[] {
  return getDb()
    .messages.filter((message) => message.conversationId === conversationId)
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(-limit);
}

export function findMessage(messageId: string): Message | undefined {
  return getDb().messages.find((message) => message.id === messageId);
}

export function findToolCall(toolCallId: string): { message: Message; call: import("./types").ToolCall } | undefined {
  for (const message of getDb().messages) {
    const call = message.toolCalls?.find((item) => item.id === toolCallId);
    if (call) return { message, call };
  }
  return undefined;
}

export function trimConversationMessages(db: Database, conversationId: string): void {
  const sameConversation = db.messages
    .filter((item) => item.conversationId === conversationId)
    .sort((a, b) => a.createdAt - b.createdAt);
  if (sameConversation.length > 1200) {
    const cutoff = sameConversation[sameConversation.length - 1200].createdAt;
    db.messages = db.messages.filter(
      (item) => item.conversationId !== conversationId || item.createdAt >= cutoff
    );
  }
}

export function addMessage(message: Message): Message {
  mutate((db) => {
    db.messages.push(message);
    // Cap each conversation separately so one busy thread cannot erase another chat.
    trimConversationMessages(db, message.conversationId);
  });
  return message;
}

export function deleteConversationMessages(conversationId: string): void {
  mutate((db) => {
    db.messages = db.messages.filter((message) => message.conversationId !== conversationId);
    delete db.summaries[conversationId];
  });
}

export function getConversationSummary(conversationId: string): ConversationSummary | undefined {
  return getDb().summaries[conversationId];
}

export function saveConversationSummary(conversationId: string, summary: ConversationSummary): void {
  mutate((db) => {
    db.summaries[conversationId] = summary;
  });
}

export function recordAudit(entry: AuditEntry): void {
  mutate((db) => {
    db.audit.push(entry);
    if (db.audit.length > 300) db.audit = db.audit.slice(-300);
  });
}

export function conversationExists(conversationId: string): boolean {
  const [kind, id] = conversationId.split(":");
  if (kind === "dm") return Boolean(getBot(id));
  if (kind === "room") return Boolean(getRoom(id));
  return false;
}

export function conversationTitle(conversationId: string): string {
  const [kind, id] = conversationId.split(":");
  if (kind === "dm") {
    const bot = getBot(id);
    return bot ? bot.name : "Direct message";
  }
  if (kind === "room") {
    const room = getRoom(id);
    return room ? room.name : "Room";
  }
  return "Conversation";
}

export function saveBot(bot: Bot): void {
  mutate((db) => {
    const index = db.bots.findIndex((item) => item.id === bot.id);
    if (index >= 0) db.bots[index] = bot;
    else db.bots.push(bot);
  });
}

export function saveRoom(room: Room): void {
  mutate((db) => {
    const index = db.rooms.findIndex((item) => item.id === room.id);
    if (index >= 0) db.rooms[index] = room;
    else db.rooms.push(room);
  });
}

export function saveProvider(provider: Provider): void {
  mutate((db) => {
    const index = db.providers.findIndex((item) => item.id === provider.id);
    if (index >= 0) db.providers[index] = provider;
    else db.providers.push(provider);
  });
}

export function saveMcpServer(server: McpServer): void {
  mutate((db) => {
    const index = db.mcpServers.findIndex((item) => item.id === server.id);
    if (index >= 0) db.mcpServers[index] = server;
    else db.mcpServers.push(server);
  });
}

export function removeMcpServer(id: string): boolean {
  return mutate((db) => {
    const before = db.mcpServers.length;
    db.mcpServers = db.mcpServers.filter((server) => server.id !== id);
    return db.mcpServers.length !== before;
  });
}

export function getSchedule(id: string): Schedule | undefined {
  return getDb().schedules.find((item) => item.id === id);
}

export function saveSchedule(schedule: Schedule): void {
  mutate((db) => {
    const index = db.schedules.findIndex((item) => item.id === schedule.id);
    if (index >= 0) db.schedules[index] = schedule;
    else db.schedules.push(schedule);
  });
}

export function removeSchedule(id: string): boolean {
  return mutate((db) => {
    const before = db.schedules.length;
    db.schedules = db.schedules.filter((item) => item.id !== id);
    return db.schedules.length !== before;
  });
}

export function listSchedules(): Schedule[] {
  return [...getDb().schedules].sort((a, b) => a.nextRunAt - b.nextRunAt);
}

export function getDueSchedules(): Schedule[] {
  const now = Date.now();
  return getDb().schedules.filter((schedule) => schedule.enabled && schedule.nextRunAt <= now);
}

export function touchSchedule(id: string, nextRunAt: number, lastRunAt: number): boolean {
  return mutate((db) => {
    const schedule = db.schedules.find((item) => item.id === id);
    if (!schedule) return false;
    schedule.lastRunAt = lastRunAt;
    schedule.nextRunAt = nextRunAt;
    schedule.updatedAt = lastRunAt;
    return true;
  });
}

export function dataSummary(): Record<string, number> {
  const db = getDb();
  return {
    bots: db.bots.length,
    rooms: db.rooms.length,
    providers: db.providers.length,
    mcpServers: db.mcpServers.length,
    connectors: db.connectors.length,
    messages: db.messages.length,
    tools: db.tools.length
  };
}

export function storageKind(): string {
  return sqliteDb() ? "sqlite" : "json";
}