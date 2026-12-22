import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
  timingSafeEqual
} from "node:crypto";

const KDF = { name: "scrypt", N: 16384, r: 8, p: 1, keyLength: 32 } as const;

export interface EncryptedBackup {
  app: string;
  format: "krl-bots-backup";
  encrypted: true;
  version: number;
  createdAt: number;
  kdf: { name: string; salt: string; N: number; r: number; p: number };
  cipher: { name: string; iv: string; tag: string };
  payload: string;
}

export function isEncryptedBackup(value: unknown): value is EncryptedBackup {
  return Boolean(
    value &&
      typeof value === "object" &&
      (value as { encrypted?: unknown }).encrypted === true &&
      (value as { payload?: unknown }).payload
  );
}

function deriveKey(passphrase: string, salt: Buffer, N: number, r: number, p: number): Buffer {
  return scryptSync(passphrase, salt, KDF.keyLength, { N, r, p });
}

/** AES-256-GCM with a scrypt-derived key. The passphrase is never stored. */
export function encryptBackup(bundle: unknown, passphrase: string): EncryptedBackup {
  if (!passphrase.trim()) throw new Error("A passphrase is required to encrypt a backup.");
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = deriveKey(passphrase, salt, KDF.N, KDF.r, KDF.p);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const payload = Buffer.concat([cipher.update(JSON.stringify(bundle), "utf8"), cipher.final()]);
  return {
    app: "KRL BOTS",
    format: "krl-bots-backup",
    encrypted: true,
    version: 1,
    createdAt: Date.now(),
    kdf: { name: KDF.name, salt: salt.toString("base64"), N: KDF.N, r: KDF.r, p: KDF.p },
    cipher: { name: "aes-256-gcm", iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64") },
    payload: payload.toString("base64")
  };
}

export function decryptBackup(envelope: unknown, passphrase: string): unknown {
  if (!isEncryptedBackup(envelope)) throw new Error("This file is not an encrypted KRL BOTS backup.");
  try {
    const salt = Buffer.from(envelope.kdf.salt, "base64");
    const iv = Buffer.from(envelope.cipher.iv, "base64");
    const tag = Buffer.from(envelope.cipher.tag, "base64");
    const N = Number(envelope.kdf.N) || KDF.N;
    const r = Number(envelope.kdf.r) || KDF.r;
    const p = Number(envelope.kdf.p) || KDF.p;
    const key = deriveKey(passphrase, salt, N, r, p);
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(Buffer.from(envelope.payload, "base64")), decipher.final()]);
    return JSON.parse(plain.toString("utf8"));
  } catch {
    throw new Error("Wrong passphrase or corrupted backup file.");
  }
}

/* ------------------------------------------------------------------ */
/* Restore validation                                                  */
/* ------------------------------------------------------------------ */

const FOLDER_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const CONNECTOR_AUTHS = ["bearer", "header", "basic", "none"];

function isString(value: unknown, max = 4000): value is string {
  return typeof value === "string" && value.length <= max;
}

function optional(value: unknown, check: (item: unknown) => boolean): boolean {
  return value === undefined || value === null || check(value);
}

/**
 * Returns an error message when the bundle is not safe to restore, otherwise null.
 * Every folder name that can reach the filesystem is validated here.
 */
export function validateBackup(data: Record<string, unknown> | undefined): string | null {
  if (!data || !Array.isArray(data.bots) || !Array.isArray(data.messages)) {
    return "That does not look like a KRL BOTS backup file.";
  }
  if (data.bots.length > 200) return "This backup contains too many bots.";
  if (data.messages.length > 60_000) return "This backup contains too many messages.";
  if (data.providers !== undefined && !Array.isArray(data.providers)) return "The provider list in this backup is malformed.";
  if (data.rooms !== undefined && !Array.isArray(data.rooms)) return "The room list in this backup is malformed.";
  if (data.mcpServers !== undefined && !Array.isArray(data.mcpServers)) return "The MCP server list in this backup is malformed.";
  if (data.connectors !== undefined && !Array.isArray(data.connectors)) return "The connector list in this backup is malformed.";

  for (const bot of data.bots as Array<Record<string, unknown>>) {
    if (!bot || !FOLDER_NAME.test(String(bot.id)) || !FOLDER_NAME.test(String(bot.slug))) {
      return "A bot in this backup has an invalid id or folder name.";
    }
    if (!isString(bot.name, 120)) return "A bot in this backup is missing its name.";
    if (!optional(bot.providerId, (item) => isString(item, 80))) return "A bot in this backup has an invalid provider.";
    if (!optional(bot.model, (item) => isString(item, 160))) return "A bot in this backup has an invalid model.";
    if (bot.allowedTools !== undefined && bot.allowedTools !== null && !Array.isArray(bot.allowedTools)) {
      return "A bot in this backup has an invalid tool allowlist.";
    }
  }

  for (const room of (data.rooms ?? []) as Array<Record<string, unknown>>) {
    if (!room || !FOLDER_NAME.test(String(room.id))) return "A room in this backup has an invalid id.";
    if (!isString(room.name, 120)) return "A room in this backup is missing its name.";
    if (room.memberIds !== undefined && !Array.isArray(room.memberIds)) return "A room in this backup has invalid members.";
  }

  for (const provider of (data.providers ?? []) as Array<Record<string, unknown>>) {
    if (!provider || !isString(provider.id, 64) || !FOLDER_NAME.test(String(provider.id))) {
      return "A provider in this backup has an invalid id.";
    }
    if (!isString(provider.name, 120)) return "A provider in this backup is missing its name.";
    if (!isString(provider.baseUrl, 2000)) return "A provider in this backup has an invalid base URL.";
    if (provider.models !== undefined && !Array.isArray(provider.models)) return "A provider in this backup has invalid models.";
  }

  for (const server of (data.mcpServers ?? []) as Array<Record<string, unknown>>) {
    if (!server || !isString(server.id, 64) || !FOLDER_NAME.test(String(server.id))) {
      return "An MCP server in this backup has an invalid id.";
    }
    if (!isString(server.name, 120)) return "An MCP server in this backup is missing its name.";
    if (!isString(server.command, 300) || !String(server.command ?? "").trim()) {
      return "An MCP server in this backup is missing its command.";
    }
    if (server.args !== undefined && (!Array.isArray(server.args) || server.args.some((arg) => !isString(arg, 500)))) {
      return "An MCP server in this backup has invalid arguments.";
    }
  }

  for (const connector of (data.connectors ?? []) as Array<Record<string, unknown>>) {
    if (!connector || !isString(connector.id, 64) || !FOLDER_NAME.test(String(connector.id))) {
      return "A connector in this backup has an invalid id.";
    }
    if (!isString(connector.name, 120)) return "A connector in this backup is missing its name.";
    if (!isString(connector.baseUrl, 2000) || !/^https?:\/\//i.test(String(connector.baseUrl))) {
      return "A connector in this backup has an invalid base URL.";
    }
    if (!optional(connector.authType, (item) => CONNECTOR_AUTHS.includes(String(item)))) {
      return "A connector in this backup has an invalid auth type.";
    }
    if (!optional(connector.headerName, (item) => isString(item, 80))) return "A connector in this backup has an invalid header.";
    if (!optional(connector.token, (item) => isString(item, 4000))) return "A connector in this backup has an invalid token.";
  }

  for (const message of data.messages as Array<Record<string, unknown>>) {
    if (
      !message ||
      !isString(message.id, 120) ||
      !isString(message.conversationId, 200) ||
      !isString(message.content, 2_000_000) ||
      typeof message.createdAt !== "number" ||
      !optional(message.role, (item) => ["user", "assistant", "tool", "system"].includes(String(item)))
    ) {
      return "A message in this backup is malformed.";
    }
  }

  if (data.summaries !== undefined && (typeof data.summaries !== "object" || data.summaries === null)) {
    return "The conversation summaries in this backup are malformed.";
  }
  if (data.audit !== undefined && !Array.isArray(data.audit)) return "The audit log in this backup is malformed.";

  return null;
}

/** Constant-time comparison for tokens. */
export function tokenMatches(supplied: string, expected: string): boolean {
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
