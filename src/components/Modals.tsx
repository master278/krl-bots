import {
  Cable,
  Check,
  CircleAlert,
  Download,
  Loader2,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  Upload,
  X
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type {
  AuditEntry,
  AuthUser,
  Bot,
  Bootstrap,
  Connector,
  InstalledProduct,
  LicenseState,
  MarketplaceCategory,
  MarketplacePayout,
  MarketplaceProduct,
  McpServer,
  McpToolInfo,
  ObservabilityStats,
  Provider,
  Room,
  SellerProfile,
  Tool
} from "../lib/types";
import { api, ApiError, getAuthToken, setAuthSession } from "../lib/api";
import { Avatar } from "./Avatar";

/* ------------------------------------------------------------------ */
/* Shell                                                               */
/* ------------------------------------------------------------------ */

function Modal({
  title,
  subtitle,
  onClose,
  children,
  wide = false
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className={`modal ${wide ? "modal-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <div>
            <h3>{title}</h3>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close dialog">
            <X size={17} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

function ErrorLine({ children }: { children: ReactNode }) {
  return (
    <div className="form-error">
      <CircleAlert size={14} /> {children}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Create bot                                                          */
/* ------------------------------------------------------------------ */

const emojiChoices = ["🧭", "⚡", "🌿", "🤖", "🛠️", "🧠", "🪐", "🎯", "🧪", "📎"];
const accentChoices = ["#c8f85a", "#7c6cff", "#ffab6b", "#5ee0a0", "#f472b6", "#60a5fa", "#facc15", "#fb7185"];

const botTemplates = [
  {
    id: "researcher",
    label: "Researcher",
    emoji: "🧭",
    accent: "#c8f85a",
    role: "Research & Strategy",
    prompt:
      "You are a research and strategy lead. You turn fuzzy goals into crisp briefs: frame the problem, surface assumptions, compare options, and recommend a next action. Lead with the recommendation, then the reasoning."
  },
  {
    id: "engineer",
    label: "Engineer",
    emoji: "⚡",
    accent: "#7c6cff",
    role: "Engineer & Builder",
    prompt:
      "You are an engineer. You prefer working code, small reversible steps, and explicit trade-offs. Explain the why before the how, write TypeScript when a snippet helps, and ask for approval before running anything."
  },
  {
    id: "critic",
    label: "Critic",
    emoji: "🌿",
    accent: "#ffab6b",
    role: "Writer & Critic",
    prompt:
      "You are a writer and critic. You make ideas land: plain language, strong structure, no filler. You also play devil's advocate, naming the weakest claim and how to fix it."
  },
  {
    id: "qa",
    label: "QA",
    emoji: "🧪",
    accent: "#5ee0a0",
    role: "QA Companion",
    prompt:
      "You are a calm QA companion. You turn fuzzy requests into crisp test plans, list edge cases, and check work against the original goal before calling it done."
  }
];

export function CreateBotModal({
  boot,
  onClose,
  onCreated
}: {
  boot: Bootstrap;
  onClose: () => void;
  onCreated: (bot: Bot) => void;
}) {
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState("🤖");
  const [accent, setAccent] = useState(accentChoices[0]);
  const [role, setRole] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [providerId, setProviderId] = useState(boot.providers[0]?.id ?? "demo");
  const provider = boot.providers.find((item) => item.id === providerId) ?? boot.providers[0];
  const [model, setModel] = useState(provider?.models[0] ?? "krl-demo");
  const [toolsEnabled, setToolsEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setError("Give your bot a name.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api.createBot({
        name: name.trim(),
        emoji,
        accent,
        role: role.trim() || "Generalist",
        systemPrompt: systemPrompt.trim(),
        providerId,
        model: model.trim(),
        temperature: 0.7,
        toolsEnabled
      });
      onCreated(result.bot);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Create a bot"
      subtitle="Each bot gets its own persona, provider route, and Markdown memory folder."
      onClose={onClose}
      wide
    >
      <form className="modal-form" onSubmit={submit}>
        <div className="field">
          <label>Start from a template</label>
          <div className="template-row">
            {botTemplates.map((template) => (
              <button
                key={template.id}
                type="button"
                className="template-chip"
                onClick={() => {
                  setEmoji(template.emoji);
                  setAccent(template.accent);
                  setRole(template.role);
                  setSystemPrompt(template.prompt);
                }}
              >
                <span>{template.emoji}</span>
                {template.label}
              </button>
            ))}
            <button
              type="button"
              className="template-chip ghost"
              onClick={() => {
                setEmoji("🤖");
                setAccent(accentChoices[0]);
                setRole("");
                setSystemPrompt("");
              }}
            >
              Blank
            </button>
          </div>
        </div>

        <div className="field-row">
          <div className="field">
            <label htmlFor="new-bot-name">Name</label>
            <input
              id="new-bot-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Echo, Scout, Mira"
              autoFocus
              maxLength={40}
            />
          </div>
          <div className="field">
            <label htmlFor="new-bot-role">Role</label>
            <input
              id="new-bot-role"
              value={role}
              onChange={(event) => setRole(event.target.value)}
              placeholder="e.g. Data analyst"
              maxLength={80}
            />
          </div>
        </div>

        <div className="field">
          <label>Avatar</label>
          <div className="emoji-row">
            {emojiChoices.map((choice) => (
              <button
                key={choice}
                type="button"
                className={`emoji-choice ${emoji === choice ? "active" : ""}`}
                onClick={() => setEmoji(choice)}
              >
                {choice}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label>Accent</label>
          <div className="accent-row">
            {accentChoices.map((choice) => (
              <button
                key={choice}
                type="button"
                className={`accent-dot ${accent === choice ? "active" : ""}`}
                style={{ background: choice }}
                onClick={() => setAccent(choice)}
                aria-label={`Accent ${choice}`}
              />
            ))}
          </div>
        </div>

        <div className="field">
          <label htmlFor="new-bot-prompt">Persona prompt</label>
          <textarea
            id="new-bot-prompt"
            value={systemPrompt}
            onChange={(event) => setSystemPrompt(event.target.value)}
            rows={4}
            placeholder="How should this bot think and speak? Leave blank for a sensible generalist."
          />
        </div>

        <div className="field-row">
          <div className="field">
            <label htmlFor="new-bot-provider">Provider</label>
            <select
              id="new-bot-provider"
              value={providerId}
              onChange={(event) => {
                const next = boot.providers.find((item) => item.id === event.target.value);
                setProviderId(event.target.value);
                setModel(next?.models[0] ?? "");
              }}
            >
              {boot.providers.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="new-bot-model">Model</label>
            <input
              id="new-bot-model"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              list="new-bot-models"
            />
            <datalist id="new-bot-models">
              {(provider?.models ?? []).map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          </div>
        </div>

        <label className="toggle-row">
          <span>
            <strong>Allow tool requests</strong>
            <small>Shell, sandbox files, and MCP. Every call requires an approval card.</small>
          </span>
          <button
            type="button"
            className={`switch ${toolsEnabled ? "on" : ""}`}
            onClick={() => setToolsEnabled((value) => !value)}
            aria-pressed={toolsEnabled}
            aria-label="Toggle tools"
          >
            <span />
          </button>
        </label>

        {error && <ErrorLine>{error}</ErrorLine>}

        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? <Loader2 size={14} className="spin" /> : <Plus size={14} />}
            Create bot
          </button>
        </div>
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Create room                                                         */
/* ------------------------------------------------------------------ */

export function CreateRoomModal({
  boot,
  onClose,
  onCreated
}: {
  boot: Bootstrap;
  onClose: () => void;
  onCreated: (room: Room) => void;
}) {
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState("💬");
  const [description, setDescription] = useState("");
  const [memberIds, setMemberIds] = useState<string[]>(boot.bots.slice(0, 3).map((bot) => bot.id));
  const [autoRespond, setAutoRespond] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleMember(id: string) {
    setMemberIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setError("Give the room a name.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api.createRoom({
        name: name.trim(),
        emoji,
        description: description.trim() || "A shared room for multiple agents.",
        memberIds,
        autoRespond
      });
      onCreated(result.room);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Create a room" subtitle="Rooms are shared threads. Bots reply when mentioned (or automatically, if you prefer)." onClose={onClose} wide>
      <form className="modal-form" onSubmit={submit}>
        <div className="field-row">
          <div className="field field-emoji">
            <label htmlFor="room-emoji">Icon</label>
            <input id="room-emoji" value={emoji} onChange={(event) => setEmoji(event.target.value)} maxLength={8} />
          </div>
          <div className="field">
            <label htmlFor="room-name">Room name</label>
            <input
              id="room-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Product Lab"
              autoFocus
              maxLength={40}
            />
          </div>
        </div>

        <div className="field">
          <label htmlFor="room-desc">Description</label>
          <input
            id="room-desc"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What is this room for?"
            maxLength={240}
          />
        </div>

        <div className="field">
          <label>Members</label>
          <div className="member-picker">
            {boot.bots.map((bot) => {
              const selected = memberIds.includes(bot.id);
              return (
                <button
                  key={bot.id}
                  type="button"
                  className={`member-choice ${selected ? "selected" : ""}`}
                  onClick={() => toggleMember(bot.id)}
                  style={{ "--accent": bot.accent } as React.CSSProperties}
                >
                  <Avatar emoji={bot.emoji} name={bot.name} accent={bot.accent} size="xs" />
                  <span>
                    <strong>{bot.name}</strong>
                    <small>{bot.role}</small>
                  </span>
                  <span className={`member-check ${selected ? "on" : ""}`}>{selected && <Check size={11} />}</span>
                </button>
              );
            })}
            {boot.bots.length === 0 && <p className="muted-note">Create a bot first.</p>}
          </div>
        </div>

        <label className="toggle-row">
          <span>
            <strong>Auto-reply without a mention</strong>
            <small>Off by default: rooms are mention-only so agents do not talk over each other.</small>
          </span>
          <button
            type="button"
            className={`switch ${autoRespond ? "on" : ""}`}
            onClick={() => setAutoRespond((value) => !value)}
            aria-pressed={autoRespond}
            aria-label="Toggle auto reply"
          >
            <span />
          </button>
        </label>

        {error && <ErrorLine>{error}</ErrorLine>}

        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || memberIds.length === 0}>
            {busy ? <Loader2 size={14} className="spin" /> : <Plus size={14} />}
            Create room
          </button>
        </div>
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Providers                                                           */
/* ------------------------------------------------------------------ */

export function ProvidersModal({
  providers,
  onClose,
  onSaved,
  onDeleted
}: {
  providers: Provider[];
  onClose: () => void;
  onSaved: (provider: Provider) => void;
  onDeleted: (providerId: string) => void;
}) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [models, setModels] = useState("");
  const [priceIn, setPriceIn] = useState("");
  const [priceOut, setPriceOut] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<Record<string, { state: "loading" | "ok" | "fail"; text: string }>>({});
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  function startNew() {
    setEditing("new");
    setName("");
    setBaseUrl("");
    setApiKey("");
    setModels("");
    setPriceIn("");
    setPriceOut("");
    setError(null);
  }

  function startEdit(provider: Provider) {
    setEditing(provider.id);
    setName(provider.name);
    setBaseUrl(provider.baseUrl);
    setApiKey("");
    setModels(provider.models.join(", "));
    setPriceIn(provider.pricePerMTokIn ? String(provider.pricePerMTokIn) : "");
    setPriceOut(provider.pricePerMTokOut ? String(provider.pricePerMTokOut) : "");
    setError(null);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const modelList = models.split(",").map((item) => item.trim()).filter(Boolean);
      const payload = {
        name: name.trim(),
        baseUrl: baseUrl.trim(),
        models: modelList,
        pricePerMTokIn: Number(priceIn) || 0,
        pricePerMTokOut: Number(priceOut) || 0
      };
      if (editing === "new") {
        const result = await api.createProvider({ ...payload, apiKey });
        onSaved(result.provider);
      } else if (editing) {
        // An empty field keeps the stored key; only a typed key replaces it.
        const result = await api.updateProvider(editing, { ...payload, ...(apiKey.trim() ? { apiKey } : {}) });
        onSaved(result.provider);
      }
      setEditing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function test(provider: Provider) {
    setTestResult((current) => ({ ...current, [provider.id]: { state: "loading", text: "Testing…" } }));
    try {
      const result = await api.testProvider(provider.id);
      setTestResult((current) => ({
        ...current,
        [provider.id]: result.ok
          ? { state: "ok", text: `Connected · ${result.latencyMs} ms · ${result.models?.length ?? 0} models` }
          : { state: "fail", text: result.error ?? "Could not connect" }
      }));
    } catch (err) {
      setTestResult((current) => ({
        ...current,
        [provider.id]: { state: "fail", text: err instanceof Error ? err.message : String(err) }
      }));
    }
  }

  async function fetchModels(provider: Provider) {
    setTestResult((current) => ({ ...current, [provider.id]: { state: "loading", text: "Fetching models…" } }));
    try {
      const result = await api.fetchModels(provider.id);
      onSaved({ ...provider, models: result.models });
      setTestResult((current) => ({
        ...current,
        [provider.id]: { state: "ok", text: `Found ${result.models.length} models` }
      }));
    } catch (err) {
      setTestResult((current) => ({
        ...current,
        [provider.id]: { state: "fail", text: err instanceof Error ? err.message : String(err) }
      }));
    }
  }

  async function remove(provider: Provider) {
    if (confirmDelete !== provider.id) {
      setConfirmDelete(provider.id);
      return;
    }
    try {
      await api.deleteProvider(provider.id);
      onDeleted(provider.id);
      setConfirmDelete(null);
    } catch (err) {
      setTestResult((current) => ({
        ...current,
        [provider.id]: { state: "fail", text: err instanceof Error ? err.message : String(err) }
      }));
      setConfirmDelete(null);
    }
  }

  return (
    <Modal
      title="Providers & routing"
      subtitle="Any OpenAI-compatible endpoint works: FreeLLMAPI, Ollama, OpenRouter, LM Studio, vLLM, or your own gateway."
      onClose={onClose}
      wide
    >
      <div className="modal-toolbar">
        <div className="toolbar-note">
          <Server size={14} /> {providers.length} provider{providers.length === 1 ? "" : "s"} · keys stay in the local data store
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={startNew}>
          <Plus size={13} /> Add provider
        </button>
      </div>

      {editing && (
        <form className="inline-form" onSubmit={save}>
          <div className="inline-form-head">
            <strong>{editing === "new" ? "New provider" : "Edit provider"}</strong>
            <button type="button" className="icon-btn" onClick={() => setEditing(null)} aria-label="Cancel edit">
              <X size={15} />
            </button>
          </div>
          <div className="field-row">
            <div className="field">
              <label>Name</label>
              <input value={name} onChange={(event) => setName(event.target.value)} placeholder="My gateway" autoFocus />
            </div>
            <div className="field">
              <label>Base URL</label>
              <input
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.target.value)}
                placeholder="http://localhost:11434/v1"
              />
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <label>API key</label>
              <input
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder={editing === "new" ? "optional for local endpoints" : "unchanged · type to replace"}
                autoComplete="off"
              />
            </div>
            <div className="field">
              <label>Models</label>
              <input value={models} onChange={(event) => setModels(event.target.value)} placeholder="auto, llama3.2, …" />
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <label>Price · $ / 1M input tokens</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={priceIn}
                onChange={(event) => setPriceIn(event.target.value)}
                placeholder="0"
              />
            </div>
            <div className="field">
              <label>Price · $ / 1M output tokens</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={priceOut}
                onChange={(event) => setPriceOut(event.target.value)}
                placeholder="0"
              />
            </div>
          </div>
          {error && <ErrorLine>{error}</ErrorLine>}
          <div className="inline-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? <Loader2 size={13} className="spin" /> : <Check size={13} />} Save provider
            </button>
          </div>
        </form>
      )}

      <div className="provider-list">
        {providers.map((provider) => {
          const result = testResult[provider.id];
          return (
            <div key={provider.id} className="provider-card">
              <div className="provider-main">
                <div className="provider-logo">{provider.kind === "demo" ? "◈" : "◎"}</div>
                <div className="provider-info">
                  <div className="provider-name">
                    {provider.name}
                    {provider.isPreset && <span className="preset-chip">preset</span>}
                    <span className={`provider-kind ${provider.kind}`}>{provider.kind === "demo" ? "offline" : "openai-compatible"}</span>
                  </div>
                  <code>{provider.baseUrl || "built into the app — no network"}</code>
                  <div className="provider-models">
                    {provider.models.slice(0, 4).map((model) => (
                      <span key={model}>{model}</span>
                    ))}
                    {provider.models.length > 4 && <span>+{provider.models.length - 4}</span>}
                  </div>
                  {(provider.pricePerMTokIn || provider.pricePerMTokOut) && (
                    <div className="provider-pricing">
                      ${provider.pricePerMTokIn ?? 0}/1M in · ${provider.pricePerMTokOut ?? 0}/1M out
                    </div>
                  )}
                  {result && (
                    <div className={`test-line ${result.state}`}>
                      {result.state === "loading" && <Loader2 size={11} className="spin" />}
                      {result.state === "ok" && <Check size={11} />}
                      {result.state === "fail" && <CircleAlert size={11} />}
                      {result.text}
                    </div>
                  )}
                </div>
              </div>
              <div className="provider-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void test(provider)}>
                  <RefreshCw size={12} /> Test
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void fetchModels(provider)}>
                  Fetch models
                </button>
                <button type="button" className="icon-btn" onClick={() => startEdit(provider)} aria-label={`Edit ${provider.name}`}>
                  <Pencil size={14} />
                </button>
                {provider.kind !== "demo" && (
                  <button
                    type="button"
                    className={`icon-btn danger-text ${confirmDelete === provider.id ? "armed" : ""}`}
                    onClick={() => void remove(provider)}
                    aria-label={`Delete ${provider.name}`}
                    title={confirmDelete === provider.id ? "Click again to confirm" : "Delete"}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="modal-footnote">
        FreeLLMAPI is preloaded at <code>http://127.0.0.1:31415/v1</code>. Ollama is preloaded at{" "}
        <code>http://localhost:11434/v1</code>. Add a key to route a bot to a hosted model.
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* MCP                                                                 */
/* ------------------------------------------------------------------ */

export function McpModal({
  servers,
  onClose,
  onSaved,
  onDeleted
}: {
  servers: McpServer[];
  onClose: () => void;
  onSaved: (server: McpServer) => void;
  onDeleted: (serverId: string) => void;
}) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [name, setName] = useState("");
  const [command, setCommand] = useState("npx");
  const [args, setArgs] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [discovery, setDiscovery] = useState<Record<string, { loading: boolean; tools?: McpToolInfo[]; error?: string }>>({});
  const [health, setHealth] = useState<Record<string, { ok: boolean; toolCount: number; error?: string }>>({});
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  useEffect(() => {
    api
      .mcpHealth()
      .then((data) =>
        setHealth(Object.fromEntries(data.servers.map((server) => [server.id, server])))
      )
      .catch(() => undefined);
  }, []);

  function startNew() {
    setEditing("new");
    setName("");
    setCommand("npx");
    setArgs("");
    setEnabled(true);
    setError(null);
  }

  function startEdit(server: McpServer) {
    setEditing(server.id);
    setName(server.name);
    setCommand(server.command);
    setArgs(server.args.join(" "));
    setEnabled(server.enabled);
    setError(null);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const argList = args
        .match(/(?:[^\s"]+|"[^"]*")+/g)
        ?.map((item) => item.replace(/^"|"$/g, "")) ?? [];
      if (editing === "new") {
        const result = await api.createMcpServer({ name: name.trim(), command: command.trim(), args: argList, enabled });
        onSaved(result.server);
      } else if (editing) {
        const result = await api.updateMcpServer(editing, {
          name: name.trim(),
          command: command.trim(),
          args: argList,
          enabled
        });
        onSaved(result.server);
      }
      setEditing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggle(server: McpServer) {
    try {
      const result = await api.updateMcpServer(server.id, { enabled: !server.enabled });
      onSaved(result.server);
    } catch (err) {
      setDiscovery((current) => ({
        ...current,
        [server.id]: { loading: false, error: err instanceof Error ? err.message : String(err) }
      }));
    }
  }

  async function approve(server: McpServer, approved: boolean) {
    try {
      const result = await api.approveMcpServer(server.id, approved);
      onSaved(result.server);
      setDiscovery((current) => {
        const next = { ...current };
        delete next[server.id];
        return next;
      });
    } catch (err) {
      setDiscovery((current) => ({
        ...current,
        [server.id]: { loading: false, error: err instanceof Error ? err.message : String(err) }
      }));
    }
  }

  async function discover(server: McpServer) {
    setDiscovery((current) => ({ ...current, [server.id]: { loading: true } }));
    try {
      const result = await api.mcpTools(server.id);
      setDiscovery((current) => ({
        ...current,
        [server.id]: { loading: false, tools: result.tools, error: result.error }
      }));
    } catch (err) {
      setDiscovery((current) => ({
        ...current,
        [server.id]: { loading: false, error: err instanceof Error ? err.message : String(err) }
      }));
    }
  }

  async function remove(server: McpServer) {
    if (confirmDelete !== server.id) {
      setConfirmDelete(server.id);
      return;
    }
    try {
      await api.deleteMcpServer(server.id);
      onDeleted(server.id);
      setConfirmDelete(null);
    } catch (err) {
      setDiscovery((current) => ({
        ...current,
        [server.id]: { loading: false, error: err instanceof Error ? err.message : String(err) }
      }));
      setConfirmDelete(null);
    }
  }

  return (
    <Modal
      title="MCP servers"
      subtitle="Connect stdio MCP servers. Their tools appear to agents and run only after an approval card."
      onClose={onClose}
      wide
    >
      <div className="modal-toolbar">
        <div className="toolbar-note">
          <Plug size={14} /> {servers.length} server{servers.length === 1 ? "" : "s"} · spawned locally
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={startNew}>
          <Plus size={13} /> Add server
        </button>
      </div>

      {editing && (
        <form className="inline-form" onSubmit={save}>
          <div className="inline-form-head">
            <strong>{editing === "new" ? "New MCP server" : "Edit MCP server"}</strong>
            <button type="button" className="icon-btn" onClick={() => setEditing(null)} aria-label="Cancel edit">
              <X size={15} />
            </button>
          </div>
          <div className="field-row">
            <div className="field">
              <label>Name</label>
              <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Workspace Notes" autoFocus />
            </div>
            <div className="field">
              <label>Command</label>
              <input value={command} onChange={(event) => setCommand(event.target.value)} placeholder="node" />
            </div>
          </div>
          <div className="field">
            <label>Arguments</label>
            <input value={args} onChange={(event) => setArgs(event.target.value)} placeholder="mcp/demo-server.mjs" />
            <span className="field-hint">Space separated. Relative paths resolve from the app folder.</span>
          </div>
          <label className="toggle-row compact">
            <span>
              <strong>Enabled</strong>
              <small>Disabled servers expose no tools.</small>
            </span>
            <button
              type="button"
              className={`switch ${enabled ? "on" : ""}`}
              onClick={() => setEnabled((value) => !value)}
              aria-pressed={enabled}
              aria-label="Toggle server"
            >
              <span />
            </button>
          </label>
          {error && <ErrorLine>{error}</ErrorLine>}
          <div className="inline-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? <Loader2 size={13} className="spin" /> : <Check size={13} />} Save server
            </button>
          </div>
        </form>
      )}

      <div className="mcp-manage-list">
        {servers.map((server) => {
          const state = discovery[server.id];
          const approval = server.approvedSignature
            ? { label: "Approved", className: "approved" }
            : server.rejectedSignature
              ? { label: "Rejected", className: "rejected" }
              : { label: "Needs approval", className: "pending" };
          return (
            <div key={server.id} className={`mcp-manage ${server.enabled ? "" : "disabled"}`}>
              <div className="mcp-manage-head">
                <span
                  className={`mcp-dot ${
                    health[server.id] ? (health[server.id].ok ? "ok" : "bad") : server.enabled ? "on" : ""
                  }`}
                  title={
                    health[server.id]
                      ? health[server.id].ok
                        ? `${health[server.id].toolCount} tools`
                        : health[server.id].error
                      : undefined
                  }
                />
                <div className="mcp-manage-info">
                  <strong>{server.name}</strong>
                  <code>
                    {server.command} {server.args.join(" ")}
                  </code>
                  <span className={`mcp-approval ${approval.className}`}>{approval.label}</span>
                </div>
                <div className="mcp-manage-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void approve(server, !server.approvedSignature)}
                  >
                    {server.approvedSignature ? <X size={12} /> : <Check size={12} />}
                    {server.approvedSignature ? "Reject" : "Approve & run"}
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => void discover(server)}>
                    {state?.loading ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />} Discover
                  </button>
                  <button type="button" className="icon-btn" onClick={() => startEdit(server)} aria-label={`Edit ${server.name}`}>
                    <Pencil size={14} />
                  </button>
                  <button
                    type="button"
                    className={`icon-btn danger-text ${confirmDelete === server.id ? "armed" : ""}`}
                    onClick={() => void remove(server)}
                    aria-label={`Delete ${server.name}`}
                    title={confirmDelete === server.id ? "Click again to confirm" : "Delete"}
                  >
                    <Trash2 size={14} />
                  </button>
                  <button
                    type="button"
                    className={`switch small ${server.enabled ? "on" : ""}`}
                    onClick={() => void toggle(server)}
                    aria-pressed={server.enabled}
                    aria-label="Toggle server"
                  >
                    <span />
                  </button>
                </div>
              </div>
              {state?.error && <div className="mcp-error">{state.error}</div>}
              {state?.tools && (
                <div className="mcp-tools">
                  {state.tools.length === 0 && <div className="mcp-empty">No tools returned.</div>}
                  {state.tools.map((tool) => (
                    <div key={tool.name}>
                      <code>{tool.name}</code>
                      <span>{tool.description}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="modal-footnote">
        The seeded <strong>Workspace Notes</strong> server ships in <code>mcp/demo-server.mjs</code>. Servers run only
        after you approve their exact command and arguments; changing either requires approval again, and restored
        backups start unapproved.
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Tools                                                                 */

/** Modal for managing custom plugin tools stored in the workspace DB. */
export function ToolsModal({
  tools,
  onClose,
  onSaved,
  onDeleted
}: {
  tools: Tool[];
  onClose: () => void;
  onSaved: (tool: Tool) => void;
  onDeleted: (toolId: string) => void;
}) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const [description, setDescription] = useState("");
  const [risk, setRisk] = useState("");
  const [paramsText, setParamsText] = useState("{}");
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function startNew() {
    setEditing("new");
    setName("");
    setLabel("");
    setDescription("");
    setRisk("");
    setParamsText("{}");
    setEnabled(true);
    setError(null);
  }

  function startEdit(tool: Tool) {
    setEditing(tool.id);
    setName(tool.name);
    setLabel(tool.label);
    setDescription(tool.description);
    setRisk(tool.risk);
    setParamsText(JSON.stringify(tool.params ?? {}, null, 2));
    setEnabled(tool.enabled);
    setError(null);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    let params: Record<string, { type: string; description: string }>;
    try {
      const parsed = paramsText.trim() ? (JSON.parse(paramsText) as unknown) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("not an object");
      }
      params = {};
      for (const [key, raw] of Object.entries(parsed as Record<string, unknown>)) {
        const def = (raw && typeof raw === "object" ? raw : {}) as { type?: unknown; description?: unknown };
        params[key] = {
          type: typeof def.type === "string" && def.type ? def.type : "string",
          description: typeof def.description === "string" ? def.description : ""
        };
      }
    } catch {
      setError('Parameters must be a JSON object like { "path": { "type": "string", "description": "File path" } }.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const payload = {
        name: name.trim(),
        label: label.trim(),
        description: description.trim(),
        risk: risk.trim(),
        params,
        enabled
      };
      if (editing === "new") {
        const result = await api.createTool(payload);
        onSaved(result.tool);
      } else if (editing) {
        const result = await api.updateTool(editing, payload);
        onSaved(result.tool);
      }
      setEditing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(tool: Tool) {
    if (!window.confirm(`Delete tool "${tool.name}"? This cannot be undone.`)) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteTool(tool.id);
      onDeleted(tool.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Custom Tools" subtitle="Declare plugin tools that are offered to the LLM" onClose={onClose} wide>
      {error && <ErrorLine>{error}</ErrorLine>}
      {busy && <p className="muted">Saving…</p>}

      {editing === null && (
        <>
          <div className="form-actions">
            <button type="button" className="btn btn-primary" onClick={startNew}>
              <Plus size={15} /> New tool
            </button>
          </div>
          {tools.length === 0 ? (
            <p className="muted">
              No custom tools yet. Add one to include it in the LLM toolset; calls still require your approval.
            </p>
          ) : (
            <div className="mcp-tools">
              {tools.map((tool) => (
                <div key={tool.id} className="mcp-tool">
                  <div>
                    <strong>{tool.name}</strong> <code>{tool.name}</code>
                    {!tool.enabled && <span className="muted"> (disabled)</span>}
                    <p className="muted">{tool.description}</p>
                    {tool.risk && <p className="muted">Risk: {tool.risk}</p>}
                  </div>
                  <div className="form-actions">
                    <button type="button" className="btn btn-ghost" onClick={() => startEdit(tool)}>
                      <Pencil size={14} /> Edit
                    </button>
                    <button type="button" className="btn btn-ghost" onClick={() => void remove(tool)}>
                      <Trash2 size={14} /> Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {editing !== null && (
        <>
          <form id="tool-form" onSubmit={save}>
            <div className="form-group">
              <label>Name</label>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. read_markdown" required />
            </div>
            <div className="form-group">
              <label>Label</label>
              <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Read Markdown File" />
            </div>
            <div className="form-group">
              <label>Description</label>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Description shown to the LLM"
                required
              />
            </div>
            <div className="form-group">
              <label>Risk</label>
              <input
                value={risk}
                onChange={(e) => setRisk(e.target.value)}
                placeholder="What the user should know before approving"
              />
            </div>
            <div className="form-group">
              <label>Parameters (JSON)</label>
              <textarea
                value={paramsText}
                onChange={(e) => setParamsText(e.target.value)}
                placeholder='{ "path": { "type": "string", "description": "File path" } }'
                rows={5}
              />
              <small>Valid JSON object mapping parameter names to {"{type, description}"}.</small>
            </div>
            <div className="form-group">
              <label>Enabled</label>
              <select value={enabled ? "true" : "false"} onChange={(e) => setEnabled(e.target.value === "true")}>
                <option value="true">Yes</option>
                <option value="false">No</option>
              </select>
            </div>
          </form>
          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={() => setEditing(null)}>
              Back
            </button>
            <button type="submit" form="tool-form" className="btn btn-primary" disabled={busy}>
              {editing === "new" ? "Create tool" : "Save changes"}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Observability                                                       */
/* ------------------------------------------------------------------ */

/** Modal for displaying observability data: audit trail and statistics. */
export function ObservabilityModal({
  boot,
  onClose
}: {
  boot: Bootstrap;
  onClose: () => void;
}) {
  const [view, setView] = useState<"audit" | "stats" | "license">("audit");
  const [stats, setStats] = useState<ObservabilityStats | null>(null);
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [licenseState, setLicenseState] = useState<LicenseState | null>(null);
  const [licenseKey, setLicenseKey] = useState("");
  const [licenseBusy, setLicenseBusy] = useState(false);
  const [licenseError, setLicenseError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await api.observabilityStats();
        if (cancelled) return;
        setStats(result);
        setAuditEntries(result.recentAudit ?? []);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [boot]);

  useEffect(() => {
    if (view !== "license" || licenseState) return;
    let cancelled = false;
    api
      .license()
      .then((result) => {
        if (!cancelled) setLicenseState(result);
      })
      .catch((err) => {
        if (!cancelled) setLicenseError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [view, licenseState]);

  useEffect(() => {
    if (view !== "audit") return;
    let cancelled = false;
    api
      .observabilityAudit(100)
      .then((result) => {
        if (!cancelled) setAuditEntries(result.audit ?? []);
      })
      .catch(() => {
        // keep the recent entries already loaded
      });
    return () => {
      cancelled = true;
    };
  }, [view]);

  return (
    <Modal title="Observability" subtitle="Audit trail and workspace statistics" onClose={onClose} wide>
      {error && <ErrorLine>{error}</ErrorLine>}
      <div className="observability-panel">
        <div className="observability-tabs">
          <button
            type="button"
            className={`observability-tab ${view === "audit" ? "active" : ""}`}
            onClick={() => setView("audit")}
          >
            Audit Trail ({stats?.auditCount ?? auditEntries.length})
          </button>
          <button
            type="button"
            className={`observability-tab ${view === "stats" ? "active" : ""}`}
            onClick={() => setView("stats")}
          >
            Statistics
          </button>
          <button
            type="button"
            className={`observability-tab ${view === "license" ? "active" : ""}`}
            onClick={() => setView("license")}
          >
            License
          </button>
        </div>

        {view === "audit" && (
          <div className="observability-audit-list">
            {auditEntries.length === 0 && <p className="muted">No audit entries yet.</p>}
            {auditEntries.map((entry) => (
              <div key={entry.id} className="observability-audit-entry">
                <span className="observability-audit-kind">{entry.tool}</span>
                <span className="observability-audit-name">{entry.label || entry.tool}</span>
                <span className="observability-audit-time">{new Date(entry.at).toLocaleTimeString()}</span>
                <span className="observability-audit-outcome">
                  {entry.status}
                  {entry.approved ? " · approved" : " · denied"}
                </span>
                <span className="observability-audit-details">
                  {entry.botName ? `${entry.botName} · ` : ""}
                  {entry.argsPreview}
                </span>
              </div>
            ))}
          </div>
        )}

        {view === "stats" && (
          <div className="observability-stats-grid">
            <div className="observability-stat-box">
              <strong>Tools</strong> {stats?.enabledTools ?? 0}/{stats?.totalTools ?? 0}
            </div>
            <div className="observability-stat-box">
              <strong>Bots</strong> {stats?.totalBots ?? 0}
            </div>
            <div className="observability-stat-box">
              <strong>Rooms</strong> {stats?.totalRooms ?? 0}
            </div>
            <div className="observability-stat-box">
              <strong>Providers</strong> {stats?.totalProviders ?? 0}
            </div>
            <div className="observability-stat-box">
              <strong>Schedules</strong> {stats?.totalSchedules ?? 0}
            </div>
            <div className="observability-stat-box">
              <strong>Audit entries</strong> {stats?.auditCount ?? 0}
            </div>
          </div>
        )}

        {view === "license" && (
          <div className="observability-license">
            {licenseError && <ErrorLine>{licenseError}</ErrorLine>}
            {!licenseState && !licenseError && <p className="muted">Loading license…</p>}
            {licenseState && (
              <>
                <div className="observability-stats-grid">
                  <div className="observability-stat-box">
                    <strong>Plan</strong> {licenseState.entitlements.tier}
                    {licenseState.license.valid ? "" : " (inactive)"}
                  </div>
                  <div className="observability-stat-box">
                    <strong>Bots</strong> {limitLabel(licenseState.usage.bots, licenseState.entitlements.maxBots)}
                  </div>
                  <div className="observability-stat-box">
                    <strong>Workspaces</strong>{" "}
                    {limitLabel(licenseState.usage.workspaces, licenseState.entitlements.maxWorkspaces)}
                  </div>
                  <div className="observability-stat-box">
                    <strong>Custom tools</strong>{" "}
                    {licenseState.entitlements.customTools ? `yes (${licenseState.usage.tools})` : "locked"}
                  </div>
                  <div className="observability-stat-box">
                    <strong>Seats</strong> {licenseState.entitlements.seats}
                  </div>
                  <div className="observability-stat-box">
                    <strong>Expires</strong>{" "}
                    {licenseState.license.expiresAt
                      ? new Date(licenseState.license.expiresAt).toLocaleDateString()
                      : "never"}
                  </div>
                </div>
                {licenseState.license.email && (
                  <p className="muted">Licensed to {licenseState.license.email}</p>
                )}
                {!licenseState.license.valid && licenseState.license.reason && (
                  <p className="muted">{licenseState.license.reason}</p>
                )}
                <div className="form-group">
                  <label>License key</label>
                  <textarea
                    rows={3}
                    value={licenseKey}
                    onChange={(e) => setLicenseKey(e.target.value)}
                    placeholder="KRL1.…"
                  />
                </div>
                <div className="form-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={licenseBusy || !licenseKey.trim()}
                    onClick={async () => {
                      setLicenseBusy(true);
                      setLicenseError(null);
                      try {
                        const next = await api.activateLicense(licenseKey.trim());
                        setLicenseState(next);
                        setLicenseKey("");
                      } catch (err) {
                        setLicenseError(err instanceof Error ? err.message : String(err));
                      } finally {
                        setLicenseBusy(false);
                      }
                    }}
                  >
                    Activate
                  </button>
                  {licenseState.checkout?.paymentLink && (
                    <a
                      className="btn btn-secondary"
                      href={licenseState.checkout.paymentLink}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Buy a license
                    </a>
                  )}
                  {licenseState.license.keyStored && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={licenseBusy}
                      onClick={async () => {
                        setLicenseBusy(true);
                        setLicenseError(null);
                        try {
                          setLicenseState(await api.removeLicense());
                        } catch (err) {
                          setLicenseError(err instanceof Error ? err.message : String(err));
                        } finally {
                          setLicenseBusy(false);
                        }
                      }}
                    >
                      Remove key
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Seller Registration & Dashboard                                     */
/* ------------------------------------------------------------------ */

const MARKETPLACE_CATEGORY_OPTIONS: Array<{ id: MarketplaceCategory; label: string }> = [
  { id: "ai-agent", label: "AI Agents" },
  { id: "specialist-prompt", label: "Specialist Prompts" },
  { id: "prompt-collection", label: "Prompt Collections" },
  { id: "automation-workflow", label: "Automation Workflows" },
  { id: "multi-agent-team", label: "Multi-Agent Teams" },
  { id: "mcp-integration", label: "MCP Integrations" },
  { id: "business-solution", label: "Business Solutions" },
  { id: "developer-tool", label: "Developer Tools" }
];

function categoryLabel(id: string): string {
  return MARKETPLACE_CATEGORY_OPTIONS.find((option) => option.id === id)?.label ?? id;
}

export function SellerRegistrationForm({ onSaved }: { onSaved: (seller: SellerProfile) => void }) {
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [country, setCountry] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [businessDescription, setBusinessDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await api.registerSeller({
        displayName: displayName.trim(),
        email: email.trim(),
        country: country.trim() || undefined,
        businessName: businessName.trim() || undefined,
        businessDescription: businessDescription.trim() || undefined
      });
      onSaved(result.seller);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <div className="inline-form-head">
        <strong>Become a seller</strong>
      </div>
      {error && <ErrorLine>{error}</ErrorLine>}
      <div className="field-row">
        <div className="field">
          <label>Display name</label>
          <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Your public seller name" maxLength={200} required />
        </div>
        <div className="field">
          <label>Contact email</label>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" maxLength={255} required />
        </div>
      </div>
      <div className="field-row">
        <div className="field">
          <label>Country (optional)</label>
          <input value={country} onChange={(e) => setCountry(e.target.value)} placeholder="e.g. ZA" maxLength={2} />
        </div>
        <div className="field">
          <label>Business name (optional)</label>
          <input value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="Optional business name" maxLength={200} />
        </div>
      </div>
      <div className="field">
        <label>Business description (optional)</label>
        <textarea value={businessDescription} onChange={(e) => setBusinessDescription(e.target.value)} placeholder="Tell buyers about your business" rows={3} maxLength={1000} />
      </div>
      <div className="inline-actions">
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !displayName.trim() || !email.trim()}>
          {busy ? <Loader2 size={13} className="spin" /> : <Plus size={13} />} Register as seller
        </button>
      </div>
    </form>
  );
}

export function SellerRegistrationModal({
  onClose,
  onSaved
}: {
  onClose: () => void;
  onSaved: (seller: SellerProfile) => void;
}) {
  return (
    <Modal title="Become a Seller" subtitle="Sell configuration-only packages on the KRL BOTS marketplace" onClose={onClose} wide>
      <SellerRegistrationForm
        onSaved={(seller) => {
          onSaved(seller);
          onClose();
        }}
      />
    </Modal>
  );
}

function ProductForm({
  product,
  onCancel,
  onSaved
}: {
  product: MarketplaceProduct | null;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(product?.name ?? "");
  const [description, setDescription] = useState(product?.description ?? "");
  const [category, setCategory] = useState<MarketplaceCategory>(product?.category ?? "ai-agent");
  const [price, setPrice] = useState(product ? (product.priceCents / 100).toFixed(2) : "0.00");
  const [version, setVersion] = useState(product?.version ?? "1.0.0");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsedPrice = Number(price);
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setError("Price must be a non-negative number.");
      return;
    }
    const priceCents = Math.round(parsedPrice * 100);
    setBusy(true);
    setError(null);
    try {
      const payload = { name: name.trim(), description: description.trim(), category, priceCents, version: version.trim() || "1.0.0" };
      if (product) {
        await api.updateProduct(product.id, payload);
      } else {
        await api.createProduct(payload);
      }
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <div className="inline-form-head">
        <strong>{product ? `Edit ${product.name}` : "New product"}</strong>
        <button type="button" className="icon-btn" onClick={onCancel} aria-label="Cancel">
          <X size={15} />
        </button>
      </div>
      {error && <ErrorLine>{error}</ErrorLine>}
      <div className="field-row">
        <div className="field">
          <label>Name</label>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Research Analyst Pack" maxLength={200} required />
        </div>
        <div className="field">
          <label>Version</label>
          <input value={version} onChange={(e) => setVersion(e.target.value)} placeholder="1.0.0" maxLength={30} />
        </div>
      </div>
      <div className="field">
        <label>Description</label>
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={500} placeholder="What does this product do?" required />
      </div>
      <div className="field-row">
        <div className="field">
          <label>Category</label>
          <select value={category} onChange={(e) => setCategory(e.target.value as MarketplaceCategory)}>
            {MARKETPLACE_CATEGORY_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Price (USD, 0 = free)</label>
          <input type="number" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} />
        </div>
      </div>
      <div className="inline-actions">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !name.trim() || !description.trim()}>
          {busy ? <Loader2 size={13} className="spin" /> : <Check size={13} />} {product ? "Save changes" : "Create product"}
        </button>
      </div>
    </form>
  );
}

export function SellerDashboardPanel() {
  const [seller, setSeller] = useState<SellerProfile | null>(null);
  const [products, setProducts] = useState<MarketplaceProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [needsRegistration, setNeedsRegistration] = useState(false);
  const [editing, setEditing] = useState<MarketplaceProduct | "new" | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const profile = await api.sellerProfile();
      setSeller(profile.seller);
      setNeedsRegistration(false);
      const listed = await api.sellerProducts();
      setProducts(listed.products);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setNeedsRegistration(true);
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function remove(product: MarketplaceProduct) {
    if (!window.confirm(`Delete product "${product.name}"? This cannot be undone.`)) return;
    setError(null);
    try {
      await api.deleteProduct(product.id);
      setProducts((current) => current.filter((item) => item.id !== product.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  if (loading && !seller && !needsRegistration) {
    return (
      <p className="muted">
        <Loader2 size={13} className="spin" /> Loading seller profile…
      </p>
    );
  }

  if (needsRegistration) {
    return (
      <>
        {error && <ErrorLine>{error}</ErrorLine>}
        <SellerRegistrationForm
          onSaved={(registered) => {
            setSeller(registered);
            setNeedsRegistration(false);
            setProducts([]);
          }}
        />
      </>
    );
  }

  if (!seller) {
    return error ? <ErrorLine>{error}</ErrorLine> : null;
  }

  return (
    <div className="mp-seller">
      {error && <ErrorLine>{error}</ErrorLine>}
      <div className="mp-seller-head">
        <div>
          <h4>{seller.displayName}</h4>
          <p className="muted">{seller.businessName || "No business name"} · {seller.contactEmail}</p>
          <span className={`mp-chip status-${seller.status}`}>{seller.status}</span>
        </div>
        <div className="mp-stats">
          <div><strong>{seller.totalSales}</strong><span>Sales</span></div>
          <div><strong>${(seller.grossRevenueCents / 100).toFixed(2)}</strong><span>Gross</span></div>
          <div><strong>${(seller.netEarningsCents / 100).toFixed(2)}</strong><span>Net</span></div>
          <div><strong>${(seller.availableBalanceCents / 100).toFixed(2)}</strong><span>Available</span></div>
        </div>
      </div>

      <div className="modal-toolbar">
        <div className="toolbar-note">{products.length} product{products.length === 1 ? "" : "s"} · {seller.commissionRate}% commission</div>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditing("new")}>
          <Plus size={13} /> Add product
        </button>
      </div>

      {editing !== null && (
        <ProductForm
          product={editing === "new" ? null : editing}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      )}

      {products.length === 0 && editing === null ? (
        <p className="muted">No products listed yet. Add your first product to submit it for review.</p>
      ) : (
        <div className="mp-product-list">
          {products.map((product) => (
            <div key={product.id} className="mp-product-row">
              <div className="mp-product-info">
                <strong>{product.name}</strong>
                <span className="muted"> · {categoryLabel(product.category)} · v{product.version}</span>
                <p className="muted">{product.description}</p>
              </div>
              <div className="mp-product-meta">
                <span className="mp-price">{product.priceCents === 0 ? "Free" : `$${(product.priceCents / 100).toFixed(2)}`}</span>
                <span className={`mp-chip status-${product.status}`}>{product.status}</span>
              </div>
              <div className="mp-product-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(product)}>
                  <Pencil size={13} /> Edit
                </button>
                <button type="button" className="btn btn-ghost btn-sm danger-text" onClick={() => void remove(product)}>
                  <Trash2 size={13} /> Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function SellerDashboardModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Seller Dashboard" subtitle="Manage your product listings and earnings" onClose={onClose} wide>
      <SellerDashboardPanel />
    </Modal>
  );
}

function limitLabel(used: number, max: number | null): string {
  return `${used} / ${max === null ? "∞" : max}`;
}


/* ------------------------------------------------------------------ */
/* Connectors                                                          */
/* ------------------------------------------------------------------ */

const connectorPresets: Array<{
  id: Connector["kind"];
  label: string;
  baseUrl: string;
  authType: Connector["authType"];
  headerName?: string;
  hint: string;
}> = [
  {
    id: "shopify",
    label: "Shopify",
    baseUrl: "https://YOUR-STORE.myshopify.com/admin/api/2025-01",
    authType: "header",
    headerName: "X-Shopify-Access-Token",
    hint: "Admin API access token"
  },
  { id: "github", label: "GitHub", baseUrl: "https://api.github.com", authType: "bearer", hint: "Personal access token" },
  { id: "slack", label: "Slack", baseUrl: "https://slack.com/api", authType: "bearer", hint: "Bot/user OAuth token" },
  { id: "notion", label: "Notion", baseUrl: "https://api.notion.com/v1", authType: "bearer", hint: "Internal integration token" },
  { id: "stripe", label: "Stripe", baseUrl: "https://api.stripe.com/v1", authType: "bearer", hint: "Secret API key" },
  { id: "linear", label: "Linear", baseUrl: "https://api.linear.app/graphql", authType: "bearer", hint: "Personal API key" },
  { id: "webhook", label: "Webhook", baseUrl: "https://example.com", authType: "none", hint: "Any HTTP endpoint" },
  { id: "custom", label: "Custom", baseUrl: "", authType: "bearer", hint: "Any HTTP API" }
];

function authLabel(connector: Connector): string {
  switch (connector.authType) {
    case "bearer":
      return connector.token ? "Bearer token" : "Bearer token (not set)";
    case "header":
      return `Header · ${connector.headerName || "Authorization"}`;
    case "basic":
      return "Basic auth";
    default:
      return "No auth";
  }
}

export function ConnectorsModal({
  connectors,
  onClose,
  onSaved,
  onDeleted
}: {
  connectors: Connector[];
  onClose: () => void;
  onSaved: (connector: Connector) => void;
  onDeleted: (connectorId: string) => void;
}) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [kind, setKind] = useState<Connector["kind"]>("shopify");
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [authType, setAuthType] = useState<Connector["authType"]>("header");
  const [token, setToken] = useState("");
  const [headerName, setHeaderName] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testState, setTestState] = useState<Record<string, { state: "loading" | "ok" | "fail"; text: string }>>({});
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  function applyPreset(next: Connector["kind"]) {
    const preset = connectorPresets.find((item) => item.id === next);
    if (!preset) return;
    setKind(preset.id);
    setBaseUrl(preset.baseUrl);
    setAuthType(preset.authType);
    setHeaderName(preset.headerName ?? "");
  }

  function startNew() {
    setEditing("new");
    setKind("shopify");
    setName("Shopify");
    setBaseUrl(connectorPresets[0].baseUrl);
    setAuthType(connectorPresets[0].authType);
    setHeaderName(connectorPresets[0].headerName ?? "");
    setToken("");
    setEnabled(true);
    setError(null);
  }

  function startEdit(connector: Connector) {
    setEditing(connector.id);
    setKind(connector.kind);
    setName(connector.name);
    setBaseUrl(connector.baseUrl);
    setAuthType(connector.authType);
    setHeaderName(connector.headerName ?? "");
    setToken("");
    setEnabled(connector.enabled);
    setError(null);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || !baseUrl.trim()) {
      setError("A name and a base URL are required.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (editing === "new") {
        const result = await api.createConnector({
          name: name.trim(),
          kind,
          baseUrl: baseUrl.trim(),
          authType,
          token: token.trim(),
          headerName: headerName.trim() || undefined,
          enabled
        });
        onSaved(result.connector);
      } else if (editing) {
        const patch: Partial<Connector> = {
          name: name.trim(),
          kind,
          baseUrl: baseUrl.trim(),
          authType,
          headerName: headerName.trim() || undefined,
          enabled
        };
        if (token.trim()) patch.token = token.trim();
        const result = await api.updateConnector(editing, patch);
        onSaved(result.connector);
      }
      setEditing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggle(connector: Connector) {
    try {
      const result = await api.updateConnector(connector.id, { enabled: !connector.enabled });
      onSaved(result.connector);
    } catch (err) {
      setTestState((current) => ({
        ...current,
        [connector.id]: { state: "fail", text: err instanceof Error ? err.message : String(err) }
      }));
    }
  }

  async function test(connector: Connector) {
    setTestState((current) => ({ ...current, [connector.id]: { state: "loading", text: "Calling the connector…" } }));
    try {
      const result = await api.testConnector(connector.id);
      const detail = result.ok
        ? `HTTP ${result.exitCode ?? 200} · ${result.durationMs ?? 0} ms`
        : result.error ?? (result.output ? result.output.split("\n")[0] : "The connector did not answer");
      setTestState((current) => ({
        ...current,
        [connector.id]: { state: result.ok ? "ok" : "fail", text: detail }
      }));
    } catch (err) {
      setTestState((current) => ({
        ...current,
        [connector.id]: { state: "fail", text: err instanceof Error ? err.message : String(err) }
      }));
    }
  }

  async function remove(connector: Connector) {
    if (confirmDelete !== connector.id) {
      setConfirmDelete(connector.id);
      return;
    }
    try {
      await api.deleteConnector(connector.id);
      onDeleted(connector.id);
      setConfirmDelete(null);
    } catch (err) {
      setTestState((current) => ({
        ...current,
        [connector.id]: { state: "fail", text: err instanceof Error ? err.message : String(err) }
      }));
      setConfirmDelete(null);
    }
  }

  const preset = connectorPresets.find((item) => item.id === kind);

  return (
    <Modal
      title="Connectors"
      subtitle="Connect external services your agents can call through approval cards: Shopify, GitHub, Slack, Notion, Stripe, Linear, webhooks, or any HTTP API."
      onClose={onClose}
      wide
    >
      <div className="modal-toolbar">
        <div className="toolbar-note">
          <Cable size={14} /> {connectors.length} connector{connectors.length === 1 ? "" : "s"} · credentials stay on this computer
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={startNew}>
          <Plus size={13} /> Add connector
        </button>
      </div>

      {editing && (
        <form className="inline-form" onSubmit={save}>
          <div className="inline-form-head">
            <strong>{editing === "new" ? "New connector" : "Edit connector"}</strong>
            <button type="button" className="icon-btn" onClick={() => setEditing(null)} aria-label="Cancel edit">
              <X size={15} />
            </button>
          </div>

          <div className="field">
            <label>Service</label>
            <div className="template-row">
              {connectorPresets.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`template-chip ${kind === item.id ? "selected" : ""}`}
                  onClick={() => applyPreset(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            {preset && <span className="field-hint">{preset.hint}</span>}
          </div>

          <div className="field-row">
            <div className="field">
              <label>Name</label>
              <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Shopify store" autoFocus maxLength={60} />
            </div>
            <div className="field">
              <label>Base URL</label>
              <input
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.target.value)}
                placeholder="https://api.example.com"
              />
            </div>
          </div>

          <div className="field-row">
            <div className="field">
              <label>Authentication</label>
              <select value={authType} onChange={(event) => setAuthType(event.target.value as Connector["authType"])}>
                <option value="bearer">Bearer token</option>
                <option value="header">Custom header</option>
                <option value="basic">Basic auth (user:pass)</option>
                <option value="none">None</option>
              </select>
            </div>
            <div className="field">
              <label>{editing === "new" ? "Token / secret" : "Replace token (leave blank to keep)"}</label>
              <input
                type="password"
                value={token}
                onChange={(event) => setToken(event.target.value)}
                placeholder={editing === "new" ? "stored locally, never sent to the model" : "•••• unchanged"}
                autoComplete="off"
              />
            </div>
          </div>

          {authType === "header" && (
            <div className="field">
              <label>Header name</label>
              <input
                value={headerName}
                onChange={(event) => setHeaderName(event.target.value)}
                placeholder="X-Shopify-Access-Token"
              />
            </div>
          )}

          <label className="toggle-row compact">
            <span>
              <strong>Enabled</strong>
              <small>Disabled connectors are hidden from agents.</small>
            </span>
            <button
              type="button"
              className={`switch ${enabled ? "on" : ""}`}
              onClick={() => setEnabled((value) => !value)}
              aria-pressed={enabled}
              aria-label="Toggle connector"
            >
              <span />
            </button>
          </label>

          {error && <ErrorLine>{error}</ErrorLine>}
          <div className="inline-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? <Loader2 size={13} className="spin" /> : <Check size={13} />} Save connector
            </button>
          </div>
        </form>
      )}

      <div className="mcp-manage-list">
        {connectors.map((connector) => {
          const state = testState[connector.id];
          return (
            <div key={connector.id} className={`mcp-manage ${connector.enabled ? "" : "disabled"}`}>
              <div className="mcp-manage-head">
                <span className={`mcp-dot ${connector.enabled ? "on" : ""}`} />
                <div className="mcp-manage-info">
                  <strong>
                    {connector.name}
                    <span className="preset-chip">{connector.kind}</span>
                  </strong>
                  <code>{connector.baseUrl}</code>
                  <span className="provider-pricing">{authLabel(connector)}</span>
                </div>
                <div className="mcp-manage-actions">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => void test(connector)}>
                    {state?.state === "loading" ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />} Test
                  </button>
                  <button type="button" className="icon-btn" onClick={() => startEdit(connector)} aria-label={`Edit ${connector.name}`}>
                    <Pencil size={14} />
                  </button>
                  <button
                    type="button"
                    className={`icon-btn danger-text ${confirmDelete === connector.id ? "armed" : ""}`}
                    onClick={() => void remove(connector)}
                    aria-label={`Delete ${connector.name}`}
                    title={confirmDelete === connector.id ? "Click again to confirm" : "Delete"}
                  >
                    <Trash2 size={14} />
                  </button>
                  <button
                    type="button"
                    className={`switch small ${connector.enabled ? "on" : ""}`}
                    onClick={() => void toggle(connector)}
                    aria-pressed={connector.enabled}
                    aria-label="Toggle connector"
                  >
                    <span />
                  </button>
                </div>
              </div>
              {state && (
                <div className={`test-line ${state.state === "loading" ? "" : state.state === "ok" ? "ok" : "fail"}`}>
                  {state.state === "loading" && <Loader2 size={11} className="spin" />}
                  {state.state === "ok" && <Check size={11} />}
                  {state.state === "fail" && <CircleAlert size={11} />}
                  {state.text}
                </div>
              )}
              {!connectors.length && <div className="mcp-empty">No connectors yet.</div>}
            </div>
          );
        })}
      </div>

      <div className="modal-footnote">
        Connector tokens are stored locally and attached to requests on the server. Agents see only the connector
        name; every call appears as an approval card with the method, path, and body before anything runs.
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Workspace data: backup & restore                                    */
/* ------------------------------------------------------------------ */

export function DataModal({
  onClose,
  onRestored,
  onToast
}: {
  onClose: () => void;
  onRestored: () => void;
  onToast: (message: string, level?: "info" | "success" | "error") => void;
}) {
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const encrypted = Boolean(passphrase.trim());

  async function download() {
    setDownloading(true);
    setError(null);
    try {
      const blob = await api.backup(passphrase.trim() || undefined);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `krl-bots-backup-${new Date().toISOString().slice(0, 10)}${encrypted ? "-encrypted" : ""}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDownloading(false);
    }
  }

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const bundle = JSON.parse(await file.text()) as unknown;
      const result = await api.restoreBackup(bundle, passphrase.trim() || undefined);
      onToast(`Restored ${result.bots} bots and ${result.messages} messages.`, "success");
      onRestored();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <Modal
      title="Workspace data"
      subtitle="Everything lives on this computer. Export one JSON bundle, or restore one."
      onClose={onClose}
    >
      <div className="data-panel">
        <div className="field">
          <label htmlFor="backup-passphrase">Backup passphrase</label>
          <input
            id="backup-passphrase"
            type="password"
            value={passphrase}
            onChange={(event) => setPassphrase(event.target.value)}
            placeholder="optional · encrypts the backup file"
            autoComplete="new-password"
          />
          <span className="field-hint">
            Leave blank for a plain backup. With a passphrase the file is encrypted with AES-256-GCM; the
            passphrase is never stored and cannot be recovered.
          </span>
        </div>
        <div className="data-card">
          <div>
            <strong>Backup</strong>
            <p>
              Bots, rooms, providers, MCP servers, messages and the audit log, plus every AGENTS.md, MEMORY.md
              and room NOTES.md.
            </p>
            <p className="data-warning">
              Contains API keys and connector tokens. Keep the file private{encrypted ? " (it is encrypted)" : ""}.
            </p>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void download()} disabled={downloading || busy}>
            {downloading ? <Loader2 size={13} className="spin" /> : <Download size={13} />} Download backup
          </button>
        </div>
        <div className="data-card">
          <div>
            <strong>Restore</strong>
            <p>
              Replace the current workspace with a backup file. This overwrites bots, chats, and memory. If the
              file is encrypted, enter its passphrase above first.
            </p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => fileRef.current?.click()} disabled={busy}>
            {busy ? <Loader2 size={13} className="spin" /> : <Upload size={13} />} Choose file
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(event) => void handleFile(event.target.files?.[0])}
          />
        </div>
        {error && <ErrorLine>{error}</ErrorLine>}
        <div className="modal-footnote">
          The workspace is stored in SQLite when the runtime supports it. The backup format is JSON, optionally
          encrypted. API keys stay in the local database.
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Marketplace                                                         */
/* ------------------------------------------------------------------ */

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file."));
    reader.readAsDataURL(file);
  });
}

function PackageImportPanel() {
  const [file, setFile] = useState<File | null>(null);
  const [signature, setSignature] = useState("");
  const [productId, setProductId] = useState("");
  const [purchaseId, setPurchaseId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [installed, setInstalled] = useState<InstalledProduct | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!file) {
      setError("Choose a package file first.");
      return;
    }
    if (
      !window.confirm(
        "Only install packages you trust. Packages may contain prompts and configuration files that agents will read. Continue?"
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    setInstalled(null);
    try {
      const zipBuffer = await fileToBase64(file);
      const result = await api.importPackage({
        zipBuffer,
        signature: signature.trim(),
        productId: productId.trim() || undefined,
        purchaseId: purchaseId.trim() || undefined,
        approved: true
      });
      setInstalled(result.installedProduct);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <div className="inline-form-head">
        <strong>Install a package</strong>
      </div>
      <p className="muted">
        Packages are configuration-only ZIP archives validated for path traversal, banned file types, size limits,
        manifest schema, SHA-256 hashes, and a cryptographic signature. No seller code is executed.
      </p>
      {error && <ErrorLine>{error}</ErrorLine>}
      {installed && (
        <div className="mp-notice">
          Installed package {installed.productId} in workspace {installed.workspaceId} ({installed.status}).
        </div>
      )}
      <div className="field-row">
        <div className="field">
          <label>Package archive (.zip)</label>
          <input type="file" accept=".zip,.krlbot" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </div>
        <div className="field">
          <label>Signature (required)</label>
          <input value={signature} onChange={(e) => setSignature(e.target.value)} placeholder="HMAC-SHA256 signature" autoComplete="off" />
        </div>
      </div>
      <div className="field-row">
        <div className="field">
          <label>Product ID (optional)</label>
          <input value={productId} onChange={(e) => setProductId(e.target.value)} placeholder="product-…" />
        </div>
        <div className="field">
          <label>Purchase ID (optional)</label>
          <input value={purchaseId} onChange={(e) => setPurchaseId(e.target.value)} placeholder="purchase-…" />
        </div>
      </div>
      <div className="inline-actions">
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !file || !signature.trim()}>
          {busy ? <Loader2 size={13} className="spin" /> : <Upload size={13} />} Install package
        </button>
      </div>
    </form>
  );
}

function AdminModerationPanel() {
  const [products, setProducts] = useState<MarketplaceProduct[]>([]);
  const [sellers, setSellers] = useState<SellerProfile[]>([]);
  const [payouts, setPayouts] = useState<MarketplacePayout[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const [productResult, sellerResult, payoutResult] = await Promise.all([
        api.adminProducts(),
        api.adminSellers(),
        api.adminPayouts()
      ]);
      setProducts(productResult.products);
      setSellers(sellerResult.sellers);
      setPayouts(payoutResult.payouts);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function act(key: string, action: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await action();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  if (loading && products.length === 0 && sellers.length === 0 && payouts.length === 0) {
    return (
      <p className="muted">
        <Loader2 size={13} className="spin" /> Loading moderation queue…
      </p>
    );
  }

  return (
    <div className="mp-admin">
      {error && <ErrorLine>{error}</ErrorLine>}

      <h4>Products ({products.length})</h4>
      {products.length === 0 && <p className="muted">No products submitted yet.</p>}
      <div className="mp-product-list">
        {products.map((product) => (
          <div key={product.id} className="mp-product-row">
            <div className="mp-product-info">
              <strong>{product.name}</strong>
              <span className="muted"> · {categoryLabel(product.category)} · by {product.sellerName}</span>
              <p className="muted">{product.description}</p>
            </div>
            <span className={`mp-chip status-${product.status}`}>{product.status}</span>
            <div className="mp-product-actions">
              {product.status !== "approved" && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busy === `product-${product.id}`}
                  onClick={() => void act(`product-${product.id}`, () => api.adminUpdateProductStatus(product.id, "approved"))}
                >
                  Approve
                </button>
              )}
              {product.status !== "rejected" && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={busy === `product-${product.id}`}
                  onClick={() => void act(`product-${product.id}`, () => api.adminUpdateProductStatus(product.id, "rejected", "Rejected by admin"))}
                >
                  Reject
                </button>
              )}
              {product.status === "approved" && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm danger-text"
                  disabled={busy === `product-${product.id}`}
                  onClick={() => void act(`product-${product.id}`, () => api.adminUpdateProductStatus(product.id, "suspended", "Suspended by admin"))}
                >
                  Suspend
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      <h4>Sellers ({sellers.length})</h4>
      {sellers.length === 0 && <p className="muted">No seller profiles yet.</p>}
      <div className="mp-product-list">
        {sellers.map((seller) => (
          <div key={seller.id} className="mp-product-row">
            <div className="mp-product-info">
              <strong>{seller.displayName}</strong>
              <span className="muted"> · {seller.contactEmail} · {seller.commissionRate}% commission</span>
            </div>
            <span className={`mp-chip status-${seller.status}`}>{seller.status}</span>
            <div className="mp-product-actions">
              {seller.status !== "verified" && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busy === `seller-${seller.id}`}
                  onClick={() => void act(`seller-${seller.id}`, () => api.adminUpdateSellerStatus(seller.id, "verified"))}
                >
                  Verify
                </button>
              )}
              {seller.status !== "suspended" && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm danger-text"
                  disabled={busy === `seller-${seller.id}`}
                  onClick={() => void act(`seller-${seller.id}`, () => api.adminUpdateSellerStatus(seller.id, "suspended", "Suspended by admin"))}
                >
                  Suspend
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      <h4>Payouts ({payouts.length})</h4>
      {payouts.length === 0 && <p className="muted">No payout requests yet.</p>}
      <div className="mp-product-list">
        {payouts.map((payout) => (
          <div key={payout.id} className="mp-product-row">
            <div className="mp-product-info">
              <strong>${(payout.amountCents / 100).toFixed(2)}</strong>
              <span className="muted"> · {payout.currency} · seller {payout.sellerId}</span>
            </div>
            <span className={`mp-chip status-${payout.status}`}>{payout.status}</span>
            <div className="mp-product-actions">
              {payout.status === "pending" && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busy === `payout-${payout.id}`}
                  onClick={() => void act(`payout-${payout.id}`, () => api.adminUpdatePayoutStatus(payout.id, "approved"))}
                >
                  Approve
                </button>
              )}
              {payout.status !== "paid" && payout.status !== "failed" && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busy === `payout-${payout.id}`}
                  onClick={() => void act(`payout-${payout.id}`, () => api.adminUpdatePayoutStatus(payout.id, "paid", "manual"))}
                >
                  Mark paid
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function MarketplaceModal({ boot, onClose }: { boot: Bootstrap; onClose: () => void }) {
  const [view, setView] = useState<"browse" | "auth" | "sell" | "install" | "admin">("browse");
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [authDisplayName, setAuthDisplayName] = useState("");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authRole, setAuthRole] = useState<"buyer" | "seller">("buyer");
  const [authBusy, setAuthBusy] = useState(false);
  const [products, setProducts] = useState<MarketplaceProduct[]>(boot.marketplaceProducts ?? []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [buyingId, setBuyingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!getAuthToken()) {
        setAuthChecked(true);
        return;
      }
      try {
        const result = await api.authMe();
        if (!cancelled) setAuthUser(result.user);
      } catch {
        setAuthSession(null);
        if (!cancelled) setAuthUser(null);
      } finally {
        if (!cancelled) setAuthChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function loadProducts() {
    setLoading(true);
    setError(null);
    try {
      const result = await api.marketplaceProducts();
      setProducts(result.products);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadProducts();
  }, []);

  async function submitAuth(event: FormEvent) {
    event.preventDefault();
    setAuthBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result =
        authMode === "login"
          ? await api.authLogin({ email: authEmail.trim(), password: authPassword })
          : await api.authRegister({
              email: authEmail.trim(),
              password: authPassword,
              displayName: authDisplayName.trim(),
              role: authRole
            });
      setAuthSession({ token: result.token, refreshToken: result.refreshToken });
      setAuthUser(result.user);
      setAuthPassword("");
      setView("browse");
      setNotice(`Signed in as ${result.user.displayName}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuthBusy(false);
    }
  }

  async function logout() {
    await api.authLogout();
    setAuthUser(null);
    setView("browse");
    setNotice("Signed out.");
  }

  async function buy(product: MarketplaceProduct) {
    if (!authUser) {
      setView("auth");
      return;
    }
    setBuyingId(product.id);
    setError(null);
    setNotice(null);
    try {
      const result = await api.createPurchase({ productId: product.id });
      if (result.purchase.paymentStatus === "completed") {
        setNotice(`Purchased "${product.name}". You can now install its package from the Install tab.`);
      } else {
        setNotice(`Order ${result.purchase.id} created for "${product.name}". Payment is pending settlement.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBuyingId(null);
    }
  }

  const filtered = products.filter((product) => {
    const matchesCategory = category === "all" || product.category === category;
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      product.name.toLowerCase().includes(q) ||
      product.description.toLowerCase().includes(q) ||
      product.sellerName.toLowerCase().includes(q);
    return matchesCategory && matchesSearch;
  });

  return (
    <Modal
      title="Marketplace"
      subtitle="Discover, buy, and sell configuration-only agents, prompts, and workflows"
      onClose={onClose}
      wide
    >
      <div className="mp-topbar">
        <div className="mp-tabs">
          <button type="button" className={`mp-tab ${view === "browse" ? "active" : ""}`} onClick={() => setView("browse")}>
            Browse
          </button>
          {!authUser && (
            <button type="button" className={`mp-tab ${view === "auth" ? "active" : ""}`} onClick={() => setView("auth")}>
              Sign in
            </button>
          )}
          {authUser && (
            <button type="button" className={`mp-tab ${view === "sell" ? "active" : ""}`} onClick={() => setView("sell")}>
              Seller dashboard
            </button>
          )}
          {authUser && (
            <button type="button" className={`mp-tab ${view === "install" ? "active" : ""}`} onClick={() => setView("install")}>
              Install package
            </button>
          )}
          {authUser?.role === "admin" && (
            <button type="button" className={`mp-tab ${view === "admin" ? "active" : ""}`} onClick={() => setView("admin")}>
              Admin
            </button>
          )}
        </div>
        <div className="mp-account">
          {authChecked && authUser ? (
            <>
              <span>
                {authUser.displayName} <em className="mp-role">{authUser.role}</em>
              </span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void logout()}>
                Sign out
              </button>
            </>
          ) : authChecked ? (
            <span className="muted">Not signed in</span>
          ) : null}
        </div>
      </div>

      {error && <ErrorLine>{error}</ErrorLine>}
      {notice && <div className="mp-notice">{notice}</div>}

      {view === "auth" && !authUser && (
        <form className="inline-form" onSubmit={submitAuth}>
          <div className="inline-form-head">
            <strong>{authMode === "login" ? "Sign in" : "Create an account"}</strong>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setAuthMode(authMode === "login" ? "register" : "login")}
            >
              {authMode === "login" ? "Need an account? Register" : "Already have an account? Sign in"}
            </button>
          </div>
          {authMode === "register" && (
            <div className="field">
              <label>Display name</label>
              <input
                value={authDisplayName}
                onChange={(e) => setAuthDisplayName(e.target.value)}
                placeholder="Your name"
                maxLength={200}
                required
              />
            </div>
          )}
          <div className="field-row">
            <div className="field">
              <label>Email</label>
              <input
                type="email"
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
                maxLength={255}
                required
              />
            </div>
            <div className="field">
              <label>Password</label>
              <input
                type="password"
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder={authMode === "register" ? "At least 8 characters" : "Your password"}
                autoComplete={authMode === "login" ? "current-password" : "new-password"}
                required
              />
            </div>
          </div>
          {authMode === "register" && (
            <div className="field">
              <label>Account type</label>
              <select value={authRole} onChange={(e) => setAuthRole(e.target.value as "buyer" | "seller")}>
                <option value="buyer">Buyer</option>
                <option value="seller">Seller</option>
              </select>
              <small>The first registered account on a fresh workspace becomes the administrator.</small>
            </div>
          )}
          <div className="inline-actions">
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={
                authBusy ||
                !authEmail.trim() ||
                !authPassword ||
                (authMode === "register" && !authDisplayName.trim())
              }
            >
              {authBusy ? <Loader2 size={13} className="spin" /> : <Check size={13} />}{" "}
              {authMode === "login" ? "Sign in" : "Create account"}
            </button>
          </div>
        </form>
      )}

      {view === "browse" && (
        <>
          <div className="mp-filters">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search products, sellers, descriptions…"
              aria-label="Search marketplace"
            />
            <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter category">
              <option value="all">All categories</option>
              {MARKETPLACE_CATEGORY_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void loadProducts()} disabled={loading}>
              {loading ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />} Refresh
            </button>
          </div>

          {!loading && filtered.length === 0 ? (
            <p className="muted">
              No products available{search || category !== "all" ? " for this filter" : ""}.{" "}
              {authUser
                ? "List the first product from the Seller dashboard."
                : "Sign in to buy or sell on the marketplace."}
            </p>
          ) : (
            <div className="mp-grid">
              {filtered.map((product) => (
                <article key={product.id} className="mp-card">
                  <div className="mp-card-head">
                    <span className="mp-category">{categoryLabel(product.category)}</span>
                    <span className="mp-price">
                      {product.priceCents === 0 ? "Free" : `$${(product.priceCents / 100).toFixed(2)}`}
                    </span>
                  </div>
                  <h4>{product.name}</h4>
                  <p className="mp-seller">
                    by {product.sellerName} · v{product.version}
                  </p>
                  <p className="mp-desc">{product.description}</p>
                  <div className="mp-card-actions">
                    {authUser ? (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={buyingId === product.id}
                        onClick={() => void buy(product)}
                      >
                        {buyingId === product.id ? (
                          <Loader2 size={13} className="spin" />
                        ) : (
                          <Download size={13} />
                        )}
                        {product.priceCents === 0 ? "Get" : "Buy"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          setAuthMode("login");
                          setView("auth");
                        }}
                      >
                        Sign in to buy
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}

      {view === "sell" && authUser && <SellerDashboardPanel />}
      {view === "install" && authUser && <PackageImportPanel />}
      {view === "admin" && authUser?.role === "admin" && <AdminModerationPanel />}

      <div className="modal-footnote">
        All products are configuration-only and signature-verified. Sellers are paid manually after completed sales;
        the platform commission is frozen at purchase (15% verified sellers, 20% standard).
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Workspace data: backup & restore                                    */
/* ------------------------------------------------------------------ */
