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

export interface User {
  id: string;
  email: string;
  passwordHash: string;
  displayName: string;
  role: string;
  status: string;
  createdAt: number;
  lastLogin: number;
  failedLoginAttempts: number;
  suspendedAt: number | null;
  suspensionReason: string | null;
  usedRefreshTokenJtis: string[];
  refreshTokenVersion: number;
  passwordResetToken: string | null;
  passwordResetExpiresAt: number | null;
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
  users: User[];
  marketplaceProducts: MarketplaceProduct[];
  marketplacePurchases: MarketplacePurchase[];
  marketplaceProductReviews: MarketplacePurchaseReview[];
  sellerProfiles: SellerProfile[];
  installedProducts: InstalledProduct[];
  marketplaceCommissions: MarketplaceCommission[];
  marketplacePayouts: MarketplacePayout[];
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

/* ------------------------------------------------------------------ */
/* Marketplace types                                                  */
/* ------------------------------------------------------------------ */

export type MarketplaceCategory =
  | 'ai-agent'
  | 'specialist-prompt'
  | 'prompt-collection'
  | 'automation-workflow'
  | 'multi-agent-team'
  | 'mcp-integration'
  | 'business-solution'
  | 'developer-tool';

export type MarketplaceProductStatus = 'pending' | 'approved' | 'rejected' | 'suspended';

export type PurchaseStatus = 'pending' | 'completed' | 'failed' | 'refunded' | 'disputed';

export type SellerStatus = 'pending' | 'verified' | 'suspended';

export type PayoutStatus = 'pending' | 'approved' | 'paid' | 'failed';

export type CommissionStatus = 'pending' | 'paid' | 'refunded' | 'disputed';

export interface MarketplaceProduct {
  id: string;
  sellerId: string;
  sellerName: string;
  category: MarketplaceCategory;
  name: string;
  description: string;
  fullDescription?: string;
  priceCents: number;
  currency: string;
  version: string;
  compatibility?: string;
  installationInstructions?: string;
  requirements?: string[];
  changelog?: string;
  supportInfo?: string;
  refundPolicy?: string;
  images?: string[];
  params?: Record<string, { type: string; description: string }>;
  permissions?: string[];
  status: MarketplaceProductStatus;
  createdAt: number;
  updatedAt: number;
  approvedAt?: number;
  approvedBy?: string;
  rejectedAt?: number;
  rejectionReason?: string;
}

export interface MarketplacePurchase {
  id: string;
  productId: string;
  buyerId: string;
  priceCents: number;
  currency: string;
  commissionRate: number;
  commissionCents: number;
  sellerNetCents: number;
  checkoutSessionId: string;
  paymentStatus: PurchaseStatus;
  licenseKey?: string;
  licenseExpiresAt?: number;
  licenseSeats: number;
  metadata?: Record<string, string | number | boolean>;
  createdAt: number;
  completedAt?: number;
  refundedAt?: number;
  refundReason?: string;
}

export interface MarketplacePurchaseReview {
  id: string;
  productId: string;
  purchaseId: string;
  reviewerId: string;
  rating: number;
  title?: string;
  body?: string;
  isVerifiedPurchase: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface SellerProfile {
  id: string;
  userId: string;
  displayName: string;
  businessName?: string;
  businessDescription?: string;
  contactEmail: string;
  country?: string;
  status: SellerStatus;
  commissionRate: number;
  totalSales: number;
  grossRevenueCents: number;
  netEarningsCents: number;
  availableBalanceCents: number;
  pendingBalanceCents: number;
  createdAt: number;
  updatedAt: number;
  verifiedAt?: number;
  suspendedAt?: number;
  suspensionReason?: string;
}

export interface InstalledProduct {
  id: string;
  purchaseId: string;
  workspaceId: string;
  productId: string;
  installedAt: number;
  lastUsedAt?: number;
  config?: Record<string, unknown>;
  status: 'active' | 'uninstalled' | 'disabled';
  uninstallReason?: string;
}

export interface MarketplaceCommission {
  id: string;
  purchaseId: string;
  sellerId: string;
  grossCents: number;
  commissionRate: number;
  commissionCents: number;
  sellerNetCents: number;
  paymentProcessorFeeCents: number;
  status: CommissionStatus;
  paidAt?: number;
  payoutId?: string;
  createdAt: number;
}

export interface MarketplacePayout {
  id: string;
  sellerId: string;
  amountCents: number;
  currency: string;
  status: PayoutStatus;
  paymentReference?: string;
  requestedAt: number;
  approvedAt?: number;
  approvedBy?: string;
  paidAt?: number;
  failureReason?: string;
}
