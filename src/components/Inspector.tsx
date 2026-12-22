import {
  Brain,
  Check,
  Clock,
  Copy,
  FileCode2,
  FileText,
  Hash,
  Loader2,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Wrench,
  X
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent
} from "react";
import type { AuditEntry, Bot, BotFiles, Bootstrap, McpHealth, McpToolInfo, Room, Schedule } from "../lib/types";
import { api } from "../lib/api";
import { Avatar } from "./Avatar";

type Tab = "memory" | "instructions" | "settings" | "tools" | "room" | "schedules";
type FileKind = "agents" | "memory";
type SaveState = "idle" | "saving" | "saved" | "error";

interface MemoryEvent {
  botId: string;
  content: string;
  path: string;
  at: number;
}

interface RoomNotesEvent {
  roomId: string;
  content: string;
  path: string;
  at: number;
}

interface InspectorProps {
  boot: Bootstrap;
  bot: Bot | null;
  room?: Room;
  members: Bot[];
  memoryEvent: MemoryEvent | null;
  roomNotesEvent: RoomNotesEvent | null;
  sessionAllowed: string[];
  onUpdateBot: (patch: Partial<Bot>) => Promise<Bot>;
  onDeleteBot: (botId: string) => Promise<void>;
  onSelectBot: (botId: string) => void;
  onOpenProviders: () => void;
  onOpenMcp: () => void;
  onOpenConnectors: () => void;
  onRevokeTool: (name: string) => void;
  onToast: (message: string, level?: "info" | "success" | "error") => void;
  onClose: () => void;
}

const accents = ["#c8f85a", "#7c6cff", "#ffab6b", "#5ee0a0", "#f472b6", "#60a5fa", "#facc15", "#fb7185"];
const emojis = ["🧭", "⚡", "🌿", "🤖", "🛠️", "🧠", "🪐", "🎯", "📎", "🧪"];

const baseTabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: "memory", label: "Memory", icon: <Brain size={14} /> },
  { id: "instructions", label: "Agents", icon: <FileCode2 size={14} /> },
  { id: "settings", label: "Settings", icon: <SlidersHorizontal size={14} /> },
  { id: "tools", label: "Tools", icon: <Wrench size={14} /> },
  { id: "schedules", label: "Schedules", icon: <Clock size={14} /> }
];

const roomTab = { id: "room" as Tab, label: "Room", icon: <Hash size={14} /> };

export function Inspector({
  boot,
  bot,
  room,
  members,
  memoryEvent,
  roomNotesEvent,
  sessionAllowed,
  onUpdateBot,
  onDeleteBot,
  onSelectBot,
  onOpenProviders,
  onOpenMcp,
  onOpenConnectors,
  onRevokeTool,
  onToast,
  onClose
}: InspectorProps) {
  const [tab, setTab] = useState<Tab>("memory");
  const [files, setFiles] = useState<BotFiles | null>(null);
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<{ agents: string; memory: string }>({ agents: "", memory: "" });
  const [dirty, setDirty] = useState<{ agents: boolean; memory: boolean }>({ agents: false, memory: false });
  const [savingFile, setSavingFile] = useState<FileKind | null>(null);
  const [consolidating, setConsolidating] = useState(false);
  const [form, setForm] = useState<Partial<Bot> | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [mcpState, setMcpState] = useState<
    Record<string, { loading: boolean; tools?: McpToolInfo[]; error?: string }>
  >({});
  const [mcpHealth, setMcpHealth] = useState<Record<string, McpHealth>>({});
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [roomNotes, setRoomNotes] = useState("");
  const [roomNotesPath, setRoomNotesPath] = useState("");
  const [roomNotesLoading, setRoomNotesLoading] = useState(false);
  const [roomNotesDirty, setRoomNotesDirty] = useState(false);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [schedulesLoading, setSchedulesLoading] = useState(false);
  const [newSchedule, setNewSchedule] = useState<{ name: string; cron: string; conversationId: string; prompt: string; enabled: boolean }>({
    name: "",
    cron: "0 9 * * *",
    conversationId: "",
    prompt: "",
    enabled: true
  });
  const [creatingSchedule, setCreatingSchedule] = useState(false);
  const [showNewSchedule, setShowNewSchedule] = useState(false);
  const [researchUrl, setResearchUrl] = useState("");
  const [researchSaving, setResearchSaving] = useState(false);
  const [researchError, setResearchError] = useState<string | null>(null);

  const draftsRef = useRef(drafts);
  const dirtyRef = useRef(dirty);
  const fileTimers = useRef<{ agents?: number; memory?: number }>({});
  const settingsTimer = useRef<number | null>(null);
  const pendingPatch = useRef<Partial<Bot>>({});
  const saveStateTimer = useRef<number | null>(null);
  const roomNotesTimer = useRef<number | null>(null);
  const roomNotesDirtyRef = useRef(false);
  const roomNotesRef = useRef("");

  useEffect(() => {
    draftsRef.current = drafts;
  }, [drafts]);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  useEffect(() => {
    roomNotesDirtyRef.current = roomNotesDirty;
  }, [roomNotesDirty]);
  useEffect(() => {
    roomNotesRef.current = roomNotes;
  }, [roomNotes]);

  useEffect(() => {
    if (!bot) {
      setForm(null);
      return;
    }
    setForm({
      name: bot.name,
      emoji: bot.emoji,
      accent: bot.accent,
      role: bot.role,
      providerId: bot.providerId,
      model: bot.model,
      temperature: bot.temperature,
      toolsEnabled: bot.toolsEnabled,
      allowedTools: bot.allowedTools ?? null,
      systemPrompt: bot.systemPrompt
    });
    setSaveState("idle");
    setConfirmDelete(false);
    pendingPatch.current = {};
    if (settingsTimer.current) window.clearTimeout(settingsTimer.current);
  }, [bot?.id]);

  useEffect(() => {
    if (!bot) return;
    const currentBotId = bot.id;
    return () => {
      // Flush anything still waiting on a debounce before the inspector moves on.
      for (const kind of ["agents", "memory"] as FileKind[]) {
        const timer = fileTimers.current[kind];
        if (timer) {
          window.clearTimeout(timer);
          fileTimers.current[kind] = undefined;
        }
        if (dirtyRef.current[kind]) {
          void api.saveBotFile(currentBotId, kind, draftsRef.current[kind]).catch(() => undefined);
        }
      }
      if (settingsTimer.current) {
        window.clearTimeout(settingsTimer.current);
        settingsTimer.current = null;
        const patch = pendingPatch.current;
        pendingPatch.current = {};
        if (Object.keys(patch).length > 0) {
          void api.updateBot(currentBotId, patch).catch(() => undefined);
        }
      }
    };
  }, [bot?.id]);

  useEffect(() => {
    let cancelled = false;
    if (!bot) {
      setFiles(null);
      return;
    }
    setFilesLoading(true);
    setFilesError(null);
    setTab((current) => (current === "room" ? current : "memory"));
    setDirty({ agents: false, memory: false });
    for (const kind of ["agents", "memory"] as FileKind[]) {
      if (fileTimers.current[kind]) window.clearTimeout(fileTimers.current[kind]);
    }
    api
      .botFiles(bot.id)
      .then((data) => {
        if (cancelled) return;
        setFiles(data);
        setDrafts({ agents: data.agents, memory: data.memory });
        draftsRef.current = { agents: data.agents, memory: data.memory };
      })
      .catch((error) => {
        if (!cancelled) setFilesError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (!cancelled) setFilesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [bot?.id]);

  useEffect(() => {
    if (!bot || !memoryEvent || memoryEvent.botId !== bot.id) return;
    if (dirtyRef.current.memory) return;
    if (draftsRef.current.memory === memoryEvent.content) return;
    setDrafts((current) => ({ ...current, memory: memoryEvent.content }));
    draftsRef.current = { ...draftsRef.current, memory: memoryEvent.content };
    setFiles((current) => (current ? { ...current, memory: memoryEvent.content } : current));
  }, [memoryEvent?.at, bot?.id]);

  useEffect(() => {
    let cancelled = false;
    if (!room) {
      setRoomNotes("");
      setRoomNotesPath("");
      return;
    }
    setRoomNotesLoading(true);
    setRoomNotesDirty(false);
    roomNotesDirtyRef.current = false;
    api
      .roomFiles(room.id)
      .then((data) => {
        if (cancelled) return;
        setRoomNotes(data.notes);
        roomNotesRef.current = data.notes;
        setRoomNotesPath(data.path);
      })
      .catch((error) => {
        if (!cancelled) onToast(error instanceof Error ? error.message : "Could not read the room notes", "error");
      })
      .finally(() => {
        if (!cancelled) setRoomNotesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [room?.id]);

  useEffect(() => {
    if (!room || !roomNotesEvent || roomNotesEvent.roomId !== room.id) return;
    if (roomNotesDirtyRef.current) return;
    setRoomNotes(roomNotesEvent.content);
    roomNotesRef.current = roomNotesEvent.content;
  }, [roomNotesEvent?.at, room?.id]);

  useEffect(() => {
    if (tab !== "tools") return;
    void refreshAudit();
    void refreshMcpHealth();
  }, [tab]);

  useEffect(() => {
    if (tab !== "schedules") return;
    void loadSchedules();
  }, [tab]);

  useEffect(() => {
    return () => {
      for (const kind of ["agents", "memory"] as FileKind[]) {
        if (fileTimers.current[kind]) window.clearTimeout(fileTimers.current[kind]);
      }
      if (settingsTimer.current) window.clearTimeout(settingsTimer.current);
      if (saveStateTimer.current) window.clearTimeout(saveStateTimer.current);
      if (roomNotesTimer.current) window.clearTimeout(roomNotesTimer.current);
    };
  }, []);

  async function refreshAudit() {
    setAuditLoading(true);
    try {
      const data = await api.audit(30);
      setAuditEntries(data.entries);
    } catch {
      setAuditEntries([]);
    } finally {
      setAuditLoading(false);
    }
  }

  async function refreshMcpHealth() {
    try {
      const data = await api.mcpHealth();
      setMcpHealth(Object.fromEntries(data.servers.map((server) => [server.id, server])));
    } catch {
      // A failed health check should not break the panel.
    }
  }

  async function saveFile(kind: FileKind, value?: string) {
    if (!bot) return;
    const content = value ?? draftsRef.current[kind];
    setSavingFile(kind);
    try {
      await api.saveBotFile(bot.id, kind, content);
      setFiles((current) => (current ? { ...current, [kind]: content } : current));
      setDirty((current) => ({ ...current, [kind]: false }));
      onToast(`${kind === "memory" ? "MEMORY.md" : "AGENTS.md"} saved`, "success");
      setSaveState("saved");
      if (saveStateTimer.current) window.clearTimeout(saveStateTimer.current);
      saveStateTimer.current = window.setTimeout(() => setSaveState("idle"), 1800);
    } catch (error) {
      onToast(error instanceof Error ? error.message : "Could not save the file", "error");
    } finally {
      setSavingFile(null);
    }
  }

  function queueFileSave(kind: FileKind, value: string) {
    setDirty((current) => ({ ...current, [kind]: true }));
    if (fileTimers.current[kind]) window.clearTimeout(fileTimers.current[kind]);
    fileTimers.current[kind] = window.setTimeout(() => {
      void saveFile(kind, value);
    }, 900);
  }

  async function saveRoomNotes(value?: string) {
    if (!room) return;
    const notes = value ?? roomNotesRef.current;
    try {
      await api.saveRoomNotes(room.id, notes);
      setRoomNotesDirty(false);
      roomNotesDirtyRef.current = false;
      onToast("Room NOTES.md saved", "success");
    } catch (error) {
      onToast(error instanceof Error ? error.message : "Could not save the room notes", "error");
    }
  }

  function queueRoomNotesSave(value: string) {
    setRoomNotesDirty(true);
    roomNotesDirtyRef.current = true;
    if (roomNotesTimer.current) window.clearTimeout(roomNotesTimer.current);
    roomNotesTimer.current = window.setTimeout(() => {
      void saveRoomNotes(value);
    }, 900);
  }

  async function rememberUrl() {
    const trimmed = researchUrl.trim();
    if (!trimmed) return;
    try {
      new URL(trimmed);
    } catch {
      setResearchError("That is not a valid URL.");
      return;
    }
    const targetKind = room ? "room" : "bot";
    const targetId = room ? room.id : bot!.id;
    setResearchSaving(true);
    setResearchError(null);
    try {
      await api.rememberUrl({ url: trimmed, targetKind, targetId });
      setResearchUrl("");
      onToast(
        `Saved ${targetKind === "room" ? "page" : "article"} to ${targetKind === "room" ? room!.name : bot!.name}'s ${
          targetKind === "room" ? "NOTES.md" : "MEMORY.md"
        }`,
        "success"
      );
      // Refresh the file content so the editor shows the newly appended text.
      if (room) {
        const data = await api.roomFiles(room.id);
        setRoomNotes(data.notes);
        roomNotesRef.current = data.notes;
      } else {
        const data = await api.botFiles(bot!.id);
        setDrafts((current) => ({ ...current, memory: data.memory }));
        draftsRef.current = { ...draftsRef.current, memory: data.memory };
        setFiles((current) => (current ? { ...current, memory: data.memory } : current));
      }
    } catch (error) {
      setResearchError(error instanceof Error ? error.message : "Could not save the page.");
      onToast(error instanceof Error ? error.message : "Could not save the page.", "error");
    } finally {
      setResearchSaving(false);
    }
  }

  async function loadSchedules() {
    setSchedulesLoading(true);
    try {
      const data = await api.schedules();
      setSchedules(data.schedules);
    } catch {
      setSchedules([]);
    } finally {
      setSchedulesLoading(false);
    }
  }

  async function createSchedule() {
    const { name, cron, conversationId, prompt, enabled } = newSchedule;
    if (!name || !cron || !conversationId || !prompt) {
      onToast("Fill in every field.", "error");
      return;
    }
    setCreatingSchedule(true);
    try {
      await api.createSchedule({ name, cron, conversationId, prompt, enabled });
      setNewSchedule({ name: "", cron: "0 9 * * *", conversationId: "", prompt: "", enabled: true });
      await loadSchedules();
      onToast("Schedule created", "success");
    } catch (error) {
      onToast(error instanceof Error ? error.message : "Could not create the schedule", "error");
    } finally {
      setCreatingSchedule(false);
    }
  }

  async function toggleSchedule(schedule: Schedule) {
    try {
      await api.updateSchedule(schedule.id, { enabled: !schedule.enabled });
      await loadSchedules();
    } catch (error) {
      onToast(error instanceof Error ? error.message : "Could not update the schedule", "error");
    }
  }

  async function deleteSchedule(scheduleId: string) {
    if (!window.confirm("Delete this schedule?")) return;
    try {
      await api.deleteSchedule(scheduleId);
      await loadSchedules();
      onToast("Schedule deleted", "success");
    } catch (error) {
      onToast(error instanceof Error ? error.message : "Could not delete the schedule", "error");
    }
  }

  async function runSchedule(scheduleId: string) {
    try {
      await api.runSchedule(scheduleId);
      await loadSchedules();
      onToast("Schedule ran", "success");
    } catch (error) {
      onToast(error instanceof Error ? error.message : "Could not run the schedule", "error");
    }
  }

  function change(patch: Partial<Bot>) {
    setForm((current) => ({ ...current, ...patch }));
    Object.assign(pendingPatch.current, patch);
    setSaveState("saving");
    if (settingsTimer.current) window.clearTimeout(settingsTimer.current);
    settingsTimer.current = window.setTimeout(() => {
      void flushSettings();
    }, 650);
  }

  async function flushSettings() {
    if (!bot) return;
    const patch = pendingPatch.current;
    pendingPatch.current = {};
    if (Object.keys(patch).length === 0) {
      setSaveState("idle");
      return;
    }
    try {
      await onUpdateBot(patch);
      setSaveState("saved");
      if (saveStateTimer.current) window.clearTimeout(saveStateTimer.current);
      saveStateTimer.current = window.setTimeout(() => setSaveState("idle"), 1800);
    } catch (error) {
      setSaveState("error");
      onToast(error instanceof Error ? error.message : "Could not save settings", "error");
    }
  }

  async function consolidate() {
    if (!bot) return;
    setConsolidating(true);
    try {
      const result = await api.consolidateMemory(bot.id);
      setDrafts((current) => ({ ...current, memory: result.content }));
      draftsRef.current = { ...draftsRef.current, memory: result.content };
      setFiles((current) => (current ? { ...current, memory: result.content } : current));
      setDirty((current) => ({ ...current, memory: false }));
      onToast(result.method === "model" ? "Memory consolidated with the model" : "Memory consolidated locally", "success");
    } catch (error) {
      onToast(error instanceof Error ? error.message : "Could not consolidate memory", "error");
    } finally {
      setConsolidating(false);
    }
  }

  async function discover(serverId: string) {
    setMcpState((current) => ({ ...current, [serverId]: { loading: true } }));
    try {
      const result = await api.mcpTools(serverId);
      setMcpState((current) => ({
        ...current,
        [serverId]: { loading: false, tools: result.tools, error: result.error }
      }));
      void refreshMcpHealth();
    } catch (error) {
      setMcpState((current) => ({
        ...current,
        [serverId]: { loading: false, error: error instanceof Error ? error.message : String(error) }
      }));
    }
  }

  function copyPath(path: string) {
    void navigator.clipboard.writeText(path).then(() => onToast("Path copied", "success"));
  }

  if (!bot || !form) {
    return (
      <aside className="inspector">
        <div className="inspector-head">
          <h3>Inspector</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close inspector">
            <X size={16} />
          </button>
        </div>
        <div className="inspector-empty">
          <Sparkles size={22} />
          <p>Select a bot to inspect its memory and settings.</p>
        </div>
      </aside>
    );
  }

  const provider = boot.providers.find((item) => item.id === form.providerId);
  const activeTab = tab;
  const tabs = room ? [...baseTabs, roomTab] : baseTabs;
  const fileKey: FileKind = activeTab === "instructions" ? "agents" : "memory";
  const fileContent = drafts[fileKey];
  const filePath = files?.paths[fileKey] ?? `data/bots/${bot.slug}/${fileKey === "agents" ? "AGENTS.md" : "MEMORY.md"}`;
  const isDirty = dirty[fileKey];

  const discoveredMcpTools = Object.values(mcpState).flatMap((state) => state.tools ?? []);
  const allKnownToolNames = [
    ...boot.builtinTools.map((tool) => tool.name),
    ...discoveredMcpTools.map((tool) => tool.name)
  ];
  const allowedList = Array.isArray(form.allowedTools) ? form.allowedTools : null;
  const toolAllowed = (name: string) => (allowedList ? allowedList.includes(name) : true);

  function toggleTool(name: string) {
    const current = allowedList ?? allKnownToolNames;
    const next = current.includes(name) ? current.filter((item) => item !== name) : [...current, name];
    const coversAll = allKnownToolNames.every((item) => next.includes(item));
    change({ allowedTools: coversAll ? null : next });
  }

  function onEditorKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void saveFile(fileKey, draftsRef.current[fileKey]);
    }
  }

  return (
    <aside className="inspector">
      <div className="inspector-head">
        <div className="inspector-title">
          <span className="eyebrow">Inspector</span>
          {room && (
            <span className="room-context">
              in <strong>{room.name}</strong>
            </span>
          )}
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close inspector">
          <X size={16} />
        </button>
      </div>

      {room && members.length > 1 && (
        <div className="inspect-switch">
          <label htmlFor="inspect-bot">Inspecting</label>
          <select id="inspect-bot" value={bot.id} onChange={(event) => onSelectBot(event.target.value)}>
            {members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.emoji} {member.name} — {member.role}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="bot-card" style={{ "--accent": form.accent ?? bot.accent } as CSSProperties}>
        <Avatar emoji={form.emoji ?? bot.emoji} name={bot.name} accent={form.accent ?? bot.accent} size="lg" />
        <div className="bot-card-main">
          <div className="bot-card-name">
            {form.name ?? bot.name}
            <span className={`save-badge ${saveState}`}>
              {saveState === "saving" ? (
                <>
                  <Loader2 size={10} className="spin" /> saving
                </>
              ) : saveState === "saved" ? (
                <>
                  <Check size={10} /> saved
                </>
              ) : saveState === "error" ? (
                "error"
              ) : (
                <>
                  <span className="save-dot" /> in sync
                </>
              )}
            </span>
          </div>
          <div className="bot-card-role">{form.role ?? bot.role}</div>
          <div className="bot-card-model">
            {provider?.name ?? "No provider"} <span>·</span> {form.model ?? bot.model}
          </div>
        </div>
      </div>

      <div className="tabs" role="tablist">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={activeTab === item.id}
            className={`tab ${activeTab === item.id ? "active" : ""}`}
            onClick={() => setTab(item.id)}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>

      <div className="inspector-body">
        {(activeTab === "memory" || activeTab === "instructions") && (
          <div className="file-panel">
            <div className="file-head">
              <div>
                <div className="file-title">
                  {activeTab === "memory" ? <Brain size={14} /> : <FileCode2 size={14} />}
                  {activeTab === "memory" ? "MEMORY.md" : "AGENTS.md"}
                  {isDirty && <span className="unsaved">unsaved</span>}
                </div>
                <button type="button" className="file-path" onClick={() => copyPath(filePath)} title="Copy path">
                  <code>{filePath}</code>
                  <Copy size={11} />
                </button>
              </div>
              <div className="file-actions">
                {activeTab === "memory" && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => void consolidate()} disabled={consolidating}>
                    {consolidating ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}
                    Consolidate
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void saveFile(fileKey)}
                  disabled={!isDirty || savingFile !== null}
                >
                  {savingFile === fileKey ? <Loader2 size={13} className="spin" /> : <Save size={13} />}
                  Save
                </button>
              </div>
            </div>

            <p className="file-note">
              {activeTab === "memory"
                ? "Loaded into context on every turn. A compact note is appended after each reply; edit or consolidate it freely."
                : "The bot's operating instructions. Saved to the bot folder and loaded alongside MEMORY.md."}
            </p>

            {filesLoading ? (
              <div className="editor-loading">
                <Loader2 size={16} className="spin" /> Reading the bot folder…
              </div>
            ) : filesError ? (
              <div className="inspector-error">{filesError}</div>
            ) : (
              <textarea
                className="file-editor"
                value={fileContent}
                onChange={(event) => {
                  const value = event.target.value;
                  setDrafts((current) => ({ ...current, [fileKey]: value }));
                  draftsRef.current = { ...draftsRef.current, [fileKey]: value };
                  queueFileSave(fileKey, value);
                }}
                onKeyDown={onEditorKeyDown}
                spellCheck={false}
                aria-label={`${activeTab === "memory" ? "MEMORY.md" : "AGENTS.md"} editor`}
              />
            )}

            <div className="editor-foot">
              <span>{fileContent.split("\n").length} lines</span>
              <span>{fileContent.length.toLocaleString()} chars</span>
              <span>Auto-saves after 900 ms</span>
              <span className="editor-foot-right">
                {savingFile === fileKey ? "Saving…" : isDirty ? "Unsaved changes" : "On disk"}
              </span>
            </div>

            {activeTab === "memory" && (
              <div className="research-panel">
                <div className="file-head">
                  <div>
                    <div className="file-title">
                      <Save size={14} /> Save page to MEMORY.md
                    </div>
                  </div>
                </div>
                <div className="research-form">
                  <input
                    className="research-url"
                    value={researchUrl}
                    onChange={(event) => setResearchUrl(event.target.value)}
                    placeholder="https://example.com/article"
                    aria-label="URL to save to memory"
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => void rememberUrl()}
                    disabled={researchSaving || !researchUrl.trim()}
                  >
                    {researchSaving ? <Loader2 size={13} className="spin" /> : <Save size={13} />}
                    {researchSaving ? "Saving…" : "Save"}
                  </button>
                  {researchError && <span className="research-error">{researchError}</span>}
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === "room" && room && (
          <div className="file-panel">
            <div className="file-head">
              <div>
                <div className="file-title">
                  <Hash size={14} /> NOTES.md
                  {roomNotesDirty && <span className="unsaved">unsaved</span>}
                </div>
                <button type="button" className="file-path" onClick={() => copyPath(roomNotesPath)} title="Copy path">
                  <code>{roomNotesPath || `data/rooms/${room.id}/NOTES.md`}</code>
                  <Copy size={11} />
                </button>
              </div>
              <div className="file-actions">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void saveRoomNotes()}
                  disabled={!roomNotesDirty}
                >
                  <Save size={13} /> Save
                </button>
              </div>
            </div>
            <p className="file-note">
              Shared by every agent in this room. Loaded into each member's prompt and updated after room activity.
            </p>
            {roomNotesLoading ? (
              <div className="editor-loading">
                <Loader2 size={16} className="spin" /> Reading room notes…
              </div>
            ) : (
              <textarea
                className="file-editor"
                value={roomNotes}
                onChange={(event) => {
                  setRoomNotes(event.target.value);
                  queueRoomNotesSave(event.target.value);
                }}
                spellCheck={false}
                aria-label="Room NOTES.md editor"
              />
            )}
            <div className="editor-foot">
              <span>{roomNotes.split("\n").length} lines</span>
              <span>{roomNotes.length.toLocaleString()} chars</span>
              <span>Auto-saves after 900 ms</span>
              <span className="editor-foot-right">{roomNotesDirty ? "Unsaved changes" : "On disk"}</span>
            </div>

            <div className="research-panel">
              <div className="file-head">
                <div>
                  <div className="file-title">
                    <Save size={14} /> Save page to NOTES.md
                  </div>
                </div>
              </div>
              <div className="research-form">
                <input
                  className="research-url"
                  value={researchUrl}
                  onChange={(event) => setResearchUrl(event.target.value)}
                  placeholder="https://example.com/article"
                  aria-label="URL to save to room notes"
                />
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void rememberUrl()}
                  disabled={researchSaving || !researchUrl.trim()}
                >
                  {researchSaving ? <Loader2 size={13} className="spin" /> : <Save size={13} />}
                  {researchSaving ? "Saving…" : "Save"}
                </button>
                {researchError && <span className="research-error">{researchError}</span>}
              </div>
            </div>
          </div>
        )}

        {activeTab === "schedules" && (
          <div className="file-panel">
            <div className="file-head">
              <div>
                <div className="file-title">
                  <Clock size={14} /> Scheduled bot jobs
                </div>
                <p className="file-note">
                  Cron schedules that post a message to a conversation on a recurring schedule. Uses 5-field cron
                  (minute hour day month weekday), e.g. <code>0 9 * * *</code> for every day at 9:00.
                </p>
              </div>
              <div className="file-actions">
                {schedulesLoading ? (
                  <Loader2 size={13} className="spin" />
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => void loadSchedules()}
                    >
                      <RefreshCw size={13} /> Refresh
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => void setShowNewSchedule((current) => !current)}
                    >
                      <Plus size={13} /> New schedule
                    </button>
                  </>
                )}
              </div>
            </div>

            {showNewSchedule && (
              <div className="research-form">
                <input
                  className="research-url"
                  value={newSchedule.name}
                  onChange={(event) => setNewSchedule((current) => ({ ...current, name: event.target.value }))}
                  placeholder="Schedule name"
                  aria-label="Schedule name"
                />
                <input
                  className="research-url"
                  value={newSchedule.cron}
                  onChange={(event) => setNewSchedule((current) => ({ ...current, cron: event.target.value }))}
                  placeholder="0 9 * * *"
                  aria-label="Cron expression"
                />
                <input
                  className="research-url"
                  value={newSchedule.conversationId}
                  onChange={(event) => setNewSchedule((current) => ({ ...current, conversationId: event.target.value }))}
                  placeholder="dm:bot-id or room:room-id"
                  aria-label="Conversation ID"
                />
                <textarea
                  className="file-editor"
                  value={newSchedule.prompt}
                  onChange={(event) => setNewSchedule((current) => ({ ...current, prompt: event.target.value }))}
                  placeholder="Message to send on each run"
                  rows={3}
                  aria-label="Schedule prompt"
                />
                <label className="schedule-enabled-label">
                  <input
                    type="checkbox"
                    checked={newSchedule.enabled}
                    onChange={(event) => setNewSchedule((current) => ({ ...current, enabled: event.target.checked }))}
                  />
                  Enabled
                </label>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void createSchedule()}
                  disabled={creatingSchedule}
                >
                  {creatingSchedule ? <Loader2 size={13} className="spin" /> : <Save size={13} />}
                  Create
                </button>
              </div>
            )}

            {schedules.length === 0 && !schedulesLoading && (
              <div className="inspector-empty">
                <Clock size={22} />
                <p>No schedules yet. Create one to have a bot post on a recurring schedule.</p>
              </div>
            )}

            {schedules.map((schedule) => (
              <div key={schedule.id} className="schedule-row">
                <div className="schedule-info">
                  <div className="schedule-name">
                    {schedule.name}
                    {schedule.enabled ? "" : <span className="schedule-disabled"> · disabled</span>}
                  </div>
                  <div className="schedule-meta">
                    <code>{schedule.cron}</code>
                    <span className="dot-sep">·</span>
                    <code>{schedule.conversationId}</code>
                    <span className="dot-sep">·</span>
                    <span>{new Date(schedule.nextRunAt).toLocaleString()}</span>
                    {schedule.lastRunAt && (
                      <>
                        <span className="dot-sep">·</span>
                        <span>last run {new Date(schedule.lastRunAt).toLocaleString()}</span>
                      </>
                    )}
                  </div>
                  <div className="schedule-prompt">{schedule.prompt}</div>
                </div>
                <div className="schedule-actions">
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => void toggleSchedule(schedule)}
                    title={schedule.enabled ? "Disable" : "Enable"}
                  >
                    {schedule.enabled ? <ShieldCheck size={14} /> : <ShieldCheck size={14} opacity={0.5} />}
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => void runSchedule(schedule.id)}
                    title="Run now"
                  >
                    <Play size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => void deleteSchedule(schedule.id)}
                    title="Delete"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {activeTab === "settings" && (
          <div className="settings-panel">
            <div className="field-row">
              <div className="field">
                <label htmlFor="bot-name">Name</label>
                <input
                  id="bot-name"
                  value={form.name ?? ""}
                  onChange={(event) => change({ name: event.target.value })}
                  maxLength={40}
                />
              </div>
              <div className="field field-emoji">
                <label htmlFor="bot-emoji">Avatar</label>
                <input
                  id="bot-emoji"
                  value={form.emoji ?? ""}
                  onChange={(event) => change({ emoji: event.target.value })}
                  maxLength={8}
                />
              </div>
            </div>
            <div className="emoji-row">
              {emojis.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  className={`emoji-choice ${form.emoji === emoji ? "active" : ""}`}
                  onClick={() => change({ emoji })}
                >
                  {emoji}
                </button>
              ))}
            </div>

            <div className="field">
              <label htmlFor="bot-role">Role</label>
              <input
                id="bot-role"
                value={form.role ?? ""}
                onChange={(event) => change({ role: event.target.value })}
                maxLength={80}
              />
            </div>

            <div className="field">
              <label htmlFor="bot-persona">Persona prompt</label>
              <textarea
                id="bot-persona"
                className="small-editor"
                value={form.systemPrompt ?? ""}
                onChange={(event) => change({ systemPrompt: event.target.value })}
                rows={5}
              />
              <span className="field-hint">This is the bot's identity. Operating rules live in AGENTS.md.</span>
            </div>

            <div className="field">
              <label>Accent</label>
              <div className="accent-row">
                {accents.map((accent) => (
                  <button
                    key={accent}
                    type="button"
                    className={`accent-dot ${form.accent === accent ? "active" : ""}`}
                    style={{ background: accent }}
                    onClick={() => change({ accent })}
                    aria-label={`Accent ${accent}`}
                  />
                ))}
                <input
                  type="color"
                  className="color-input"
                  value={form.accent ?? "#c8f85a"}
                  onChange={(event) => change({ accent: event.target.value })}
                  aria-label="Custom accent color"
                />
              </div>
            </div>

            <div className="divider" />

            <div className="field">
              <label htmlFor="bot-provider">Provider</label>
              <select
                id="bot-provider"
                value={form.providerId ?? ""}
                onChange={(event) => {
                  const providerId = event.target.value;
                  const next = boot.providers.find((item) => item.id === providerId);
                  change({ providerId, model: next?.models[0] ?? form.model });
                }}
              >
                {boot.providers.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
              <button type="button" className="link-btn" onClick={onOpenProviders}>
                Manage providers
              </button>
            </div>

            <div className="field">
              <label htmlFor="bot-model">Model</label>
              <input
                id="bot-model"
                list={`models-${bot.id}`}
                value={form.model ?? ""}
                onChange={(event) => change({ model: event.target.value })}
                placeholder="model id"
              />
              <datalist id={`models-${bot.id}`}>
                {(provider?.models ?? []).map((model) => (
                  <option key={model} value={model} />
                ))}
              </datalist>
              <span className="field-hint">
                Route this bot to any OpenAI-compatible model. {provider?.kind === "demo" ? "Demo works offline." : ""}
              </span>
            </div>

            <div className="field">
              <div className="label-row">
                <label htmlFor="bot-temp">Temperature</label>
                <span className="value-pill">{Number(form.temperature ?? 0.7).toFixed(2)}</span>
              </div>
              <input
                id="bot-temp"
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                value={form.temperature ?? 0.7}
                onChange={(event) => change({ temperature: Number(event.target.value) })}
              />
            </div>

            <label className="toggle-row">
              <span>
                <strong>Tool execution</strong>
                <small>Allow this bot to request shell, file, and MCP tools. Every call needs approval.</small>
              </span>
              <button
                type="button"
                className={`switch ${form.toolsEnabled ? "on" : ""}`}
                onClick={() => change({ toolsEnabled: !form.toolsEnabled })}
                aria-pressed={Boolean(form.toolsEnabled)}
                aria-label="Toggle tools"
              >
                <span />
              </button>
            </label>

            <label className="toggle-row">
              <span>
                <strong>Pin to top</strong>
                <small>Keep this bot above the others in the sidebar.</small>
              </span>
              <button
                type="button"
                className={`switch ${bot.pinned ? "on" : ""}`}
                onClick={() => void onUpdateBot({ pinned: !bot.pinned })}
                aria-pressed={Boolean(bot.pinned)}
                aria-label="Toggle pin"
              >
                <span />
              </button>
            </label>

            <div className="divider" />
            <div className="danger-zone">
              <div>
                <strong>Delete bot</strong>
                <p>Its memory folder moves to data/bots/_trash. The conversations are removed.</p>
              </div>
              {!confirmDelete ? (
                <button type="button" className="btn btn-ghost btn-sm danger-text" onClick={() => setConfirmDelete(true)}>
                  <Trash2 size={13} /> Delete
                </button>
              ) : (
                <div className="confirm-row">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmDelete(false)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => {
                      void onDeleteBot(bot.id);
                      setConfirmDelete(false);
                    }}
                  >
                    Confirm delete
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === "tools" && (
          <div className="tools-panel">
            <div className="tool-status-card">
              <div>
                <strong>Tool execution {form.toolsEnabled ? "is on" : "is off"}</strong>
                <p>Approval cards appear inline before any command runs. Nothing is silent.</p>
              </div>
              <button
                type="button"
                className={`switch ${form.toolsEnabled ? "on" : ""}`}
                onClick={() => change({ toolsEnabled: !form.toolsEnabled })}
                aria-pressed={Boolean(form.toolsEnabled)}
                aria-label="Toggle tools"
              >
                <span />
              </button>
            </div>

            {sessionAllowed.length > 0 && (
              <>
                <div className="panel-label">Always allowed this session</div>
                <div className="session-chips">
                  {sessionAllowed.map((name) => (
                    <span key={name} className="session-chip">
                      <ShieldCheck size={11} />
                      {name}
                      <button type="button" onClick={() => onRevokeTool(name)} aria-label={`Revoke ${name}`}>
                        <X size={10} />
                      </button>
                    </span>
                  ))}
                </div>
              </>
            )}

            <div className="panel-label with-action">
              <span>Allowed tools for this bot</span>
              {allowedList && (
                <button type="button" className="link-btn" onClick={() => change({ allowedTools: null })}>
                  Reset to all
                </button>
              )}
            </div>
            <p className="muted-note">
              {allowedList
                ? `${allowedList.length} of ${allKnownToolNames.length} tools allowed.`
                : "All tools are allowed. Uncheck one to narrow it."}
            </p>

            <div className="tool-list">
              {boot.builtinTools.map((tool) => (
                <div key={tool.name} className="tool-item">
                  <span className="tool-item-icon">
                    <FileText size={14} />
                  </span>
                  <div>
                    <code>{tool.name}</code>
                    <p>{tool.description}</p>
                  </div>
                  <input
                    type="checkbox"
                    className="tool-check"
                    checked={toolAllowed(tool.name)}
                    onChange={() => toggleTool(tool.name)}
                    aria-label={`Allow ${tool.name}`}
                  />
                </div>
              ))}
            </div>

            <div className="panel-label with-action">
              <span>MCP servers</span>
              <button type="button" className="link-btn" onClick={onOpenMcp}>
                Manage
              </button>
            </div>
            {boot.mcpServers.length === 0 && <p className="muted-note">No MCP servers configured. Add one to expose its tools here.</p>}
            <div className="mcp-list">
              {boot.mcpServers.map((server) => {
                const state = mcpState[server.id];
                const health = mcpHealth[server.id];
                const dotState = health ? (health.ok ? "ok" : "bad") : server.enabled ? "on" : "";
                return (
                  <div key={server.id} className="mcp-item">
                    <div className="mcp-head">
                      <span className={`mcp-dot ${dotState}`} title={health ? (health.ok ? `${health.toolCount} tools` : health.error) : undefined} />
                      <div>
                        <strong>{server.name}</strong>
                        <code>
                          {server.command} {server.args.join(" ")}
                        </code>
                        <span
                          className={`mcp-approval ${
                            server.approvedSignature ? "approved" : server.rejectedSignature ? "rejected" : "pending"
                          }`}
                        >
                          {server.approvedSignature ? "Approved" : server.rejectedSignature ? "Rejected" : "Needs approval"}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => void discover(server.id)}
                        disabled={state?.loading}
                      >
                        {state?.loading ? <Loader2 size={12} className="spin" /> : <Plug size={12} />}
                        Discover
                      </button>
                    </div>
                    {health && !health.ok && <div className="mcp-error">{health.error}</div>}
                    {state?.error && <div className="mcp-error">{state.error}</div>}
                    {state?.tools && state.tools.length > 0 && (
                      <div className="mcp-tools">
                        {state.tools.map((tool) => {
                          const exposed = `${server.slug}_${tool.name}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60);
                          const exposedName = `mcp__${exposed}`;
                          return (
                            <div key={tool.name} className="mcp-tool-row">
                              <code>{tool.name}</code>
                              <span>{tool.description}</span>
                              <input
                                type="checkbox"
                                className="tool-check"
                                checked={toolAllowed(exposedName)}
                                onChange={() => toggleTool(exposedName)}
                                aria-label={`Allow ${tool.name}`}
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {state?.tools && state.tools.length === 0 && !state.error && (
                      <div className="mcp-empty">This server exposes no tools.</div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="panel-label with-action">
              <span>Connectors</span>
              <button type="button" className="link-btn" onClick={onOpenConnectors}>
                Manage
              </button>
            </div>
            {boot.connectors.length === 0 ? (
              <p className="muted-note">
                No connectors yet. Add Shopify, GitHub, Slack, Notion, or any HTTP API and agents can call them with your
                approval.
              </p>
            ) : (
              <div className="mcp-list">
                {boot.connectors.map((connector) => (
                  <div key={connector.id} className="mcp-item">
                    <div className="mcp-head">
                      <span
                        className={`mcp-dot ${connector.enabled ? "on" : ""}`}
                        title={connector.enabled ? "Enabled" : "Disabled"}
                      />
                      <div>
                        <strong>{connector.name}</strong>
                        <code>{connector.baseUrl}</code>
                      </div>
                      <span className="preset-chip">{connector.kind}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="panel-label with-action">
              <span>Recent tool activity</span>
              <button type="button" className="link-btn" onClick={() => void refreshAudit()} disabled={auditLoading}>
                {auditLoading ? "Loading…" : "Refresh"}
              </button>
            </div>
            <div className="audit-list">
              {auditEntries.length === 0 && <p className="muted-note">No tool activity recorded yet.</p>}
              {auditEntries.map((entry) => (
                <div key={entry.id} className="audit-item">
                  <span className={`audit-dot ${entry.approved ? entry.status : "denied"}`} />
                  <div className="audit-main">
                    <div className="audit-title">
                      <strong>{entry.tool}</strong>
                      <span className={`audit-status ${entry.approved ? entry.status : "denied"}`}>
                        {entry.approved ? entry.status : "denied"}
                      </span>
                      {entry.exitCode !== undefined && entry.exitCode !== null && (
                        <span className="audit-meta">exit {entry.exitCode}</span>
                      )}
                      <time>{new Date(entry.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>
                    </div>
                    <code className="audit-args">{entry.argsPreview || "(no arguments)"}</code>
                  </div>
                </div>
              ))}
            </div>

            <div className="sandbox-note">
              <Plug size={13} />
              Shell and file tools are jailed to <code>data/workspace</code>. MCP tools run with the command you configured.
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
