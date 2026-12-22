import { exec, execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { lookup } from "node:dns/promises";
import type { Bot, Connector, McpServer, ToolCall, ToolDefinition, ToolDescriptor, ToolResult } from "./types";
import { WORKSPACE_DIR } from "./paths";
import { buildMcpTools, callMcpTool } from "./mcp";
import { getDb } from "./store";

const OUTPUT_LIMIT = 20_000;

export const builtinDefinitions: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "run_shell",
      description:
        "Run a shell command on the local computer inside the KRL BOTS sandbox workspace. Requires the user's explicit approval before execution. Use it for inspection, small scripts, and build checks. Prefer read-only commands unless asked to change something.",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "The exact command to run." },
          cwd: { type: "string", description: "Optional working directory relative to the sandbox root." },
          timeout_sec: { type: "number", description: "Timeout in seconds (1-120). Defaults to 20." }
        },
        required: ["command"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "list_files",
      description:
        "List files and folders inside the KRL BOTS sandbox workspace. Requires approval. Paths are relative to data/workspace.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Folder relative to the sandbox root. Defaults to the root." }
        }
      }
    }
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description:
        "Read a UTF-8 text file inside the KRL BOTS sandbox workspace. Requires approval.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path relative to the sandbox root." }
        },
        required: ["path"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description:
        "Write a UTF-8 text file inside the KRL BOTS sandbox workspace. Requires approval. The folder is created if needed.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path relative to the sandbox root." },
          content: { type: "string", description: "The complete file content to write." }
        },
        required: ["path", "content"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "fetch_url",
      description:
        "Fetch a public web page or text URL over HTTP and return its readable text. Requires approval. Use it to read documentation, issues, or API references.",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "Absolute http(s) URL to read." }
        },
        required: ["url"]
      }
    }
  }
];

const builtinDescriptors: Record<string, Omit<ToolDescriptor, "name" | "kind">> = {
  run_shell: {
    label: "Run shell command",
    risk: "Runs a shell command on this computer inside data/workspace. Review the exact command before approving."
  },
  list_files: {
    label: "List sandbox files",
    risk: "Reads folder names and file sizes inside data/workspace. No writes."
  },
  read_file: {
    label: "Read sandbox file",
    risk: "Reads a text file inside data/workspace. No writes."
  },
  write_file: {
    label: "Write sandbox file",
    risk: "Writes or replaces a file inside data/workspace. Review the path and content before approving."
  },
  fetch_url: {
    label: "Fetch web page",
    risk: "Fetches a URL over the network from this computer and returns its text. No files are written."
  }
};

export function connectorDefinitions(connectors: Connector[]): ToolDefinition[] {
  const enabled = connectors.filter((connector) => connector.enabled);
  if (enabled.length === 0) return [];
  return [
    {
      type: "function",
      function: {
        name: "connector_request",
        description: `Call one of the user's configured connectors over HTTP. Available connectors: ${enabled
          .map((connector) => connector.name)
          .join(", ")}. Requires the user's explicit approval before execution. Use a path relative to the connector's base URL, e.g. /products.json.`,
        parameters: {
          type: "object",
          properties: {
            connector: {
              type: "string",
              enum: enabled.map((connector) => connector.name),
              description: "Which connector to call."
            },
            method: {
              type: "string",
              enum: ["GET", "POST", "PUT", "PATCH", "DELETE"],
              description: "HTTP method."
            },
            path: {
              type: "string",
              description: "Path (and optional query string) appended to the connector base URL, starting with /."
            },
            body: {
              type: "string",
              description: "Optional JSON request body."
            }
          },
          required: ["connector", "method", "path"]
        }
      }
    }
  ];
}

export async function buildToolset(
  bot: Bot,
  mcpServers: McpServer[],
  connectors: Connector[] = []
): Promise<{ definitions: ToolDefinition[]; descriptors: Map<string, ToolDescriptor> }> {
  const descriptors = new Map<string, ToolDescriptor>();
  if (!bot.toolsEnabled) return { definitions: [], descriptors };

  const allowed = Array.isArray(bot.allowedTools) ? new Set(bot.allowedTools) : null;

  for (const definition of builtinDefinitions) {
    if (allowed && !allowed.has(definition.function.name)) continue;
    const meta = builtinDescriptors[definition.function.name];
    descriptors.set(definition.function.name, {
      name: definition.function.name,
      kind: "builtin",
      label: meta.label,
      risk: meta.risk
    });
  }

  const enabledConnectors = connectors.filter((connector) => connector.enabled);
  for (const definition of connectorDefinitions(connectors)) {
    if (allowed && !allowed.has(definition.function.name)) continue;
    descriptors.set(definition.function.name, {
      name: definition.function.name,
      kind: "builtin",
      label: "Call connector",
      risk: `Sends an HTTP request to one of your connectors (${enabledConnectors
        .map((connector) => connector.name)
        .join(", ")}). Stored credentials are attached on the server; review the method, path, and body before approving.`
    });
  }

  const mcp = await buildMcpTools(mcpServers);
  for (const [name, descriptor] of mcp.descriptors) {
    if (allowed && !allowed.has(name)) continue;
    descriptors.set(name, descriptor);
  }

  // Custom plugin tools stored in the workspace database.
  const dbTools = getDb().tools ?? [];
  const customDefs: ToolDefinition[] = [];
  for (const tool of dbTools) {
    if (!tool.enabled) continue;
    if (allowed && !allowed.has(tool.name)) continue;
    if (builtinDescriptors[tool.name] || mcp.descriptors.has(tool.name)) continue;
    customDefs.push({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.params
      }
    });
    descriptors.set(tool.name, {
      name: tool.name,
      kind: "custom",
      label: tool.label || tool.name,
      risk: tool.risk || `Custom plugin tool: ${tool.description}`
    });
  }

  return {
    definitions: [
      ...builtinDefinitions.filter((definition) => descriptors.has(definition.function.name)),
      ...connectorDefinitions(connectors).filter((definition) => descriptors.has(definition.function.name)),
      ...mcp.definitions.filter((definition) => descriptors.has(definition.function.name)),
      ...customDefs
    ],
    descriptors
  };
}

function resolveSandbox(requested: unknown): string {
  const raw = typeof requested === "string" && requested.trim() ? requested.trim() : ".";
  const root = fs.realpathSync(path.resolve(WORKSPACE_DIR));
  const resolved = path.resolve(root, raw);

  // Resolve the closest existing ancestor so a symlink cannot escape the sandbox.
  let probe = resolved;
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  const realProbe = fs.existsSync(probe) ? fs.realpathSync(probe) : probe;
  const candidate = path.join(realProbe, path.relative(probe, resolved));

  const rootKey = root.toLowerCase().replace(/\\/g, "/");
  const resolvedKey = candidate.toLowerCase().replace(/\\/g, "/");
  if (resolvedKey !== rootKey && !resolvedKey.startsWith(`${rootKey}/`)) {
    throw new Error("That path is outside the sandbox. Use a path relative to data/workspace.");
  }
  return resolved;
}

function truncate(text: string, limit = OUTPUT_LIMIT): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}\n\n… output truncated at ${limit.toLocaleString()} characters.`;
}

function fmt(result: ToolResult): string {
  const lines: string[] = [];
  if (result.exitCode !== undefined && result.exitCode !== null) lines.push(`Exit code: ${result.exitCode}`);
  if (result.durationMs !== undefined) lines.push(`Duration: ${result.durationMs} ms`);
  if (result.output) lines.push("", result.output);
  if (result.error) lines.push("", `Error: ${result.error}`);
  return truncate(lines.join("\n").trim());
}

function runShell(args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult> {
  const command = typeof args.command === "string" ? args.command.trim() : "";
  if (!command) return Promise.resolve({ ok: false, output: "", error: "No command was provided." });
  if (command.length > 4000) return Promise.resolve({ ok: false, output: "", error: "Command is too long." });

  const started = Date.now();
  let cwd = WORKSPACE_DIR;
  try {
    cwd = resolveSandbox(args.cwd ?? ".");
  } catch (error) {
    return Promise.resolve({ ok: false, output: "", error: error instanceof Error ? error.message : String(error) });
  }

  const requested = Number(args.timeout_sec);
  const timeout = Math.min(120, Math.max(1, Number.isFinite(requested) && requested > 0 ? requested : 20)) * 1000;

  return new Promise((resolve) => {
    let finished = false;
    let timedOut = false;

    const child = exec(
      command,
      {
        cwd,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
        env: { ...process.env, KRL_BOTS_SANDBOX: WORKSPACE_DIR, GROK_BOT_SANDBOX: WORKSPACE_DIR }
      },
      (error, stdout, stderr) => {
        if (finished) return;
        finished = true;
        if (timer) clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        const durationMs = Date.now() - started;
        const output = [stdout?.toString() ?? "", stderr?.toString() ?? ""].filter(Boolean).join("\n").trim();

        if (signal?.aborted && !timedOut) {
          resolve({
            ok: false,
            output,
            exitCode: null,
            durationMs,
            cancelled: true,
            error: "Cancelled by the user. The running process tree was stopped."
          });
          return;
        }

        const exitCode =
          error && typeof (error as { code?: unknown }).code === "number"
            ? ((error as { code: number }).code as number)
            : error
              ? 1
              : 0;
        const errorText = error
          ? timedOut
            ? `Command exceeded the ${timeout / 1000}s timeout and was stopped.`
            : (error as Error).message
          : undefined;
        resolve({
          ok: !error,
          output: output || (error ? "" : "(the command produced no output)"),
          exitCode,
          durationMs,
          error: errorText
        });
      }
    );

    function killTree() {
      if (finished || !child.pid) return;
      try {
        if (process.platform === "win32") {
          // taskkill with /T terminates the whole process tree; the pid is numeric.
          execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }, () => undefined);
        } else {
          child.kill("SIGKILL");
        }
      } catch {
        // The process may have exited between the check and the kill.
      }
    }

    function onAbort() {
      killTree();
    }

    const timer = setTimeout(() => {
      if (finished) return;
      timedOut = true;
      killTree();
    }, timeout);

    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

function listFiles(args: Record<string, unknown>): ToolResult {
  const started = Date.now();
  let root: string;
  try {
    root = resolveSandbox(args.path ?? ".");
  } catch (error) {
    return { ok: false, output: "", error: error instanceof Error ? error.message : String(error) };
  }
  if (!fs.existsSync(root)) {
    return { ok: false, output: "", error: `Path not found: ${path.relative(WORKSPACE_DIR, root) || "."}` };
  }
  if (!fs.statSync(root).isDirectory()) {
    return { ok: false, output: "", error: "That path is a file; use read_file instead." };
  }

  const lines: string[] = [];
  const walk = (dir: string, depth: number): void => {
    if (lines.length >= 240) return;
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const entry of entries) {
      if (lines.length >= 240) break;
      const full = path.join(dir, entry.name);
      const relative = path.relative(WORKSPACE_DIR, full).replace(/\\/g, "/") || ".";
      if (entry.isDirectory()) {
        lines.push(`📁 ${relative}/`);
        if (depth < 3) walk(full, depth + 1);
      } else {
        let size: number;
        try {
          size = fs.statSync(full).size;
        } catch {
          size = 0;
        }
        lines.push(`📄 ${relative}  (${size.toLocaleString()} bytes)`);
      }
    }
  };
  walk(root, 0);

  return {
    ok: true,
    output: lines.length > 0 ? lines.join("\n") : "(the folder is empty)",
    exitCode: 0,
    durationMs: Date.now() - started
  };
}

function readFile(args: Record<string, unknown>): ToolResult {
  const started = Date.now();
  let file: string;
  try {
    file = resolveSandbox(args.path);
  } catch (error) {
    return { ok: false, output: "", error: error instanceof Error ? error.message : String(error) };
  }
  if (!fs.existsSync(file)) {
    return { ok: false, output: "", error: `File not found: ${path.relative(WORKSPACE_DIR, file)}` };
  }
  if (fs.statSync(file).isDirectory()) {
    return { ok: false, output: "", error: "That is a folder; use list_files instead." };
  }
  const content = fs.readFileSync(file, "utf8");
  return {
    ok: true,
    output: `# ${path.relative(WORKSPACE_DIR, file).replace(/\\/g, "/")}\n\n${content}`,
    exitCode: 0,
    durationMs: Date.now() - started
  };
}

function writeFile(args: Record<string, unknown>): ToolResult {
  const started = Date.now();
  let file: string;
  try {
    file = resolveSandbox(args.path);
  } catch (error) {
    return { ok: false, output: "", error: error instanceof Error ? error.message : String(error) };
  }
  const content = typeof args.content === "string" ? args.content : "";
  if (content.length > 1_500_000) {
    return { ok: false, output: "", error: "Content is too large for the sandbox editor." };
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, "utf8");
  return {
    ok: true,
    output: `Wrote ${content.length.toLocaleString()} characters to ${path.relative(WORKSPACE_DIR, file).replace(/\\/g, "/")}.`,
    exitCode: 0,
    durationMs: Date.now() - started
  };
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function isPrivateAddress(address: string): boolean {
  if (net.isIPv4(address)) {
    const [a, b] = address.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (net.isIPv6(address)) {
    const lower = address.toLowerCase();
    return (
      lower === "::1" ||
      lower === "::" ||
      lower.startsWith("fc") ||
      lower.startsWith("fd") ||
      lower.startsWith("fe80") ||
      lower.startsWith("::ffff:127.") ||
      lower.startsWith("::ffff:10.") ||
      lower.startsWith("::ffff:192.168.")
    );
  }
  return false;
}

export async function blockedUrlReason(url: URL): Promise<string | null> {
  if (process.env.KRL_BOTS_ALLOW_PRIVATE_FETCH === "1") return null;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    return "Local addresses are blocked for fetch_url by default (set KRL_BOTS_ALLOW_PRIVATE_FETCH=1 to allow them).";
  }
  if (net.isIP(host)) {
    return isPrivateAddress(host)
      ? "Private and loopback addresses are blocked for fetch_url by default (set KRL_BOTS_ALLOW_PRIVATE_FETCH=1 to allow them)."
      : null;
  }
  try {
    const records = await lookup(host, { all: true });
    if (records.some((record) => isPrivateAddress(record.address))) {
      return "That hostname resolves to a private address, which fetch_url blocks by default.";
    }
  } catch {
    // Let the fetch itself report DNS failures.
  }
  return null;
}

function combineSignals(signals: Array<AbortSignal | undefined>): AbortSignal | undefined {
  const list = signals.filter((item): item is AbortSignal => Boolean(item));
  if (list.length === 0) return undefined;
  if (list.length === 1) return list[0];
  const anyFn = (AbortSignal as unknown as { any?: (values: AbortSignal[]) => AbortSignal }).any;
  if (anyFn) return anyFn(list);
  const controller = new AbortController();
  for (const item of list) {
    if (item.aborted) {
      controller.abort();
      break;
    }
    item.addEventListener("abort", () => controller.abort(), { once: true });
  }
  return controller.signal;
}

async function fetchUrl(args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult> {
  const started = Date.now();
  const raw = typeof args.url === "string" ? args.url.trim() : "";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, output: "", error: "Provide an absolute http(s) URL." };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, output: "", error: "Only http and https URLs are supported." };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  const combined = combineSignals([signal, controller.signal])!;
  try {
    // Follow redirects manually so every hop is checked against the private-range guard.
    let current = url;
    let response: Response | null = null;
    for (let hop = 0; hop < 4; hop += 1) {
      const blocked = await blockedUrlReason(current);
      if (blocked) return { ok: false, output: "", error: blocked };
      response = await fetch(current, {
        signal: combined,
        redirect: "manual",
        headers: {
          "User-Agent": "KRL-BOTS/1.0 (local workspace)",
          Accept: "text/html,text/plain,application/json;q=0.9,*/*;q=0.8"
        }
      });
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        const next = new URL(location, current);
        if (next.protocol !== "http:" && next.protocol !== "https:") {
          return { ok: false, output: "", error: "The page redirected to an unsupported protocol." };
        }
        current = next;
        continue;
      }
      break;
    }
    if (!response) return { ok: false, output: "", error: "The request could not be started." };

    const contentType = response.headers.get("content-type") ?? "";
    const buffer = await response.arrayBuffer();
    const clipped = buffer.byteLength > 400_000 ? buffer.slice(0, 400_000) : buffer;
    let text = new TextDecoder().decode(clipped);
    let title = "";

    if (contentType.includes("html") || /^\s*</.test(text)) {
      const titleMatch = text.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      title = titleMatch ? decodeEntities(titleMatch[1].replace(/\s+/g, " ").trim()) : "";
      text = text
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ");
      text = decodeEntities(text);
    }

    text = text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
    const header = `# ${title || current.href}\nHTTP ${response.status} · ${contentType || "unknown content type"}`;
    return {
      ok: response.ok,
      output: truncate(`${header}\n\n${text || "(the page had no readable text)"}`),
      exitCode: response.status,
      durationMs: Date.now() - started
    };
  } catch (error) {
    if (signal?.aborted) {
      return { ok: false, output: "", cancelled: true, error: "Cancelled by the user.", durationMs: Date.now() - started };
    }
    const aborted = error instanceof Error && error.name === "AbortError";
    return {
      ok: false,
      output: "",
      error: aborted ? "The request timed out after 15 seconds." : error instanceof Error ? error.message : String(error),
      durationMs: Date.now() - started
    };
  } finally {
    clearTimeout(timer);
  }
}

function connectorAuthHeaders(connector: Connector): Record<string, string> {
  const headers: Record<string, string> = {
    "User-Agent": "KRL-BOTS/1.0",
    Accept: "application/json, text/plain, */*"
  };
  const token = connector.token.trim();
  if (token && connector.authType === "bearer") headers.Authorization = `Bearer ${token}`;
  else if (token && connector.authType === "header") headers[connector.headerName?.trim() || "Authorization"] = token;
  else if (token && connector.authType === "basic") {
    headers.Authorization = `Basic ${Buffer.from(token, "utf8").toString("base64")}`;
  }
  if (connector.kind === "notion") headers["Notion-Version"] = "2022-06-28";
  return headers;
}

export async function testConnector(connector: Connector): Promise<ToolResult> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(connector.baseUrl.replace(/\/+$/, ""), {
      headers: connectorAuthHeaders(connector),
      signal: controller.signal,
      redirect: "follow"
    });
    const body = (await response.text()).slice(0, 400);
    return {
      ok: response.ok,
      output: `HTTP ${response.status} ${response.statusText}\n${body}`.trim(),
      exitCode: response.status,
      durationMs: Date.now() - started
    };
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    return {
      ok: false,
      output: "",
      error: aborted ? "The connector did not answer within 15 seconds." : error instanceof Error ? error.message : String(error),
      durationMs: Date.now() - started
    };
  } finally {
    clearTimeout(timer);
  }
}

async function connectorRequest(
  args: Record<string, unknown>,
  connectors: Connector[],
  signal?: AbortSignal
): Promise<ToolResult> {
  const started = Date.now();
  const name = typeof args.connector === "string" ? args.connector : "";
  const connector = connectors.find((item) => item.enabled && (item.name === name || item.id === name));
  if (!connector) {
    return { ok: false, output: "", error: `No enabled connector named "${name}".` };
  }
  const method = String(args.method ?? "GET").toUpperCase();
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    return { ok: false, output: "", error: `Unsupported method "${method}".` };
  }
  const rawPath = typeof args.path === "string" && args.path.trim() ? args.path.trim() : "/";
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(rawPath)) {
    return { ok: false, output: "", error: "The path must be relative to the connector base URL." };
  }

  let url: URL;
  try {
    const base = connector.baseUrl.replace(/\/+$/, "");
    url = new URL(`${base}${rawPath.startsWith("/") ? rawPath : `/${rawPath}`}`);
  } catch {
    return { ok: false, output: "", error: "The connector base URL or path is not a valid URL." };
  }
  let baseOrigin: string;
  try {
    baseOrigin = new URL(connector.baseUrl).origin;
  } catch {
    return { ok: false, output: "", error: "The connector base URL is invalid." };
  }
  if (url.origin !== baseOrigin) {
    return { ok: false, output: "", error: "The path must stay on the connector's own host." };
  }

  const headers = connectorAuthHeaders(connector);

  let body: string | undefined;
  if (method !== "GET" && method !== "DELETE" && args.body !== undefined) {
    body = typeof args.body === "string" ? args.body : JSON.stringify(args.body);
    if (body.trim()) headers["Content-Type"] = "application/json";
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  const combined = combineSignals([signal, controller.signal])!;
  try {
    const response = await fetch(url, { method, headers, body, signal: combined, redirect: "follow" });
    const buffer = await response.arrayBuffer();
    const clipped = buffer.byteLength > 200_000 ? buffer.slice(0, 200_000) : buffer;
    const text = new TextDecoder().decode(clipped).trim();
    const contentType = response.headers.get("content-type") ?? "";
    return {
      ok: response.ok,
      output: `HTTP ${response.status} · ${contentType || "unknown type"}\n\n${text || "(empty response body)"}`,
      exitCode: response.status,
      durationMs: Date.now() - started
    };
  } catch (error) {
    if (signal?.aborted) {
      return { ok: false, output: "", cancelled: true, error: "Cancelled by the user.", durationMs: Date.now() - started };
    }
    const aborted = error instanceof Error && error.name === "AbortError";
    return {
      ok: false,
      output: "",
      error: aborted ? "The connector request timed out after 20 seconds." : error instanceof Error ? error.message : String(error),
      durationMs: Date.now() - started
    };
  } finally {
    clearTimeout(timer);
  }
}

const STORED_OUTPUT_LIMIT = 30_000;
const STORED_ERROR_LIMIT = 2_000;

export async function executeTool(
  call: ToolCall,
  mcpServers: McpServer[],
  connectors: Connector[] = [],
  signal?: AbortSignal
): Promise<{ result: ToolResult; text: string }> {
  const started = Date.now();
  let result: ToolResult;

  try {
    if (call.serverId) {
      const server = mcpServers.find((item) => item.id === call.serverId);
      if (!server) throw new Error("The MCP server for this tool no longer exists.");
      const output = await callMcpTool(server, call.mcpToolName ?? call.name, call.args, signal);
      result = { ...output, durationMs: Date.now() - started };
    } else {
      switch (call.name) {
        case "run_shell":
          result = await runShell(call.args, signal);
          break;
        case "list_files":
          result = listFiles(call.args);
          break;
        case "read_file":
          result = readFile(call.args);
          break;
        case "write_file":
          result = writeFile(call.args);
          break;
        case "fetch_url":
          result = await fetchUrl(call.args, signal);
          break;
        case "connector_request":
          result = await connectorRequest(call.args, connectors, signal);
          break;
        default:
          result = (() => {
            const custom = (getDb().tools ?? []).find((tool) => tool.name === call.name);
            if (custom) {
              return {
                ok: false,
                output: "",
                error: `Custom tool "${call.name}" is declared in the workspace but has no executable runtime.`
              };
            }
            return { ok: false, output: "", error: `Unknown tool "${call.name}".` };
          })();
      }
    }
  } catch (error) {
    result = {
      ok: false,
      output: "",
      durationMs: Date.now() - started,
      error: error instanceof Error ? error.message : String(error)
    };
  }

  // Keep the persisted copy bounded; the approval card shows a preview of this.
  if (result.output.length > STORED_OUTPUT_LIMIT) {
    result = {
      ...result,
      output: `${result.output.slice(0, STORED_OUTPUT_LIMIT)}\n\n… output truncated at ${STORED_OUTPUT_LIMIT.toLocaleString()} characters.`
    };
  }
  if (result.error && result.error.length > STORED_ERROR_LIMIT) {
    result = { ...result, error: `${result.error.slice(0, STORED_ERROR_LIMIT)}…` };
  }

  return { result, text: fmt(result) };
}
