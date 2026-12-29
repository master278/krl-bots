import type {
  AuditEntry,
  AuthUser,
  Bot,
  LicenseState,
  MarketplaceCategory,
  MarketplaceProduct,
  MarketplacePurchase,
  MarketplacePayout,
  InstalledProduct,
  ObservabilityStats,
  SellerProfile,
  Tool,
  BotFiles,
  Bootstrap,
  Connector,
  McpHealth,
  McpServer,
  McpToolInfo,
  Message,
  Provider,
  Room,
  RoomFiles,
  Schedule,
  SearchResult,
  SummarizeResult
} from "./types";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

const AUTH_TOKEN_KEY = "krl-bots:auth-token";
const AUTH_REFRESH_KEY = "krl-bots:auth-refresh";

export function getAuthToken(): string {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

export function getRefreshToken(): string {
  try {
    return localStorage.getItem(AUTH_REFRESH_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setAuthSession(session: { token: string; refreshToken: string } | null): void {
  try {
    if (session) {
      localStorage.setItem(AUTH_TOKEN_KEY, session.token);
      localStorage.setItem(AUTH_REFRESH_KEY, session.refreshToken);
    } else {
      localStorage.removeItem(AUTH_TOKEN_KEY);
      localStorage.removeItem(AUTH_REFRESH_KEY);
    }
  } catch {
    // storage unavailable (private mode); session stays in-memory for this request only
  }
}

let refreshPromise: Promise<boolean> | null = null;

async function refreshAccessToken(): Promise<boolean> {
  const refreshToken = getRefreshToken();
  if (!refreshToken) return false;
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const response = await fetch("/api/auth/refresh", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refreshToken })
        });
        if (!response.ok) {
          setAuthSession(null);
          return false;
        }
        const payload = (await response.json()) as { accessToken?: string; refreshToken?: string };
        if (!payload.accessToken || !payload.refreshToken) return false;
        setAuthSession({ token: payload.accessToken, refreshToken: payload.refreshToken });
        return true;
      } catch {
        return false;
      } finally {
        refreshPromise = null;
      }
    })();
  }
  return refreshPromise;
}

async function request<T>(path: string, init: RequestInit = {}, allowRefresh = true): Promise<T> {
  const token = getAuthToken();
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers ?? {})
    }
  });

  if (
    response.status === 401 &&
    allowRefresh &&
    !path.startsWith("/api/auth/") &&
    Boolean(getRefreshToken()) &&
    (await refreshAccessToken())
  ) {
    return request<T>(path, init, false);
  }

  const isJson = (response.headers.get("content-type") ?? "").includes("application/json");
  const payload = isJson ? await response.json() : await response.text();

  if (!response.ok) {
    const message =
      payload && typeof payload === "object" && "error" in payload
        ? String((payload as { error: unknown }).error)
        : `Request failed with HTTP ${response.status}`;
    throw new ApiError(message, response.status);
  }
  return payload as T;
}

function id(value: string): string {
  return encodeURIComponent(value);
}

export const api = {
  bootstrap: () => request<Bootstrap>("/api/bootstrap"),
  health: () => request<{ ok: boolean; version: string; storage?: string }>("/api/health"),

  messages: (conversationId: string) =>
    request<{ messages: Message[] }>(`/api/conversations/${id(conversationId)}/messages`),

  sendMessage: (conversationId: string, content: string) =>
    request<{ message: Message }>(`/api/conversations/${id(conversationId)}/messages`, {
      method: "POST",
      body: JSON.stringify({ content })
    }),

  stopGeneration: (conversationId: string) =>
    request<{ ok: boolean; stopped: boolean }>(`/api/conversations/${id(conversationId)}/stop`, {
      method: "POST",
      body: JSON.stringify({})
    }),

  exportUrl: (conversationId: string, format: "md" | "json") =>
    `/api/conversations/${id(conversationId)}/export?format=${format}`,

  search: (query: string) =>
    request<{ results: SearchResult[] }>(`/api/search?q=${encodeURIComponent(query)}`),

  rememberUrl: (input: {
    url: string;
    targetKind: "bot" | "room";
    targetId: string;
  }) =>
    request<{ ok: boolean; path: string; bytes: number; title?: string }>("/api/research/remember", {
      method: "POST",
      body: JSON.stringify(input)
    }),

  summarize: (conversationId: string, botId?: string) =>
    request<SummarizeResult>(`/api/conversations/${id(conversationId)}/summarize`, {
      method: "POST",
      body: JSON.stringify({ botId: botId ?? "" })
    }),

  decideTool: (messageId: string, toolCallId: string, approved: boolean, reason?: string) =>
    request<{ ok: boolean; approved: boolean }>(
      `/api/messages/${id(messageId)}/tool-calls/${id(toolCallId)}/decision`,
      { method: "POST", body: JSON.stringify({ approved, reason }) }
    ),

  regenerate: (messageId: string) =>
    request<{ ok: boolean; conversationId: string }>(`/api/messages/${id(messageId)}/regenerate`, {
      method: "POST",
      body: JSON.stringify({})
    }),

  editMessage: (messageId: string, content: string) =>
    request<{ ok: boolean; conversationId: string }>(`/api/messages/${id(messageId)}`, {
      method: "PATCH",
      body: JSON.stringify({ content })
    }),

  createBot: (input: Partial<Bot> & { name: string }) =>
    request<{ bot: Bot }>("/api/bots", { method: "POST", body: JSON.stringify(input) }),

  updateBot: (botId: string, patch: Partial<Bot>) =>
    request<{ bot: Bot }>(`/api/bots/${id(botId)}`, { method: "PATCH", body: JSON.stringify(patch) }),

  deleteBot: (botId: string) => request<{ ok: boolean }>(`/api/bots/${id(botId)}`, { method: "DELETE" }),

  botFiles: (botId: string) => request<BotFiles>(`/api/bots/${id(botId)}/files`),

  saveBotFile: (botId: string, kind: "agents" | "memory", content: string) =>
    request<{ ok: boolean; path: string; bytes: number }>(`/api/bots/${id(botId)}/files/${kind}`, {
      method: "PUT",
      body: JSON.stringify({ content })
    }),

  consolidateMemory: (botId: string) =>
    request<{ content: string; method: "model" | "local" }>(`/api/bots/${id(botId)}/consolidate`, {
      method: "POST",
      body: JSON.stringify({})
    }),

  createRoom: (input: {
    name: string;
    emoji: string;
    description: string;
    memberIds: string[];
    autoRespond: boolean;
  }) => request<{ room: Room }>("/api/rooms", { method: "POST", body: JSON.stringify(input) }),

  updateRoom: (roomId: string, patch: Partial<Room>) =>
    request<{ room: Room }>(`/api/rooms/${id(roomId)}`, { method: "PATCH", body: JSON.stringify(patch) }),

  deleteRoom: (roomId: string) => request<{ ok: boolean }>(`/api/rooms/${id(roomId)}`, { method: "DELETE" }),

  roomFiles: (roomId: string) => request<RoomFiles>(`/api/rooms/${id(roomId)}/files`),

  saveRoomNotes: (roomId: string, notes: string) =>
    request<{ ok: boolean; path: string; bytes: number }>(`/api/rooms/${id(roomId)}/files/notes`, {
      method: "PUT",
      body: JSON.stringify({ notes })
    }),

  createProvider: (input: {
    name: string;
    baseUrl: string;
    apiKey: string;
    models: string[];
    pricePerMTokIn?: number;
    pricePerMTokOut?: number;
  }) => request<{ provider: Provider }>("/api/providers", { method: "POST", body: JSON.stringify(input) }),

  updateProvider: (providerId: string, patch: Partial<Provider>) =>
    request<{ provider: Provider }>(`/api/providers/${id(providerId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch)
    }),

  deleteProvider: (providerId: string) =>
    request<{ ok: boolean }>(`/api/providers/${id(providerId)}`, { method: "DELETE" }),

  testProvider: (providerId: string) =>
    request<{ ok: boolean; latencyMs: number; models?: string[]; error?: string }>(
      `/api/providers/${id(providerId)}/test`,
      { method: "POST", body: JSON.stringify({}) }
    ),

  fetchModels: (providerId: string) =>
    request<{ models: string[] }>(`/api/providers/${id(providerId)}/models`, {
      method: "POST",
      body: JSON.stringify({})
    }),

  createMcpServer: (input: { name: string; command: string; args: string[]; enabled: boolean }) =>
    request<{ server: McpServer }>("/api/mcp/servers", { method: "POST", body: JSON.stringify(input) }),

  updateMcpServer: (serverId: string, patch: Partial<McpServer>) =>
    request<{ server: McpServer }>(`/api/mcp/servers/${id(serverId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch)
    }),

  deleteMcpServer: (serverId: string) =>
    request<{ ok: boolean }>(`/api/mcp/servers/${id(serverId)}`, { method: "DELETE" }),

  approveMcpServer: (serverId: string, approved: boolean) =>
    request<{ server: McpServer }>(`/api/mcp/servers/${id(serverId)}/approval`, {
      method: "POST",
      body: JSON.stringify({ approved })
    }),

  mcpTools: (serverId: string) =>
    request<{ ok: boolean; tools: McpToolInfo[]; error?: string }>(
      `/api/mcp/servers/${id(serverId)}/tools?force=1`
    ),

  createConnector: (input: {
    name: string;
    kind: Connector["kind"];
    baseUrl: string;
    authType: Connector["authType"];
    token: string;
    headerName?: string;
    enabled: boolean;
  }) => request<{ connector: Connector }>("/api/connectors", { method: "POST", body: JSON.stringify(input) }),

  updateConnector: (connectorId: string, patch: Partial<Connector>) =>
    request<{ connector: Connector }>(`/api/connectors/${id(connectorId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch)
    }),

  deleteConnector: (connectorId: string) =>
    request<{ ok: boolean }>(`/api/connectors/${id(connectorId)}`, { method: "DELETE" }),

  testConnector: (connectorId: string) =>
    request<{ ok: boolean; output: string; error?: string; exitCode?: number | null; durationMs?: number }>(
      `/api/connectors/${id(connectorId)}/test`,
      { method: "POST", body: JSON.stringify({}) }
    ),

  mcpHealth: () => request<{ servers: McpHealth[] }>("/api/mcp/health"),

  createTool: (input: {
    name: string;
    label: string;
    description: string;
    risk: string;
    params: Record<string, { type: string; description: string }>;
    enabled: boolean;
  }) => request<{ tool: Tool }>("/api/tools", { method: "POST", body: JSON.stringify(input) }),

  updateTool: (toolId: string, patch: Partial<Tool>) =>
    request<{ tool: Tool }>(`/api/tools/${id(toolId)}`, { method: "PATCH", body: JSON.stringify(patch) }),

  deleteTool: (toolId: string) =>
    request<{ ok: boolean }>(`/api/tools/${id(toolId)}`, { method: "DELETE" }),

  authRegister: (input: { email: string; password: string; displayName: string; role?: "buyer" | "seller" }) =>
    request<{ user: AuthUser; token: string; refreshToken: string }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(input)
    }),

  authLogin: (input: { email: string; password: string }) =>
    request<{ user: AuthUser; token: string; refreshToken: string }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(input)
    }),

  authMe: () => request<{ user: AuthUser }>("/api/auth/me"),

  authLogout: async () => {
    const refreshToken = getRefreshToken();
    try {
      await request<{ ok: boolean }>("/api/auth/logout", {
        method: "POST",
        body: JSON.stringify({ refreshToken })
      });
    } catch {
      // Local logout still succeeds if the server is unreachable.
    }
    setAuthSession(null);
  },

  marketplaceProducts: () =>
    request<{ products: MarketplaceProduct[] }>("/api/marketplace/products"),

  createProduct: (input: {
    name: string;
    description: string;
    category: MarketplaceCategory;
    priceCents: number;
    currency?: string;
    version?: string;
    fullDescription?: string;
  }) =>
    request<{ product: MarketplaceProduct }>("/api/marketplace/products", {
      method: "POST",
      body: JSON.stringify(input)
    }),

  deleteProduct: (productId: string) =>
    request<{ ok: boolean }>(`/api/marketplace/products/${id(productId)}`, { method: "DELETE" }),

  updateProduct: (productId: string, patch: Partial<MarketplaceProduct>) =>
    request<{ product: MarketplaceProduct }>(
      `/api/marketplace/products/${id(productId)}`,
      { method: "PATCH", body: JSON.stringify(patch) }
    ),

  registerSeller: (input: {
    displayName: string;
    email: string;
    country?: string;
    businessName?: string;
    businessDescription?: string;
  }) => request<{ seller: SellerProfile }>("/api/marketplace/sellers/register", {
    method: "POST",
    body: JSON.stringify(input)
  }),

  sellerProfile: () => request<{ seller: SellerProfile }>("/api/marketplace/sellers/me"),

  sellerProducts: () => request<{ products: MarketplaceProduct[] }>("/api/marketplace/sellers/me/products"),

  myPurchases: () => request<{ purchases: MarketplacePurchase[] }>("/api/marketplace/purchases/me"),

  adminProducts: () => request<{ products: MarketplaceProduct[] }>("/api/marketplace/admin/products"),

  adminUpdateProductStatus: (productId: string, status: MarketplaceProduct["status"], reason?: string) =>
    request<{ product: MarketplaceProduct }>(`/api/marketplace/admin/products/${id(productId)}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status, reason })
    }),

  adminSellers: () => request<{ sellers: SellerProfile[] }>("/api/marketplace/admin/sellers"),

  adminUpdateSellerStatus: (sellerId: string, status: SellerProfile["status"], reason?: string) =>
    request<{ seller: SellerProfile }>(`/api/marketplace/admin/sellers/${id(sellerId)}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status, reason })
    }),

  adminPayouts: () => request<{ payouts: MarketplacePayout[] }>("/api/marketplace/admin/payouts"),

  adminUpdatePayoutStatus: (payoutId: string, status: MarketplacePayout["status"], paymentReference?: string) =>
    request<{ payout: MarketplacePayout }>(`/api/marketplace/admin/payouts/${id(payoutId)}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status, paymentReference })
    }),

  observabilityStats: () => request<ObservabilityStats>("/api/observability/stats"),

  license: () => request<LicenseState>("/api/license"),

  activateLicense: (key: string) =>
    request<LicenseState>("/api/license", { method: "POST", body: JSON.stringify({ key }) }),

  removeLicense: () => request<LicenseState>("/api/license", { method: "DELETE" }),

  observabilityAudit: (limit = 100) =>
    request<{ audit: AuditEntry[]; total: number }>(`/api/observability/audit?limit=${limit}`),

  audit: (limit = 30) => request<{ entries: AuditEntry[] }>(`/api/audit?limit=${limit}`),

  schedules: () => request<{ schedules: Schedule[] }>("/api/schedules"),
  createSchedule: (input: Partial<Schedule> & { name: string; cron: string; conversationId: string; prompt: string }) =>
    request<{ schedule: Schedule }>("/api/schedules", { method: "POST", body: JSON.stringify(input) }),
  updateSchedule: (scheduleId: string, patch: Partial<Schedule>) =>
    request<{ schedule: Schedule }>(`/api/schedules/${id(scheduleId)}`, { method: "PATCH", body: JSON.stringify(patch) }),
  deleteSchedule: (scheduleId: string) => request<{ ok: boolean }>(`/api/schedules/${id(scheduleId)}`, { method: "DELETE" }),

  createPurchase: (input: { productId: string; checkoutSessionId?: string }) =>
    request<{ purchase: MarketplacePurchase; alreadyProcessed?: boolean }>("/api/marketplace/purchases", {
      method: "POST",
      body: JSON.stringify(input)
    }),

  runSchedule: (scheduleId: string) =>
    request<{ ok: boolean }>(`/api/schedules/${id(scheduleId)}/run`, { method: "POST", body: JSON.stringify({}) }),

  backup: async (passphrase?: string): Promise<Blob> => {
    const response = await fetch("/api/backup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passphrase: passphrase ?? "" })
    });
    if (!response.ok) {
      let message = `Request failed with HTTP ${response.status}`;
      try {
        const payload = (await response.json()) as { error?: unknown };
        if (payload?.error) message = String(payload.error);
      } catch {
        // keep the status message
      }
      throw new ApiError(message, response.status);
    }
    return response.blob();
  },

  restoreBackup: (bundle: unknown, passphrase?: string) =>
    request<{ ok: boolean; bots: number; messages: number }>("/api/backup/restore", {
      method: "POST",
      body: JSON.stringify({ bundle, passphrase: passphrase ?? "" })
    }),

  reorder: (input: { bots?: string[]; rooms?: string[] }) =>
    request<{ ok: boolean }>("/api/workspace/reorder", { method: "POST", body: JSON.stringify(input) }),

  importPackage: (input: {
    zipBuffer: string; // base64 encoded
    signature: string;
    purchaseId?: string;
    workspaceId?: string;
    productId?: string;
    approved?: boolean;
  }) => request<{ installedProduct: InstalledProduct }>("/api/marketplace/packages/import", {
    method: "POST",
    body: JSON.stringify(input)
  }),

  requestPayout: (sellerId: string) =>
    request<{ payout: MarketplacePayout }>("/api/marketplace/sellers/payouts/request", {
      method: "POST",
      body: JSON.stringify({ sellerId })
    })
};
