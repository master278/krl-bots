import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Point the app at a throwaway data folder. Call this before importing any
 * server module, since paths are resolved at import time.
 */
export function useTempData(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  process.env.KRL_BOTS_DATA_DIR = dir;
  return dir;
}

/** Poll until the callback returns a truthy value or the timeout expires. */
export async function waitFor<T>(
  check: () => T | Promise<T>,
  timeoutMs = 20_000,
  intervalMs = 150
): Promise<T> {
  const started = Date.now();
  let lastError: unknown;
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw lastError instanceof Error ? lastError : new Error("Timed out waiting for a condition");
}
