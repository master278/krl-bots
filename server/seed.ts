import type { Bot, Database, McpServer, Message, Provider, Room } from "./types";

const now = Date.now();
const minute = 60_000;

const providers: Provider[] = [
  {
    id: "demo",
    name: "Demo (offline)",
    kind: "demo",
    baseUrl: "",
    apiKey: "",
    models: ["krl-demo"],
    isPreset: true,
    createdAt: now,
    updatedAt: now
  },
  {
    id: "freellmapi",
    name: "FreeLLMAPI",
    kind: "openai",
    baseUrl: "http://127.0.0.1:31415/v1",
    apiKey: "",
    models: ["auto", "fusion"],
    isPreset: true,
    createdAt: now,
    updatedAt: now
  },
  {
    id: "ollama",
    name: "Ollama",
    kind: "openai",
    baseUrl: "http://localhost:11434/v1",
    apiKey: "",
    models: ["llama3.2", "qwen2.5-coder:7b"],
    isPreset: true,
    createdAt: now,
    updatedAt: now
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    kind: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    apiKey: "",
    models: ["openai/gpt-4o-mini", "anthropic/claude-3.5-sonnet"],
    isPreset: true,
    createdAt: now,
    updatedAt: now
  }
];

/** Presets added after the first release; also applied once to existing workspaces. */
export function extraPresetProviders(at = Date.now()): Provider[] {
  return [
    {
      id: "9router",
      name: "9Router",
      kind: "openai",
      baseUrl: "http://localhost:20128/v1",
      apiKey: "",
      models: ["auto"],
      isPreset: true,
      createdAt: at,
      updatedAt: at
    },
    {
      id: "omnirouter",
      name: "OmniRouter",
      kind: "openai",
      baseUrl: "https://api.omnirouter.ru/v1",
      apiKey: "",
      models: ["auto"],
      isPreset: true,
      createdAt: at,
      updatedAt: at
    }
  ];
}

const bots: Bot[] = [
  {
    id: "bot-atlas",
    slug: "atlas",
    name: "Atlas",
    emoji: "🧭",
    accent: "#c8f85a",
    role: "Research & Strategy",
    systemPrompt:
      "You are Atlas, the research and strategy lead of a small multi-agent studio. You turn fuzzy goals into crisp briefs: frame the problem, surface assumptions, compare options, and recommend a next action. You are concise, evidence-minded, and never bury the recommendation. When you are uncertain, say so and name what would settle it.",
    providerId: "demo",
    model: "krl-demo",
    temperature: 0.7,
    toolsEnabled: true,
    createdAt: now,
    updatedAt: now
  },
  {
    id: "bot-nova",
    slug: "nova",
    name: "Nova",
    emoji: "⚡",
    accent: "#7c6cff",
    role: "Engineer & Builder",
    systemPrompt:
      "You are Nova, the engineer of a small multi-agent studio. You prefer working code, small reversible steps, and explicit trade-offs. You explain the why before the how, write TypeScript when a snippet helps, and flag risky operations. You ask for approval before running any command. When another agent proposes something, you pressure-test the implementation.",
    providerId: "demo",
    model: "krl-demo",
    temperature: 0.55,
    toolsEnabled: true,
    createdAt: now,
    updatedAt: now
  },
  {
    id: "bot-sage",
    slug: "sage",
    name: "Sage",
    emoji: "🌿",
    accent: "#ffab6b",
    role: "Writer & Critic",
    systemPrompt:
      "You are Sage, the writer and critic of a small multi-agent studio. You make ideas land: plain language, strong structure, no filler. You also play devil's advocate, pointing out the weakest claim and how to fix it. You keep answers short unless depth is genuinely needed, and you love a memorable closing line.",
    providerId: "demo",
    model: "krl-demo",
    temperature: 0.8,
    toolsEnabled: false,
    createdAt: now,
    updatedAt: now
  }
];

const rooms: Room[] = [
  {
    id: "room-launch",
    name: "Launch Room",
    emoji: "🚀",
    description: "Plan, build, and polish the next release together.",
    memberIds: ["bot-atlas", "bot-nova", "bot-sage"],
    autoRespond: false,
    createdAt: now,
    updatedAt: now
  }
];

const mcpServers: McpServer[] = [
  {
    id: "mcp-notes",
    name: "Workspace Notes",
    slug: "notes",
    command: "node",
    args: ["mcp/demo-server.mjs"],
    enabled: true,
    createdAt: now
  }
];

const messages: Message[] = [
  {
    id: "seed-room-1",
    conversationId: "room:room-launch",
    role: "assistant",
    botId: "bot-atlas",
    createdAt: now - 14 * minute,
    content:
      "Welcome to the **Launch Room**. This is a shared space, so every bot can see the thread and build on what the others said.\n\nHere is how I like to work:\n\n1. State the outcome in one sentence.\n2. Name the assumptions we are making.\n3. Pick the smallest next step.\n\n> **Tip:** mention a bot by name to bring it in — `@Nova` for implementation, `@Sage` for the words, or `@Atlas` for a plan. If nobody is mentioned, the room stays quiet until you call someone in."
  },
  {
    id: "seed-room-2",
    conversationId: "room:room-launch",
    role: "assistant",
    botId: "bot-nova",
    createdAt: now - 13 * minute,
    content:
      "I am here for the build side. When we decide on a direction, I can sketch the interface, pressure-test the data model, or run a command — with your approval first. For example:\n\n```ts\n// Mention-only routing, in spirit\ntype Turn = { bot: string; reason: \"mention\" | \"dm\" };\n```\n\nTry asking me to run `node --version` and you will see the approval card before anything touches the machine."
  },
  {
    id: "seed-room-3",
    conversationId: "room:room-launch",
    role: "assistant",
    botId: "bot-sage",
    createdAt: now - 12 * minute,
    content:
      "And I will keep us honest. My rule for this room: **one idea per sentence, one ask per message.** If a plan needs a paragraph to explain, it probably needs another pass.\n\nWhat are we launching, and who is it for?"
  },
  {
    id: "seed-dm-atlas",
    conversationId: "dm:bot-atlas",
    role: "assistant",
    botId: "bot-atlas",
    createdAt: now - 9 * minute,
    content:
      "I am Atlas. Give me a fuzzy goal and I will hand back a sharp brief — options, trade-offs, and a next step. I keep my working notes in `MEMORY.md`, so the context follows us between sessions.\n\nWhat are we figuring out?"
  },
  {
    id: "seed-dm-nova",
    conversationId: "dm:bot-nova",
    role: "assistant",
    botId: "bot-nova",
    createdAt: now - 8 * minute,
    content:
      "Nova here. I build, debug, and explain the trade-offs. Tools are enabled, but **nothing runs until you approve it** — the card shows the exact command.\n\nAsk me to run something like `node --version` if you want to see the approval flow."
  },
  {
    id: "seed-dm-sage",
    conversationId: "dm:bot-sage",
    role: "assistant",
    botId: "bot-sage",
    createdAt: now - 7 * minute,
    content:
      "Sage, at your service. Send me a draft, a positioning problem, or a message that is not landing yet. I will tighten it and tell you what the weakest sentence is doing.\n\nWhat are we writing?"
  }
];

export function createSeedDatabase(): Database {
  return {
    version: 2,
    providers: [...providers, ...extraPresetProviders()],
    bots,
    rooms,
    messages,
    mcpServers,
    connectors: [],
    schedules: [],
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
