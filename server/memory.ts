import fs from "node:fs";
import path from "node:path";
import type { Bot, Provider, Room } from "./types";
import { BOTS_DIR, ROOMS_DIR, TRASH_DIR, ensureDataDirs } from "./paths";
import { chatNonStreaming } from "./providers";

export type BotFileKind = "agents" | "memory";

const MEMORY_COMFORT_LIMIT = 12_000;

function assertInside(root: string, target: string): string {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(target);
  const rootKey = resolvedRoot.toLowerCase();
  const targetKey = resolved.toLowerCase();
  if (targetKey !== rootKey && !targetKey.startsWith(`${rootKey}${path.sep}`)) {
    throw new Error("Refusing to touch a folder outside the workspace data directory.");
  }
  return resolved;
}

export function botFolder(bot: Bot): string {
  return assertInside(BOTS_DIR, path.join(BOTS_DIR, bot.slug));
}

export function botFilePath(bot: Bot, kind: BotFileKind): string {
  return path.join(botFolder(bot), kind === "agents" ? "AGENTS.md" : "MEMORY.md");
}

const tailoredInstructions: Record<string, string[]> = {
  atlas: [
    "Lead with the recommendation, then the reasoning.",
    "Surface assumptions before comparing options.",
    "Prefer a small, testable next step over a grand plan."
  ],
  nova: [
    "Prefer working code and small reversible changes.",
    "Explain the trade-off before the implementation detail.",
    "Ask for approval before running any command; never assume a tool ran."
  ],
  sage: [
    "One idea per sentence. Cut anything that only decorates.",
    "Name the weakest claim and offer the fix.",
    "Close with the line you want the reader to remember."
  ]
};

export function agentTemplate(bot: Bot): string {
  const extra = tailoredInstructions[bot.slug] ?? [
    "Stay in character and keep your role visible in the work.",
    "State assumptions and ask when the goal is ambiguous.",
    "Use Markdown when structure helps the reader."
  ];
  return `# AGENTS.md — ${bot.name}

## Role
${bot.role}

## Operating instructions
${extra.map((line) => `- ${line}`).join("\n")}
- Keep your long-term notes in \`MEMORY.md\`; it is loaded with this file on every turn.
- You share a workspace with other agents. Be explicit about who you are addressing.
- Tool calls require a human approval card. Wait for the result before claiming it happened.

## Voice
Direct, warm, and free of filler. Markdown is welcome. Code fences are welcome when they earn their place.
`;
}

export function memoryTemplate(bot: Bot): string {
  const day = new Date().toISOString().slice(0, 10);
  return `# MEMORY.md — ${bot.name}

_${bot.name}'s long-term memory. Loaded into context automatically and updated after conversations._

## Facts
- Role: ${bot.role}
- Workspace member since ${day}.
- Works in the shared **Launch Room** with Atlas, Nova, and Sage.

## Journal
- ${day} — Workspace initialized as ${bot.name}, ${bot.role.toLowerCase()}.
`;
}

export function ensureBotFiles(bot: Bot): void {
  ensureDataDirs();
  fs.mkdirSync(botFolder(bot), { recursive: true });
  const agents = botFilePath(bot, "agents");
  const memory = botFilePath(bot, "memory");
  if (!fs.existsSync(agents)) fs.writeFileSync(agents, agentTemplate(bot), "utf8");
  if (!fs.existsSync(memory)) fs.writeFileSync(memory, memoryTemplate(bot), "utf8");
}

export function readBotFile(bot: Bot, kind: BotFileKind): string {
  const file = botFilePath(bot, kind);
  ensureBotFiles(bot);
  return fs.readFileSync(file, "utf8");
}

export function writeBotFile(bot: Bot, kind: BotFileKind, content: string): string {
  ensureDataDirs();
  fs.mkdirSync(botFolder(bot), { recursive: true });
  fs.writeFileSync(botFilePath(bot, kind), content, "utf8");
  return content;
}

function oneLine(text: string, limit: number): string {
  const clean = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length <= limit) return clean;
  return `${clean.slice(0, limit - 1).trimEnd()}…`;
}

function stamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Append a compact, human-readable note to MEMORY.md after a conversation.
 * Keeps the journal bounded so the file stays useful in context.
 */
export function appendMemory(bot: Bot, place: string, userText: string, assistantText: string): string {
  let content = readBotFile(bot, "memory");
  if (!content.includes("## Journal")) {
    content = `${content.trimEnd()}\n\n## Journal\n`;
  }

  const asked = oneLine(userText, 220);
  const answered = oneLine(assistantText, 280);
  const entry = `\n### ${stamp()} · ${place}\n- Asked: ${asked || "(no text)"}\n- Answered: ${answered || "(no text)"}\n`;

  // Insert at the end of the Journal section.
  content = `${content.trimEnd()}\n${entry}`;

  const journalAt = content.indexOf("## Journal");
  if (journalAt >= 0) {
    const head = content.slice(0, journalAt);
    const journal = content.slice(journalAt);
    const parts = journal.split(/\n(?=### )/);
    const intro = parts.shift() ?? "## Journal";
    const kept = parts.slice(-36);
    content = `${head}${intro.trimEnd()}\n${kept.join("\n")}\n`;
  }

  if (content.length > MEMORY_COMFORT_LIMIT) {
    // Memory outgrew its comfort zone: consolidate it locally so it stays useful in context.
    writeBotFile(bot, "memory", content);
    return consolidateMemoryDeterministic(bot);
  }

  return writeBotFile(bot, "memory", content);
}

function section(content: string, heading: string): string[] {
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim().toLowerCase() === `## ${heading}`.toLowerCase());
  if (start < 0) return [];
  const out: string[] = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^##\s+/.test(line)) break;
    if (line.trim()) out.push(line.trim());
  }
  return out;
}

export function consolidateMemoryDeterministic(bot: Bot): string {
  const current = readBotFile(bot, "memory");
  const facts = section(current, "Facts").filter((line) => line.startsWith("-"));
  const journalAt = current.indexOf("## Journal");
  const journal = journalAt >= 0 ? current.slice(journalAt) : "";
  const entries = journal.split(/\n(?=### )/).filter((part) => part.startsWith("### "));
  const recent = entries.slice(-10).flatMap((entry) => {
    const [heading, ...rest] = entry.split("\n");
    const asked = rest.find((line) => line.startsWith("- Asked:"));
    return [`- ${heading.replace(/^###\s*/, "")} — ${(asked ?? "").replace(/^- Asked:\s*/, "").trim()}`];
  });

  const content = `# MEMORY.md — ${bot.name}

_${bot.name}'s long-term memory. Consolidated locally from the working journal._

## Profile
- ${bot.role}
- ${facts.length > 0 ? facts[0].replace(/^-\s*/, "") : "A member of this workspace."}

## Durable context
${facts.length > 0 ? facts.slice(1).join("\n") : "- No durable facts recorded yet."}

## Recent conversations
${recent.length > 0 ? recent.join("\n") : "- No conversations recorded yet."}

## Journal
- ${new Date().toISOString().slice(0, 10)} — Memory consolidated (${entries.length} entries reviewed).
`;
  return writeBotFile(bot, "memory", content);
}

export async function consolidateMemory(bot: Bot, provider: Provider): Promise<{ content: string; method: "model" | "local" }> {
  const current = readBotFile(bot, "memory");
  if (provider.kind === "demo" || !provider.baseUrl) {
    return { content: consolidateMemoryDeterministic(bot), method: "local" };
  }

  const prompt = `You maintain the long-term memory file for an AI teammate named ${bot.name} (${bot.role}).

Rewrite the MEMORY.md below into a concise, durable memory that will be loaded into every future conversation.
Rules:
- Start with the exact heading "# MEMORY.md — ${bot.name}".
- Keep only durable facts, preferences, decisions, and open threads. Drop small talk and raw transcripts.
- Use short Markdown sections and bullets. Maximum 500 words.
- Do not invent facts. If something is uncertain, leave it out.
- Return ONLY the new MEMORY.md, no preamble or code fences.

Current MEMORY.md:
${current.slice(0, 14_000)}`;

  try {
    const text = await chatNonStreaming(provider, bot.model, [
      { role: "system", content: "You consolidate agent memory files. Output only Markdown." },
      { role: "user", content: prompt }
    ]);
    const trimmed = text.trim().replace(/^```(?:markdown)?\s*/i, "").replace(/```$/, "").trim();
    if (!trimmed.startsWith("# MEMORY.md")) throw new Error("Model returned an unexpected memory format");
    return { content: writeBotFile(bot, "memory", `${trimmed}\n`), method: "model" };
  } catch {
    return { content: consolidateMemoryDeterministic(bot), method: "local" };
  }
}

export function moveBotFolderToTrash(bot: Bot): void {
  ensureDataDirs();
  const source = botFolder(bot);
  if (!fs.existsSync(source)) return;
  const target = path.join(TRASH_DIR, `${bot.slug}-${Date.now()}`);
  try {
    fs.renameSync(source, target);
  } catch {
    // If a file is locked, leave the folder in place rather than destroying notes.
  }
}

/* ------------------------------------------------------------------ */
/* Room notes: a shared NOTES.md for every member of a room             */
/* ------------------------------------------------------------------ */

export function roomFolder(room: Room): string {
  return assertInside(ROOMS_DIR, path.join(ROOMS_DIR, room.id));
}

export function roomNotesPath(room: Room): string {
  return path.join(roomFolder(room), "NOTES.md");
}

export function roomNotesRelativePath(room: Room): string {
  return `data/rooms/${room.id}/NOTES.md`;
}

function roomTemplate(room: Room): string {
  const day = new Date().toISOString().slice(0, 10);
  return `# NOTES.md — ${room.name}

_Shared context for every agent in this room. Loaded into each member's prompt and updated after room activity._

## About
- ${room.description || "A shared room for multiple agents."}

## Journal
- ${day} — Room notes created.
`;
}

export function ensureRoomFiles(room: Room): void {
  ensureDataDirs();
  fs.mkdirSync(roomFolder(room), { recursive: true });
  const notes = roomNotesPath(room);
  if (!fs.existsSync(notes)) fs.writeFileSync(notes, roomTemplate(room), "utf8");
}

export function readRoomNotes(room: Room): string {
  ensureRoomFiles(room);
  return fs.readFileSync(roomNotesPath(room), "utf8");
}

export function writeRoomNotes(room: Room, content: string): string {
  ensureDataDirs();
  fs.mkdirSync(roomFolder(room), { recursive: true });
  fs.writeFileSync(roomNotesPath(room), content, "utf8");
  return content;
}

export function appendRoomNote(room: Room, speaker: string, userText: string, assistantText: string): string {
  let content = readRoomNotes(room);
  if (!content.includes("## Journal")) content = `${content.trimEnd()}\n\n## Journal\n`;
  const asked = oneLine(userText, 200);
  const answered = oneLine(assistantText, 240);
  content = `${content.trimEnd()}\n\n### ${stamp()} · ${speaker}\n- Asked: ${asked || "(no text)"}\n- Answered: ${answered || "(no text)"}\n`;

  const journalAt = content.indexOf("## Journal");
  if (journalAt >= 0) {
    const head = content.slice(0, journalAt);
    const journal = content.slice(journalAt);
    const parts = journal.split(/\n(?=### )/);
    const intro = parts.shift() ?? "## Journal";
    content = `${head}${intro.trimEnd()}\n${parts.slice(-24).join("\n")}\n`;
  }

  if (content.length > 10_000) {
    content = `${content.slice(0, 10_000).trimEnd()}\n\n_…older notes trimmed to keep the room focused._\n`;
  }
  return writeRoomNotes(room, content);
}
