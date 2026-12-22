import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createHash } from "node:crypto";
import type { McpServer, ToolDefinition, ToolDescriptor } from "./types";
import { APP_ROOT } from "./paths";

export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** Approval is bound to the exact launch command, not a boolean. */
export function mcpSignature(server: Pick<McpServer, "command" | "args">): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        command: server.command.trim(),
        args: (server.args ?? []).map((arg) => String(arg))
      })
    )
    .digest("hex");
}

export function mcpApprovalState(server: McpServer): "approved" | "rejected" | "pending" {
  const signature = mcpSignature(server);
  if (server.approvedSignature === signature) return "approved";
  if (server.rejectedSignature === signature) return "rejected";
  return "pending";
}

export function isMcpApproved(server: McpServer): boolean {
  return mcpApprovalState(server) === "approved";
}

interface CacheEntry {
  at: number;
  tools: McpToolInfo[];
  error?: string;
}

const cache = new Map<string, CacheEntry>();
const CACHE_MS = 45_000;

export function clearMcpCache(serverId?: string): void {
  if (serverId) cache.delete(serverId);
  else cache.clear();
}

function safeEnv(): Record<string, string> {
  // Only pass what a child process needs to start; never leak API keys or tokens.
  const keep = [
    "PATH",
    "PATHEXT",
    "HOME",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "PROGRAMDATA",
    "PROGRAMFILES",
    "PROGRAMFILES(X86)",
    "PROGRAMW6432",
    "TEMP",
    "TMP",
    "SYSTEMROOT",
    "SystemRoot",
    "WINDIR",
    "COMSPEC",
    "SHELL",
    "TERM",
    "LANG",
    "LC_ALL"
  ];
  const env: Record<string, string> = {};
  for (const key of keep) {
    const value = process.env[key];
    if (typeof value === "string") env[key] = value;
  }
  return env;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

async function connect(server: McpServer): Promise<Client> {
  const client = new Client(
    { name: "krl-bots", version: "1.0.0" },
    { capabilities: {} }
  );
  const transport = new StdioClientTransport({
    command: server.command,
    args: server.args,
    env: safeEnv(),
    cwd: APP_ROOT,
    stderr: "pipe"
  });
  await withTimeout(client.connect(transport), 12_000, `Starting ${server.name}`);
  return client;
}

async function closeQuietly(client: Client): Promise<void> {
  try {
    await withTimeout(client.close(), 3000, "Closing MCP server");
  } catch {
    // The process may already be gone.
  }
}

export async function discoverMcpTools(server: McpServer, force = false): Promise<McpToolInfo[]> {
  if (!isMcpApproved(server)) {
    throw new Error("This MCP server has not been approved to run yet. Approve it in the MCP dialog first.");
  }
  const cached = cache.get(server.id);
  if (!force && cached && Date.now() - cached.at < CACHE_MS) {
    if (cached.error) throw new Error(cached.error);
    return cached.tools;
  }

  let client: Client | null = null;
  try {
    client = await connect(server);
    const result = await withTimeout(client.listTools(), 15_000, `Listing tools from ${server.name}`);
    const tools: McpToolInfo[] = (result.tools ?? []).map((tool) => ({
      name: tool.name,
      description: tool.description ?? "",
      inputSchema:
        tool.inputSchema && typeof tool.inputSchema === "object"
          ? (tool.inputSchema as Record<string, unknown>)
          : { type: "object", properties: {} }
    }));
    cache.set(server.id, { at: Date.now(), tools });
    return tools;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    cache.set(server.id, { at: Date.now(), tools: [], error: message });
    throw new Error(message, { cause: error });
  } finally {
    if (client) await closeQuietly(client);
  }
}

function toolName(server: McpServer, name: string): string {
  const clean = `${server.slug}_${name}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60);
  return `mcp__${clean}`;
}

export async function buildMcpTools(servers: McpServer[]): Promise<{
  definitions: ToolDefinition[];
  descriptors: Map<string, ToolDescriptor>;
}> {
  const definitions: ToolDefinition[] = [];
  const descriptors = new Map<string, ToolDescriptor>();

  await Promise.all(
    servers
      .filter((server) => server.enabled && isMcpApproved(server))
      .map(async (server) => {
        try {
          const tools = await discoverMcpTools(server);
          for (const tool of tools) {
            const exposed = toolName(server, tool.name);
            const definition: ToolDefinition = {
              type: "function",
              function: {
                name: exposed,
                description: `[MCP · ${server.name}] ${tool.description || tool.name}`.slice(0, 900),
                parameters:
                  tool.inputSchema && Object.keys(tool.inputSchema).length > 0
                    ? tool.inputSchema
                    : { type: "object", properties: {} }
              }
            };
            definitions.push(definition);
            descriptors.set(exposed, {
              name: exposed,
              kind: "mcp",
              label: `${server.name}: ${tool.name}`,
              risk: `Calls the "${server.name}" MCP tool "${tool.name}" on this computer. Review the arguments before approving.`,
              serverId: server.id,
              serverName: server.name,
              mcpToolName: tool.name
            });
          }
        } catch {
          // A broken MCP server should not stop the chat; it is reported in the inspector.
        }
      })
  );

  return { definitions, descriptors };
}

export async function callMcpTool(
  server: McpServer,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal
): Promise<{ ok: boolean; output: string }> {
  if (!isMcpApproved(server)) {
    throw new Error("This MCP server is no longer approved to run. Approve its current command first.");
  }
  let client: Client | null = null;
  try {
    client = await connect(server);
    const result = (await withTimeout(
      client.callTool({ name, arguments: args }, undefined, signal ? { signal } : undefined),
      60_000,
      `Calling ${name}`
    )) as {
      isError?: boolean;
      content?: Array<{ type?: string; text?: string }>;
      structuredContent?: unknown;
    };

    const parts = (result.content ?? [])
      .map((part) => (part.type === "text" || part.text ? part.text ?? "" : JSON.stringify(part)))
      .filter(Boolean);
    if (result.structuredContent !== undefined) {
      parts.push(JSON.stringify(result.structuredContent, null, 2));
    }
    const output = parts.join("\n").trim() || "(the tool returned no text)";
    return { ok: !result.isError, output };
  } finally {
    if (client) await closeQuietly(client);
  }
}
