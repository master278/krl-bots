export type ProviderKind = "demo" | "openai";

export interface Provider {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string;
  models: string[];
  isPreset?: boolean;
  pricePerMTokIn?: number;
  pricePerMTokOut?: number;
  createdAt: number;
  updatedAt: number;
}

export interface Bot {
  id: string;
  slug: string;
  name: string;
  emoji: string;
  accent: string;
  role: string;
  systemPrompt: string;
  providerId: string;
  model: string;
  temperature: number;
  toolsEnabled: boolean;
  allowedTools?: string[] | null;
  pinned?: boolean;
  order?: number;
  createdAt: number;
  updatedAt: number;
}

export interface Room {
  id: string;
  name: string;
  emoji: string;
  description: string;
  memberIds: string[];
  autoRespond: boolean;
  pinned?: boolean;
  order?: number;
  createdAt: number;
  updatedAt: number;
}

export type ToolCallStatus = "pending" | "running" | "done" | "denied" | "error" | "cancelled";

export interface ToolResult {
  ok: boolean;
  output: string;
  exitCode?: number | null;
  durationMs?: number;
  error?: string;
  cancelled?: boolean;
}

export interface ToolCall {
  id: string;
  name: string;
  label: string;
  args: Record<string, unknown>;
  status: ToolCallStatus;
  risk: string;
  serverId?: string;
  serverName?: string;
  mcpToolName?: string;
  result?: ToolResult;
  requestedAt: number;
  resolvedAt?: number;
}

export type MessageRole = "user" | "assistant" | "tool" | "system";

export interface MessageUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface Message {
  id: string;
  conversationId: string;
  role: MessageRole;
  botId?: string;
  content: string;
  createdAt: number;
  pending?: boolean;
  error?: string;
  stopped?: boolean;
  usage?: MessageUsage;
  toolCalls?: ToolCall[];
  toolCallId?: string;
  toolName?: string;
  continued?: boolean;
  toolRound?: number;
}

export interface McpServer {
  id: string;
  name: string;
  slug: string;
  command: string;
  args: string[];
  enabled: boolean;
  /** Approval is bound to the exact command + args via this signature. */
  approvedSignature?: string | null;
  approvedAt?: number;
  rejectedSignature?: string | null;
  createdAt: number;
}

export type ConnectorKind =
  | "shopify"
  | "github"
  | "slack"
  | "notion"
  | "stripe"
  | "linear"
  | "webhook"
  | "custom";

export type ConnectorAuth = "bearer" | "header" | "basic" | "none";

export interface Connector {
  id: string;
  name: string;
  kind: ConnectorKind;
  baseUrl: string;
  authType: ConnectorAuth;
  token: string;
  headerName?: string;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ConversationSummary {
  text: string;
  through: number;
  updatedAt: number;
}

export interface AuditEntry {
  id: string;
  at: number;
  conversationId: string;
  botId?: string;
  botName?: string;
  tool: string;
  label: string;
  argsPreview: string;
  approved: boolean;
  status: string;
  exitCode?: number | null;
  durationMs?: number;
  serverName?: string;
}

export interface Schedule {
  id: string;
  name: string;
  /** Standard 5-field cron expression (minute hour day month weekday). */
  cron: string;
  conversationId: string; // "dm:bot-id" or "room:room-id"
  prompt: string;
  enabled: boolean;
  lastRunAt?: number;
  nextRunAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface Tool {
  id: string;
  name: string;
  label: string;
  description: string;
  risk: string;
  params: Record<string, { type: string; description: string }>;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  createdAt: number;
}

export interface Database {
  version: number;
  providers: Provider[];
  bots: Bot[];
  rooms: Room[];
  messages: Message[];
  schedules: Schedule[];
  mcpServers: McpServer[];
  connectors: Connector[];
  summaries: Record<string, ConversationSummary>;
  audit: AuditEntry[];
  workspaces: Workspace[];
  tools: Tool[];
}

export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ToolDescriptor {
  name: string;
  kind: "builtin" | "mcp" | "custom";
  label: string;
  risk: string;
  serverId?: string;
  serverName?: string;
  mcpToolName?: string;
}

export interface ChatHistoryMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ProviderToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ProviderReply {
  content: string;
  toolCalls: ProviderToolCall[];
  usage?: { promptTokens: number; completionTokens: number };
}
