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
  files?: { agents: string; memory: string };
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

export interface BuiltinTool {
  name: string;
  description: string;
}

export interface Bootstrap {
  app: {
    name: string;
    version: string;
    startedAt: number;
    sandboxPath: string;
    botsPath: string;
  };
  bots: Bot[];
  rooms: Room[];
  providers: Provider[];
  mcpServers: McpServer[];
  connectors: Connector[];
  messages: Message[];
  stats: {
    bots: number;
    rooms: number;
    providers: number;
    mcpServers: number;
    connectors: number;
    messages: number;
  };
  builtinTools: BuiltinTool[];
  workspaces: Workspace[];
  activeWorkspace?: string;
  tools: Tool[];
  license?: LicenseStatus;
  entitlements?: Entitlements;
  usage?: UsageSummary;
  auditCount?: number;
  recentAudit?: AuditEntry[];
}

export type LicenseTier = "free" | "pro" | "team" | "enterprise";

export interface LicenseStatus {
  tier: LicenseTier;
  valid: boolean;
  reason?: string;
  email?: string;
  seats?: number;
  issuedAt?: number;
  expiresAt?: number | null;
  keyStored: boolean;
}

export interface Entitlements {
  tier: LicenseTier;
  seats: number;
  maxBots: number | null;
  maxWorkspaces: number | null;
  customTools: boolean;
  connectors: boolean;
  observability: boolean;
  auditRetentionDays: number | null;
}

export interface UsageSummary {
  bots: number;
  rooms: number;
  tools: number;
  workspaces: number;
}

export interface LicenseState {
  license: LicenseStatus;
  entitlements: Entitlements;
  usage: UsageSummary;
  tiers: Entitlements[];
  checkout: { paymentLink: string; configured: boolean };
}

export interface ObservabilityStats {
  totalTools: number;
  enabledTools: number;
  totalBots: number;
  totalRooms: number;
  totalProviders: number;
  totalSchedules: number;
  auditCount: number;
  recentAudit: AuditEntry[];
}

export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpHealth {
  id: string;
  name: string;
  ok: boolean;
  toolCount: number;
  error?: string;
}

export interface SearchResult {
  messageId: string;
  conversationId: string;
  title: string;
  kind: "dm" | "room";
  role: MessageRole;
  botId?: string;
  createdAt: number;
  snippet: string;
}

export interface SummarizeResult {
  content: string;
  path: string;
  method: "model" | "local";
  bot: Bot;
}

export interface Schedule {
  id: string;
  name: string;
  cron: string;
  conversationId: string;
  prompt: string;
  enabled: boolean;
  lastRunAt?: number;
  nextRunAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  createdAt: number;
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

export type Selection =
  | { kind: "dm"; botId: string }
  | { kind: "room"; roomId: string };

export interface BotFiles {
  agents: string;
  memory: string;
  paths: { agents: string; memory: string };
}

export interface RoomFiles {
  notes: string;
  path: string;
}

export interface ToastItem {
  id: number;
  level: "info" | "success" | "error";
  message: string;
}

export interface ComposerDraft {
  text: string;
  nonce: number;
}

declare global {
  interface Window {
    /** Exposed by the desktop preload script; absent in a plain browser. */
    krlBots?: {
      switchWorkspace: (slug: string) => void;
    };
  }
}
