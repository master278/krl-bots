import type {
  Bot,
  ChatHistoryMessage,
  Provider,
  ProviderReply,
  ProviderToolCall,
  ToolDefinition
} from "./types";

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class GenerationStoppedError extends Error {
  constructor() {
    super("Stopped.");
    this.name = "GenerationStoppedError";
  }
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function base(provider: Provider): string {
  return provider.baseUrl.replace(/\/+$/, "");
}

function chatUrl(provider: Provider): string {
  const url = base(provider);
  return url.endsWith("/chat/completions") ? url : `${url}/chat/completions`;
}

function modelsUrl(provider: Provider): string {
  const url = base(provider);
  return url.endsWith("/models") ? url : `${url}/models`;
}

function authHeaders(provider: Provider): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (provider.apiKey.trim()) headers.Authorization = `Bearer ${provider.apiKey.trim()}`;
  if (provider.baseUrl.includes("openrouter.ai")) {
    headers["HTTP-Referer"] = "http://localhost:3000";
    headers["X-Title"] = "KRL BOTS";
  }
  return headers;
}

function normaliseContent(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part) return String((part as { text: unknown }).text ?? "");
        return "";
      })
      .join("");
  }
  return "";
}

/* ------------------------------------------------------------------ */
/* Offline demo provider                                               */
/* ------------------------------------------------------------------ */

function firstSentence(text: string, fallback: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return fallback;
  const match = clean.match(/^(.{18,160}?[.!?])(\s|$)/);
  return match ? match[1] : clean.slice(0, 150);
}

function extractCommand(text: string): string {
  const fenced = text.match(/`([^`\n]{2,160})`/);
  if (fenced) return fenced[1].trim();
  const after = text.match(/(?:run|execute)\s+(.+)$/i);
  if (after) return after[1].replace(/^["'`]|["'`]$/g, "").trim().slice(0, 160);
  return "node --version";
}

function demoAnswer(bot: Bot, userText: string, place: string, toolNote?: string): string {
  const topic = firstSentence(userText, "the next move");
  const lower = userText.toLowerCase();

  if (toolNote) {
    if (toolNote.includes("status=denied")) {
      return `Understood — I did not run anything. The approval gate held, and I will leave that action alone unless you ask for it again.

If you still want the result, tell me to try again and approve the card when it appears. If you would rather take a different path, give me the next goal.`;
    }
    if (toolNote.includes("status=error")) {
      return `The tool ran, but it came back with an error. Here is exactly what happened:

${toolNote}

**Read:** the failure is on the tool side, not a missing approval. I can retry with a narrower command, or we can inspect the path or permissions that caused it. Tell me which way you want to go.`;
    }
    return `Done — the tool finished, and here is what I took from it.

${toolNote}

**Read:** the command ran inside the local sandbox and the approval gate behaved as expected. Nothing else on the machine was touched.

**Next step:** tell me what you want to inspect or change next, and I will propose the exact command before anything runs.`;
  }

  if (!userText.trim()) {
    return `I am ${bot.name}, the ${bot.role.toLowerCase()} here. Give me a goal and I will turn it into a concrete next move.`;
  }

  if (/^(hi|hey|hello|yo|good (morning|evening)|what'?s up)\b/i.test(userText.trim())) {
    return `Hey — ${bot.name} here. I am the ${bot.role.toLowerCase()} in this workspace.

Good first moves:
- Give me one concrete outcome you want this week.
- Paste the messy version of the problem; I will find the shape in it.
- Mention a teammate when you want a second angle: \`@Atlas\`, \`@Nova\`, or \`@Sage\`.

What are we working on?`;
  }

  if (bot.slug === "nova") {
    const snippet = `type Turn = {
  speaker: "${bot.name}";
  intent: "build" | "review" | "ship";
  reversible: true;
};`;
    return `Let me make this concrete.

The core of “${topic}” is a sequencing problem before it is a coding problem. I would keep the first slice small and reversible.

\`\`\`ts
${snippet}
\`\`\`

**Trade-off:** the fast path gets a result today, but it couples the UI to the backend contract. The cleaner path costs one extra abstraction and pays for itself the second time we change the shape.

**I would do this next:**
1. Freeze the smallest interface that proves the idea.
2. Put the risky part behind one seam so it can be replaced.
3. Test the unhappy path before polishing the happy one.

If you want, ask me to run \`node --version\` — you will get an approval card first, and I will report exactly what came back.`;
  }

  if (bot.slug === "sage") {
    return `Here is the version that lands.

> **${topic.replace(/[.?!]$/, "")}.** That is the sentence. Everything else is support.

**What changed:**
- Cut the throat-clearing. The reader does not need the runway.
- Replaced the abstraction with one concrete image.
- Moved the ask to the end, where it has somewhere to land.

**The weakest line** is the promise. It is doing the most work and has the least evidence behind it. Either add one proof point or soften it from *will* to *can*.

**Try this closing line:** “Start with the smallest version you would be proud to show someone.”

Want me to tighten the full draft? Paste it and I will mark the three lines doing the least work.`;
  }

  if (bot.slug === "atlas") {
    return `Here is how I would frame it.

**Goal, in one line:** ${topic}

**What we know / assume**
- The outcome matters more than the tooling right now.
- We can learn more from one small release than from another week of planning.
- The biggest risk is scope drift, not technical feasibility.

**Options**
1. **Smallest proof** — ship one narrow slice, measure, then expand. Fast, low regret.
2. **Full build** — more complete, but the assumptions stay untested longer.
3. **Research sprint** — useful only if the unknown is genuinely external.

**Recommendation:** option 1. It buys evidence at the lowest cost and keeps the team honest.

**Next step:** write the one-sentence success test for the slice. If we cannot agree on that sentence, we are not ready to build.

${place.includes("Room") ? "**@Nova** can pressure-test the implementation; **@Sage** can sharpen the framing." : "Want me to turn this into a one-page brief?"}`;
  }

  if (lower.includes("memory")) {
    return `My memory is a real file on disk: \`MEMORY.md\` lives in this bot's own folder and is loaded on every turn.

- I append a compact note after each reply.
- You can edit the file directly in the inspector.
- **Consolidate** asks the model to compress the journal into durable facts; the offline provider falls back to a local summary.

That is the whole trick: context that survives the chat window.`;
  }

  return `Here is my read on “${topic}”.

**What matters most**
- Name the outcome before the method.
- Keep the first move small enough to reverse.
- Write down the assumption that would make the plan wrong.

**A useful next step:** turn the goal into a one-sentence test. If the test is fuzzy, the plan will be too.

${place.includes("Room") ? "Mention **@Nova** for the build pass or **@Sage** for the words." : "Want me to go one level deeper?"}`;
}

async function streamDemo(
  bot: Bot,
  userText: string,
  place: string,
  tools: ToolDefinition[],
  continuation: string | undefined,
  onDelta: (delta: string) => void,
  signal?: AbortSignal
): Promise<ProviderReply> {
  let text: string;
  let toolCalls: ProviderToolCall[] = [];

  if (continuation) {
    const compact = continuation.replace(/\s+/g, " ").trim().slice(0, 700);
    text = demoAnswer(bot, userText, place, `\`\`\`text\n${compact}\n\`\`\``);
  } else {
    const lower = userText.toLowerCase();
    const hasShell = tools.some((tool) => tool.function.name === "run_shell");
    const hasList = tools.some((tool) => tool.function.name === "list_files");
    const hasFetch = tools.some((tool) => tool.function.name === "fetch_url");
    const connectorTool = tools.find((tool) => tool.function.name === "connector_request");
    const connectorNames = (() => {
      const properties = (connectorTool?.function.parameters as { properties?: Record<string, unknown> } | undefined)
        ?.properties;
      const connectorParam = properties?.connector as { enum?: unknown } | undefined;
      return Array.isArray(connectorParam?.enum) ? connectorParam.enum.map(String) : [];
    })();
    const matchedConnector = connectorNames.find((name) => lower.includes(name.toLowerCase()));
    const wantsConnector =
      Boolean(connectorTool) &&
      Boolean(matchedConnector) &&
      /\b(connector|api|use|call|fetch|list|get|check|pull|request|shopify|github|slack|notion|stripe|linear)\b/.test(lower);
    const wantsShell = /\b(run|execute|shell|terminal|command)\b/.test(lower) || lower.includes("node --version");
    const wantsList = /\b(list|files|directory|folder)\b/.test(lower);
    const urlMatch = userText.match(/https?:\/\/[^\s"'<>)]+/);
    const wantsFetch = hasFetch && Boolean(urlMatch) && /\b(fetch|open|read|check|visit|load|get)\b/.test(lower);

    if (bot.toolsEnabled && wantsConnector && matchedConnector) {
      text = `I can call the **${matchedConnector}** connector for you. Approve the card and I will send the request and report exactly what came back.

**Request:** \`GET /\` on the ${matchedConnector} connector`;
      toolCalls = [
        {
          id: `call_${Math.random().toString(36).slice(2, 10)}`,
          name: "connector_request",
          arguments: { connector: matchedConnector, method: "GET", path: "/" }
        }
      ];
    } else if (bot.toolsEnabled && hasShell && wantsShell) {
      const command = extractCommand(userText);
      text = `I can check that. I am not going to run it on my own — here is the exact command, and it only runs if you approve it.

**Command:** \`${command}\`

Approve the card and I will report the output, the exit code, and what it means.`;
      toolCalls = [
        {
          id: `call_${Math.random().toString(36).slice(2, 10)}`,
          name: "run_shell",
          arguments: { command, timeout_sec: 20 }
        }
      ];
    } else if (bot.toolsEnabled && hasFetch && wantsFetch && urlMatch) {
      text = `I can read that page for you. Approve the fetch and I will summarize what is on it.

**URL:** \`${urlMatch[0]}\``;
      toolCalls = [
        {
          id: `call_${Math.random().toString(36).slice(2, 10)}`,
          name: "fetch_url",
          arguments: { url: urlMatch[0] }
        }
      ];
    } else if (bot.toolsEnabled && hasList && wantsList) {
      text = `I can look inside the sandbox workspace. Approve the read and I will list what is there — no writes, no commands.`;
      toolCalls = [
        {
          id: `call_${Math.random().toString(36).slice(2, 10)}`,
          name: "list_files",
          arguments: { path: "." }
        }
      ];
    } else {
      text = demoAnswer(bot, userText, place);
    }
  }

  // Word-by-word streaming gives the same feel as a real token stream.
  const chunks = text.match(/\S+\s*/g) ?? [text];
  for (const chunk of chunks) {
    if (signal?.aborted) throw new GenerationStoppedError();
    onDelta(chunk);
    await delay(14);
  }

  return { content: text, toolCalls };
}

/* ------------------------------------------------------------------ */
/* OpenAI-compatible provider                                          */
/* ------------------------------------------------------------------ */

interface RawToolAccumulator {
  id: string;
  name: string;
  arguments: string;
}

function parseArguments(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : { value: parsed };
  } catch {
    return { _raw: raw };
  }
}

export async function chatStream(
  provider: Provider,
  bot: Bot,
  messages: ChatHistoryMessage[],
  tools: ToolDefinition[],
  onDelta: (delta: string) => void,
  options: { continuation?: string; signal?: AbortSignal } = {}
): Promise<ProviderReply> {
  const lastUser = [...messages].reverse().find((message) => message.role === "user")?.content ?? "";
  if (provider.kind === "demo") {
    const place = messages.find((message) => message.role === "system")?.content ?? "";
    const reply = await streamDemo(bot, lastUser, place, tools, options.continuation, onDelta, options.signal);
    const promptChars = messages.reduce((total, message) => total + message.content.length, 0);
    return {
      ...reply,
      usage: { promptTokens: Math.max(1, Math.ceil(promptChars / 4)), completionTokens: estimateTokens(reply.content) }
    };
  }

  const controller = new AbortController();
  // Inactivity timeout: abort only when the provider stops sending data.
  const inactivityMs = Math.max(15, Number(process.env.KRL_BOTS_STREAM_TIMEOUT_SEC) || 120) * 1000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), inactivityMs);
  };
  arm();
  const external = options.signal;
  const forwardAbort = () => controller.abort();
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener("abort", forwardAbort, { once: true });
  }
  const model = bot.model || provider.models[0] || "default";

  try {
    const body: Record<string, unknown> = {
      model,
      messages,
      temperature: bot.temperature,
      stream: true,
      stream_options: { include_usage: true }
    };
    if (tools.length > 0) {
      body.tools = tools;
      body.tool_choice = "auto";
    }

    const send = () =>
      fetch(chatUrl(provider), {
        method: "POST",
        headers: authHeaders(provider),
        body: JSON.stringify(body),
        signal: controller.signal
      });

    let response = await send();
    if (!response.ok && (response.status === 400 || response.status === 422) && "stream_options" in body) {
      const detail = (await response.text()).slice(0, 500);
      if (/stream_options|include_usage|unrecognized|unknown|unsupported/i.test(detail) || detail.length === 0) {
        // Some OpenAI-compatible gateways reject stream options; retry once without them.
        delete body.stream_options;
        response = await send();
      } else {
        throw new Error(`${provider.name} returned HTTP ${response.status}. ${detail}`);
      }
    }

    if (!response.ok) {
      const detail = (await response.text()).slice(0, 500);
      throw new Error(`${provider.name} returned HTTP ${response.status}. ${detail}`);
    }

    const contentType = response.headers.get("content-type") ?? "";

    if (contentType.includes("application/json")) {
      const data = (await response.json()) as {
        choices?: Array<{
          message?: { content?: unknown; tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }> };
        }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const message = data.choices?.[0]?.message;
      const content = normaliseContent(message?.content);
      if (content) onDelta(content);
      const toolCalls = (message?.tool_calls ?? []).map((call, index) => ({
        id: call.id || `call_${index}`,
        name: call.function?.name || "unknown_tool",
        arguments: parseArguments(call.function?.arguments ?? "")
      }));
      return {
        content,
        toolCalls,
        usage: {
          promptTokens: data.usage?.prompt_tokens ?? estimateTokens(messages.map((m) => m.content).join(" ")),
          completionTokens: data.usage?.completion_tokens ?? estimateTokens(content)
        }
      };
    }

    if (!response.body) throw new Error(`${provider.name} returned an empty stream.`);

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let content = "";
    let usage: { promptTokens: number; completionTokens: number } | undefined;
    const toolMap = new Map<number, RawToolAccumulator>();

    const handleBlock = (block: string) => {
      const dataLines = block
        .split(/\r?\n/)
        .filter((line) => line.trim().startsWith("data:"))
        .map((line) => line.replace(/^\s*data:\s?/, ""));
      if (dataLines.length === 0) return;
      const raw = dataLines.join("\n").trim();
      if (!raw || raw === "[DONE]") return;
      let payload: {
        choices?: Array<{
          delta?: {
            content?: unknown;
            tool_calls?: Array<{
              index?: number;
              id?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
          message?: { content?: unknown };
        }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
        error?: { message?: string };
      };
      try {
        payload = JSON.parse(raw);
      } catch {
        return;
      }
      if (payload.error?.message) throw new Error(`${provider.name}: ${payload.error.message}`);
      if (payload.usage) {
        usage = {
          promptTokens: payload.usage.prompt_tokens ?? 0,
          completionTokens: payload.usage.completion_tokens ?? 0
        };
      }
      const choice = payload.choices?.[0];
      const delta = choice?.delta;
      const piece = normaliseContent(delta?.content) || normaliseContent(choice?.message?.content);
      if (piece) {
        content += piece;
        onDelta(piece);
      }
      for (const call of delta?.tool_calls ?? []) {
        const index = call.index ?? 0;
        const current = toolMap.get(index) ?? { id: "", name: "", arguments: "" };
        if (call.id) current.id = call.id;
        if (call.function?.name) current.name += call.function.name;
        if (call.function?.arguments) current.arguments += call.function.arguments;
        toolMap.set(index, current);
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      arm();
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? "";
      for (const block of blocks) handleBlock(block);
    }
    if (buffer.trim()) handleBlock(buffer);

    const toolCalls = [...toolMap.entries()]
      .sort(([a], [b]) => a - b)
      .map(([index, call]) => ({
        id: call.id || `call_${index}`,
        name: call.name || "unknown_tool",
        arguments: parseArguments(call.arguments)
      }))
      .slice(0, 4);

    return {
      content,
      toolCalls,
      usage: usage ?? {
        promptTokens: estimateTokens(messages.map((m) => m.content).join(" ")),
        completionTokens: estimateTokens(content)
      }
    };
  } catch (error) {
    if (error instanceof GenerationStoppedError) throw error;
    if (external?.aborted) throw new GenerationStoppedError();
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`${provider.name} stopped responding for ${Math.round(inactivityMs / 1000)} seconds.`, {
        cause: error
      });
    }
    throw error instanceof Error ? error : new Error(String(error));
  } finally {
    if (timer) clearTimeout(timer);
    if (external) external.removeEventListener("abort", forwardAbort);
  }
}

export async function chatNonStreaming(
  provider: Provider,
  model: string,
  messages: ChatHistoryMessage[],
  maxTokens = 900
): Promise<string> {
  if (provider.kind === "demo") {
    return "The demo provider cannot rewrite memory with a model. Use the local consolidation instead.";
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  try {
    const response = await fetch(chatUrl(provider), {
      method: "POST",
      headers: authHeaders(provider),
      body: JSON.stringify({
        model: model || provider.models[0] || "default",
        messages,
        temperature: 0.3,
        max_tokens: maxTokens,
        stream: false
      }),
      signal: controller.signal
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 400);
      throw new Error(`${provider.name} returned HTTP ${response.status}. ${detail}`);
    }
    const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
    return normaliseContent(data.choices?.[0]?.message?.content).trim();
  } finally {
    clearTimeout(timer);
  }
}

export async function listModels(provider: Provider): Promise<string[]> {
  if (provider.kind === "demo") return provider.models;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(modelsUrl(provider), {
      headers: authHeaders(provider),
      signal: controller.signal
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 240);
      throw new Error(`HTTP ${response.status}: ${detail}`);
    }
    const data = (await response.json()) as unknown;
    const list = Array.isArray(data)
      ? data
      : data && typeof data === "object" && "data" in data && Array.isArray((data as { data: unknown[] }).data)
        ? (data as { data: unknown[] }).data
        : [];
    return list
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && "id" in item) return String((item as { id: unknown }).id);
        return "";
      })
      .filter(Boolean);
  } finally {
    clearTimeout(timer);
  }
}
