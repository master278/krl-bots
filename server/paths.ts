import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export const APP_ROOT = path.resolve(here, "..");
// Tests (and advanced setups) can point the workspace at another folder.
export const DATA_DIR = process.env.KRL_BOTS_DATA_DIR
  ? path.resolve(process.env.KRL_BOTS_DATA_DIR)
  : path.join(APP_ROOT, "data");
export const BOTS_DIR = path.join(DATA_DIR, "bots");
export const ROOMS_DIR = path.join(DATA_DIR, "rooms");
export const WORKSPACE_DIR = path.join(DATA_DIR, "workspace");
export const TRASH_DIR = path.join(BOTS_DIR, "_trash");
export const DB_PATH = path.join(DATA_DIR, "db.json");
export const SQLITE_PATH = path.join(DATA_DIR, "krl-bots.db");
export const LEGACY_SQLITE_PATH = path.join(DATA_DIR, "grok-bot.db");
export const DIST_DIR = path.join(APP_ROOT, "dist");

export function ensureDataDirs(): void {
  for (const dir of [DATA_DIR, BOTS_DIR, ROOMS_DIR, WORKSPACE_DIR, TRASH_DIR]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}
