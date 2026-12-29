import {
  CircleAlert,
  Check,
  Info,
  Loader2,
  RefreshCw,
  Sparkles,
  X
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode
} from "react";
import type {
  Bot,
  Bootstrap,
  ComposerDraft,
  Connector,
  McpServer,
  Message,
  Provider,
  Room,
  Selection,
  ToastItem,
  Workspace
} from "./lib/types";
import { api } from "./lib/api";
import { Sidebar } from "./components/Sidebar";
import { ChatPane } from "./components/ChatPane";
import { Inspector } from "./components/Inspector";
import { CommandPalette } from "./components/CommandPalette";
import {
  CreateBotModal,
  CreateRoomModal,
  ConnectorsModal,
  DataModal,
  MarketplaceModal,
  McpModal,
  ObservabilityModal,
  ProvidersModal,
  ToolsModal
} from "./components/Modals";

const SELECTION_KEY = "krl-bots:selection";
const LEGACY_SELECTION_KEY = "grok-bot:selection";
const ALLOWED_KEY = "krl-bots:allowed-tools";
const LEGACY_ALLOWED_KEY = "grok-bot:allowed-tools";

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

interface ServerEvent {
  type: string;
  at?: number;
  [key: string]: unknown;
}

function conversationIdOf(selection: Selection): string {
  return selection.kind === "dm" ? `dm:${selection.botId}` : `room:${selection.roomId}`;
}

function isSelectionValid(selection: Selection, boot: Bootstrap): boolean {
  return selection.kind === "dm"
    ? boot.bots.some((bot) => bot.id === selection.botId)
    : boot.rooms.some((room) => room.id === selection.roomId);
}

function defaultSelection(boot: Bootstrap): Selection | null {
  const room = boot.rooms[0];
  if (room) return { kind: "room", roomId: room.id };
  const bot = boot.bots[0];
  if (bot) return { kind: "dm", botId: bot.id };
  return null;
}

function readStoredSelection(): Selection | null {
  try {
    const raw = localStorage.getItem(SELECTION_KEY) ?? localStorage.getItem(LEGACY_SELECTION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Selection;
    if (parsed && parsed.kind === "dm" && typeof parsed.botId === "string") return parsed;
    if (parsed && parsed.kind === "room" && typeof parsed.roomId === "string") return parsed;
    return null;
  } catch {
    return null;
  }
}

function groupMessages(messages: Message[]): Record<string, Message[]> {
  const grouped: Record<string, Message[]> = {};
  for (const message of messages) {
    if (!grouped[message.conversationId]) grouped[message.conversationId] = [];
    grouped[message.conversationId].push(message);
  }
  for (const list of Object.values(grouped)) list.sort((a, b) => a.createdAt - b.createdAt);
  return grouped;
}

function mergeMessages(server: Message[], local: Message[]): Message[] {
  const localById = new Map(local.map((message) => [message.id, message]));
  const merged = server.map((message) => {
    const pendingLocal = localById.get(message.id);
    return pendingLocal && pendingLocal.pending && pendingLocal.content.length > message.content.length
      ? pendingLocal
      : message;
  });
  const known = new Set(merged.map((message) => message.id));
  for (const message of local) {
    if (message.pending && !known.has(message.id)) merged.push(message);
  }
  merged.sort((a, b) => a.createdAt - b.createdAt);
  return merged;
}

function upsertById<T extends { id: string }>(items: T[], item: T): T[] {
  const index = items.findIndex((current) => current.id === item.id);
  if (index < 0) return [...items, item];
  const next = items.slice();
  next[index] = item;
  return next;
}

function displayOrder<T extends { pinned?: boolean; order?: number; createdAt: number }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    const orderA = a.order ?? Number.MAX_SAFE_INTEGER;
    const orderB = b.order ?? Number.MAX_SAFE_INTEGER;
    if (orderA !== orderB) return orderA - orderB;
    return a.createdAt - b.createdAt;
  });
}

const toastIcons: Record<ToastItem["level"], ReactNode> = {
  info: <Info size={15} />,
  success: <Check size={15} />,
  error: <CircleAlert size={15} />
};

export default function App() {
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [messagesByConversation, setMessagesByConversation] = useState<Record<string, Message[]>>({});
  const [typing, setTyping] = useState<Record<string, string[]>>({});
  const [connected, setConnected] = useState(false);
  const [sending, setSending] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [inspectBotId, setInspectBotId] = useState<string | null>(null);
  const [memoryEvent, setMemoryEvent] = useState<MemoryEvent | null>(null);
  const [roomNotesEvent, setRoomNotesEvent] = useState<RoomNotesEvent | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [modal, setModal] = useState<
    null | "bot" | "room" | "providers" | "mcp" | "connectors" | "data" | "tools" | "observability" | "marketplace"
  >(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [workspace, setWorkspace] = useState<Workspace | undefined>(undefined);
  const [sessionAllowed, setSessionAllowed] = useState<string[]>(() => {
    try {
      const raw = sessionStorage.getItem(ALLOWED_KEY) ?? sessionStorage.getItem(LEGACY_ALLOWED_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
    } catch {
      return [];
    }
  });
  const [draft, setDraft] = useState<ComposerDraft | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);

  const currentConversation = useRef<string | null>(null);
  const toastId = useRef(0);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    try {
      sessionStorage.setItem(ALLOWED_KEY, JSON.stringify(sessionAllowed));
    } catch {
      // Ignore storage failures.
    }
  }, [sessionAllowed]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((value) => !value);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const toast = useCallback((message: string, level: ToastItem["level"] = "info") => {
    const id = (toastId.current += 1);
    setToasts((current) => [...current.slice(-3), { id, level, message }]);
    const timer = window.setTimeout(() => {
      setToasts((current) => current.filter((item) => item.id !== id));
    }, 4600);
    timers.current.push(timer);
  }, []);

  useEffect(() => {
    return () => {
      for (const timer of timers.current) window.clearTimeout(timer);
    };
  }, []);

  const loadBoot = useCallback(async () => {
    setLoadError(null);
    try {
      const data = await api.bootstrap();
      setBoot(data);
      setWorkspace(
        data.workspaces?.find((ws) => ws.slug === data.activeWorkspace) ?? data.workspaces?.[0] ?? undefined
      );
      setMessagesByConversation((current) => {
        const grouped = groupMessages(data.messages);
        const next = { ...grouped };
        for (const id of Object.keys(next)) {
          const local = current[id];
          if (local) next[id] = mergeMessages(next[id], local);
        }
        for (const [id, local] of Object.entries(current)) {
          if (!next[id] && local.some((message) => message.pending)) next[id] = local;
        }
        return next;
      });
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error));
    }
  }, []);

  useEffect(() => {
    void loadBoot();
  }, [loadBoot]);

  /* ---------------------------------------------------------------- */
  /* Realtime events                                                   */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    const source = new EventSource("/api/events");

    const appendOrReplace = (message: Message) => {
      setMessagesByConversation((current) => {
        const conversation = message.conversationId;
        const list = current[conversation];
        if (!list) return current;
        const index = list.findIndex((item) => item.id === message.id);
        let nextList: Message[];
        if (index < 0) {
          nextList = [...list, message].sort((a, b) => a.createdAt - b.createdAt);
        } else {
          nextList = list.slice();
          nextList[index] = message;
        }
        return { ...current, [conversation]: nextList };
      });
    };

    source.onopen = () => {
      setConnected(true);
      // Catch up on anything missed while the stream was disconnected.
      const conversation = currentConversation.current;
      if (conversation) {
        void api
          .messages(conversation)
          .then(({ messages }) => {
            setMessagesByConversation((current) => ({
              ...current,
              [conversation]: mergeMessages(messages, current[conversation] ?? [])
            }));
          })
          .catch(() => undefined);
      }
    };
    source.onerror = () => setConnected(false);

    source.onmessage = (event) => {
      if (!event.data) return;
      let data: ServerEvent;
      try {
        data = JSON.parse(event.data) as ServerEvent;
      } catch {
        return;
      }

      switch (data.type) {
        case "connected":
          setConnected(true);
          return;
        case "message": {
          const incoming = data.message as Message;
          appendOrReplace(incoming);
          if (
            incoming.role === "assistant" &&
            incoming.botId &&
            incoming.conversationId !== currentConversation.current
          ) {
            setUnread((current) => ({
              ...current,
              [incoming.conversationId]: (current[incoming.conversationId] ?? 0) + 1
            }));
          }
          return;
        }
        case "message_updated":
          appendOrReplace(data.message as Message);
          return;
        case "chunk": {
          const messageId = data.messageId as string;
          const delta = data.delta as string;
          setMessagesByConversation((current) => {
            let touched = false;
            const next: Record<string, Message[]> = {};
            for (const [conversation, list] of Object.entries(current)) {
              const index = list.findIndex((message) => message.id === messageId);
              if (index < 0) {
                next[conversation] = list;
                continue;
              }
              const updated = list.slice();
              updated[index] = { ...updated[index], content: updated[index].content + delta };
              next[conversation] = updated;
              touched = true;
            }
            return touched ? next : current;
          });
          return;
        }
        case "typing": {
          const conversation = data.conversationId as string;
          const botId = data.botId as string;
          const active = Boolean(data.typing);
          setTyping((current) => {
            const list = current[conversation] ?? [];
            const nextList = active
              ? list.includes(botId)
                ? list
                : [...list, botId]
              : list.filter((id) => id !== botId);
            return { ...current, [conversation]: nextList };
          });
          return;
        }
        case "toast":
          toast(String(data.message ?? ""), (data.level as ToastItem["level"]) ?? "info");
          return;
        case "memory_updated":
          setMemoryEvent({
            botId: String(data.botId ?? ""),
            content: String(data.content ?? ""),
            path: String(data.path ?? ""),
            at: Date.now()
          });
          return;
        case "room_notes_updated":
          setRoomNotesEvent({
            roomId: String(data.roomId ?? ""),
            content: String(data.content ?? ""),
            path: String(data.path ?? ""),
            at: Date.now()
          });
          return;
        case "conversation_reset": {
          const conversation = String(data.conversationId ?? "");
          void api
            .messages(conversation)
            .then(({ messages }) => {
              setMessagesByConversation((current) => ({ ...current, [conversation]: messages }));
            })
            .catch(() => undefined);
          return;
        }
        case "workspace_restored":
          toast("Workspace restored from backup.", "success");
          return;
        case "bot_created":
          setBoot((current) =>
            current ? { ...current, bots: upsertById(current.bots, data.bot as Bot) } : current
          );
          return;
        case "bot_updated":
          setBoot((current) =>
            current ? { ...current, bots: upsertById(current.bots, data.bot as Bot) } : current
          );
          return;
        case "bot_deleted": {
          const botId = String(data.botId ?? "");
          setBoot((current) =>
            current
              ? {
                  ...current,
                  bots: current.bots.filter((bot) => bot.id !== botId),
                  rooms: current.rooms.map((room) => ({
                    ...room,
                    memberIds: room.memberIds.filter((id) => id !== botId)
                  }))
                }
              : current
          );
          setMessagesByConversation((current) => {
            if (!current[`dm:${botId}`]) return current;
            const next = { ...current };
            delete next[`dm:${botId}`];
            return next;
          });
          return;
        }
        case "room_created":
          setBoot((current) =>
            current ? { ...current, rooms: upsertById(current.rooms, data.room as Room) } : current
          );
          return;
        case "room_updated":
          setBoot((current) =>
            current ? { ...current, rooms: upsertById(current.rooms, data.room as Room) } : current
          );
          return;
        case "room_deleted": {
          const roomId = String(data.roomId ?? "");
          setBoot((current) =>
            current ? { ...current, rooms: current.rooms.filter((room) => room.id !== roomId) } : current
          );
          return;
        }
        case "provider_created":
        case "provider_updated":
          setBoot((current) =>
            current ? { ...current, providers: upsertById(current.providers, data.provider as Provider) } : current
          );
          return;
        case "provider_deleted": {
          const providerId = String(data.providerId ?? "");
          setBoot((current) =>
            current
              ? { ...current, providers: current.providers.filter((provider) => provider.id !== providerId) }
              : current
          );
          return;
        }
        case "mcp_created":
        case "mcp_updated":
          setBoot((current) =>
            current ? { ...current, mcpServers: upsertById(current.mcpServers, data.server as McpServer) } : current
          );
          return;
        case "mcp_deleted": {
          const serverId = String(data.serverId ?? "");
          setBoot((current) =>
            current
              ? { ...current, mcpServers: current.mcpServers.filter((server) => server.id !== serverId) }
              : current
          );
          return;
        }
        case "connector_created":
        case "connector_updated":
          setBoot((current) =>
            current
              ? { ...current, connectors: upsertById(current.connectors, data.connector as Connector) }
              : current
          );
          return;
        case "connector_deleted": {
          const connectorId = String(data.connectorId ?? "");
          setBoot((current) =>
            current
              ? { ...current, connectors: current.connectors.filter((connector) => connector.id !== connectorId) }
              : current
          );
          return;
        }
        default:
          return;
      }
    };

    return () => source.close();
  }, [toast]);

  /* ---------------------------------------------------------------- */
  /* Selection & message loading                                       */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    if (!boot) return;
    if (selection && isSelectionValid(selection, boot)) return;
    const stored = selection ? null : readStoredSelection();
    const candidate = stored && isSelectionValid(stored, boot) ? stored : defaultSelection(boot);
    setSelection(candidate);
  }, [boot, selection]);

  useEffect(() => {
    if (selection && boot && isSelectionValid(selection, boot)) {
      try {
        localStorage.setItem(SELECTION_KEY, JSON.stringify(selection));
      } catch {
        // Ignore storage failures (private mode).
      }
    }
  }, [selection, boot]);

  useEffect(() => {
    if (!boot) return;
    if (!selection || selection.kind !== "room") {
      if (selection?.kind === "dm") setInspectBotId(selection.botId);
      return;
    }
    const room = boot.rooms.find((item) => item.id === selection.roomId);
    if (!room) return;
    if (!inspectBotId || !room.memberIds.includes(inspectBotId)) {
      setInspectBotId(room.memberIds[0] ?? null);
    }
  }, [boot, selection, inspectBotId]);

  useEffect(() => {
    currentConversation.current = selection ? conversationIdOf(selection) : null;
    setEditingMessageId(null);
    setDraft(null);
    if (!selection) return;
    const id = conversationIdOf(selection);
    setUnread((current) => {
      if (!current[id]) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  }, [selection]);

  useEffect(() => {
    if (!selection) return;
    const conversationId = conversationIdOf(selection);
    let cancelled = false;
    api
      .messages(conversationId)
      .then(({ messages }) => {
        if (cancelled) return;
        setMessagesByConversation((current) => ({
          ...current,
          [conversationId]: mergeMessages(messages, current[conversationId] ?? [])
        }));
      })
      .catch((error) => {
        if (!cancelled) toast(error instanceof Error ? error.message : "Could not load messages", "error");
      });
    return () => {
      cancelled = true;
    };
  }, [selection, toast]);

  /* ---------------------------------------------------------------- */
  /* Actions                                                           */
  /* ---------------------------------------------------------------- */

  async function sendMessage(text: string) {
    if (!selection) return;
    const conversationId = conversationIdOf(selection);
    setSending(true);
    try {
      if (editingMessageId) {
        await api.editMessage(editingMessageId, text);
        setEditingMessageId(null);
        return;
      }
      const { message } = await api.sendMessage(conversationId, text);
      setMessagesByConversation((current) => {
        const list = current[conversationId] ?? [];
        if (list.some((item) => item.id === message.id)) return current;
        return { ...current, [conversationId]: [...list, message] };
      });
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not send the message", "error");
      throw error;
    } finally {
      setSending(false);
    }
  }

  async function stopGeneration() {
    if (!selection) return;
    try {
      await api.stopGeneration(conversationIdOf(selection));
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not stop the reply", "error");
    }
  }

  async function regenerate(messageId: string) {
    try {
      await api.regenerate(messageId);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not regenerate the reply", "error");
    }
  }

  function startEditing(message: Message) {
    setEditingMessageId(message.id);
    setDraft({ text: message.content, nonce: Date.now() });
  }

  function cancelEditing() {
    setEditingMessageId(null);
    setDraft({ text: "", nonce: Date.now() });
  }

  function handoff(name: string) {
    setDraft({ text: `@${name} `, nonce: Date.now() });
  }

  function allowTool(name: string) {
    setSessionAllowed((current) => (current.includes(name) ? current : [...current, name]));
  }

  function revokeTool(name: string) {
    setSessionAllowed((current) => current.filter((item) => item !== name));
  }

  function exportConversation(format: "md" | "json") {
    if (!selection) return;
    const link = document.createElement("a");
    link.href = api.exportUrl(conversationIdOf(selection), format);
    link.download = "";
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  async function summarizeThread() {
    if (!selection || !boot) return;
    try {
      const result = await api.summarize(conversationIdOf(selection));
      toast(
        `Thread summarized → ${result.bot.name}'s MEMORY.md${result.method === "local" ? " (local fallback)" : ""}`,
        "success"
      );
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not summarize the thread", "error");
    }
  }

  async function togglePin(target: Selection) {
    if (!boot) return;
    try {
      if (target.kind === "dm") {
        const current = boot.bots.find((bot) => bot.id === target.botId);
        const { bot } = await api.updateBot(target.botId, { pinned: !current?.pinned });
        setBoot((state) => (state ? { ...state, bots: upsertById(state.bots, bot) } : state));
      } else {
        const current = boot.rooms.find((room) => room.id === target.roomId);
        const { room } = await api.updateRoom(target.roomId, { pinned: !current?.pinned });
        setBoot((state) => (state ? { ...state, rooms: upsertById(state.rooms, room) } : state));
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not update the pin", "error");
    }
  }

  async function reorder(kind: "dm" | "room", draggedId: string, targetId: string) {
    if (!boot) return;
    const items = kind === "dm" ? displayOrder(boot.bots) : displayOrder(boot.rooms);
    const ids = items.map((item) => item.id);
    const from = ids.indexOf(draggedId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0 || from === to) return;
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    if (kind === "dm") {
      setBoot((state) => (state ? { ...state, bots: state.bots.map((bot) => ({ ...bot, order: ids.indexOf(bot.id) })) } : state));
      await api.reorder({ bots: ids }).catch(() => toast("Could not save the new order", "error"));
    } else {
      setBoot((state) => (state ? { ...state, rooms: state.rooms.map((room) => ({ ...room, order: ids.indexOf(room.id) })) } : state));
      await api.reorder({ rooms: ids }).catch(() => toast("Could not save the new order", "error"));
    }
  }

  function handleRestored() {
    setMessagesByConversation({});
    setSelection(null);
    setInspectBotId(null);
    setDraft(null);
    setEditingMessageId(null);
    setBoot(null);
    void loadBoot();
  }

  async function decideTool(messageId: string, toolCallId: string, approved: boolean) {
    try {
      await api.decideTool(messageId, toolCallId, approved);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not record that decision", "error");
      throw error;
    }
  }

  async function updateBot(patch: Partial<Bot>): Promise<Bot> {
    if (!inspectedBot) throw new Error("No bot selected");
    const { bot } = await api.updateBot(inspectedBot.id, patch);
    setBoot((current) => (current ? { ...current, bots: upsertById(current.bots, bot) } : current));
    return bot;
  }

  async function deleteBot(botId: string) {
    await api.deleteBot(botId);
    setBoot((current) =>
      current
        ? {
            ...current,
            bots: current.bots.filter((bot) => bot.id !== botId),
            rooms: current.rooms.map((room) => ({
              ...room,
              memberIds: room.memberIds.filter((id) => id !== botId)
            }))
          }
        : current
    );
    setMessagesByConversation((current) => {
      if (!current[`dm:${botId}`]) return current;
      const next = { ...current };
      delete next[`dm:${botId}`];
      return next;
    });
    toast("Bot deleted. Its memory folder was moved to data/bots/_trash.", "success");
  }

  const conversationId = selection ? conversationIdOf(selection) : null;
  const messages = conversationId ? messagesByConversation[conversationId] ?? [] : [];

  const room =
    selection?.kind === "room" ? boot?.rooms.find((item) => item.id === selection.roomId) : undefined;
  const roomMembers =
    room && boot
      ? room.memberIds
          .map((id) => boot.bots.find((bot) => bot.id === id))
          .filter((bot): bot is Bot => Boolean(bot))
      : [];

  const inspectedBot: Bot | null = (() => {
    if (!boot || !selection) return null;
    if (selection.kind === "dm") return boot.bots.find((bot) => bot.id === selection.botId) ?? null;
    return (
      boot.bots.find((bot) => bot.id === inspectBotId) ??
      roomMembers[0] ??
      null
    );
  })();

  if (!boot) {
    return (
      <div className="boot-screen">
        <div className="boot-mark">
          <Sparkles size={22} />
        </div>
        {loadError ? (
          <>
            <h1>KRL BOTS could not start</h1>
            <p className="boot-error">{loadError}</p>
            <button type="button" className="btn btn-primary" onClick={() => void loadBoot()}>
              <RefreshCw size={15} /> Retry
            </button>
            <p className="boot-hint">
              Run <code>npm run dev</code> in the app folder, then retry.
            </p>
          </>
        ) : (
          <>
            <h1>KRL BOTS</h1>
            <p className="boot-hint">
              <Loader2 size={14} className="spin" /> Waking the workspace…
            </p>
          </>
        )}
      </div>
    );
  }

  return (
    <div
      className={`app-shell ${sidebarOpen ? "sidebar-open" : ""} ${inspectorOpen ? "inspector-open" : ""}`}
    >
      <Sidebar
        boot={boot}
        selection={selection}
        onSelect={(next) => {
          setSelection(next);
          setSidebarOpen(false);
        }}
        onNewBot={() => setModal("bot")}
        onNewRoom={() => setModal("room")}
        onOpenProviders={() => setModal("providers")}
        onOpenMcp={() => setModal("mcp")}
        onOpenConnectors={() => setModal("connectors")}
        onOpenTools={() => setModal("tools")}
        onOpenObservability={() => setModal("observability")}
        onOpenMarketplace={() => setModal("marketplace")}
        connected={connected}
        typing={typing}
        unread={unread}
        workspace={workspace}
        onWorkspaceChange={(slug) => {
          const ws = boot.workspaces?.find((w) => w.slug === slug);
          if (!ws || ws.slug === workspace?.slug) return;
          if (window.krlBots?.switchWorkspace) {
            window.krlBots.switchWorkspace(slug);
            return;
          }
          toast("Use the KRL BOTS desktop menu (Workspace) to switch workspaces.", "info");
        }}
        onTogglePin={(target) => void togglePin(target)}
        onReorder={(kind, draggedId, targetId) => void reorder(kind, draggedId, targetId)}
        onClose={() => setSidebarOpen(false)}
      />

      {selection ? (
        <ChatPane
          boot={boot}
          selection={selection}
          messages={messages}
          typing={typing}
          sending={sending}
          draft={draft}
          editing={Boolean(editingMessageId)}
          sessionAllowed={sessionAllowed}
          onSend={sendMessage}
          onStop={stopGeneration}
          onDecide={decideTool}
          onRegenerate={regenerate}
          onEdit={startEditing}
          onCancelEdit={cancelEditing}
          onAllowTool={allowTool}
          onHandoff={handoff}
          onOpenInspector={() => setInspectorOpen((value) => !value)}
          onOpenSidebar={() => setSidebarOpen(true)}
          onExport={exportConversation}
          onSummarize={summarizeThread}
        />
      ) : (
        <main className="chat-pane">
          <div className="empty-state standalone">
            <div className="empty-glyph">
              <span>✨</span>
              <span className="orbit orbit-a" />
              <span className="orbit orbit-b" />
            </div>
            <h2>Nothing selected</h2>
            <p>Create a bot or a room to begin. Everything stays on this computer.</p>
          </div>
        </main>
      )}

      {inspectorOpen && (
        <Inspector
          boot={boot}
          bot={inspectedBot}
          room={room}
          members={roomMembers}
          memoryEvent={memoryEvent}
          roomNotesEvent={roomNotesEvent}
          sessionAllowed={sessionAllowed}
          onUpdateBot={updateBot}
          onDeleteBot={deleteBot}
          onSelectBot={(botId) => setInspectBotId(botId)}
          onOpenProviders={() => setModal("providers")}
          onOpenMcp={() => setModal("mcp")}
          onOpenConnectors={() => setModal("connectors")}
          onRevokeTool={revokeTool}
          onToast={toast}
          onClose={() => setInspectorOpen(false)}
        />
      )}

      {sidebarOpen && <div className="scrim scrim-sidebar" onClick={() => setSidebarOpen(false)} />}
      {inspectorOpen && <div className="scrim scrim-inspector" onClick={() => setInspectorOpen(false)} />}

      {modal === "bot" && (
        <CreateBotModal
          boot={boot}
          onClose={() => setModal(null)}
          onCreated={(bot) => {
            setBoot((current) =>
              current ? { ...current, bots: upsertById(current.bots, bot) } : current
            );
            setSelection({ kind: "dm", botId: bot.id });
            setInspectorOpen(true);
            toast(`${bot.name} joined the workspace.`, "success");
          }}
        />
      )}

      {modal === "tools" && (
        <ToolsModal
          tools={boot.tools ?? []}
          onClose={() => setModal(null)}
          onSaved={(tool) => setBoot((current) =>
            current ? { ...current, tools: upsertById(current.tools ?? [], tool) } : current
          )}
          onDeleted={(toolId) => setBoot((current) =>
            current ? { ...current, tools: current.tools?.filter((t) => t.id !== toolId) ?? [] } : current
          )}
        />
      )}

      {modal === "observability" && (
        <ObservabilityModal
          boot={boot}
          onClose={() => setModal(null)}
        />
      )}

      {modal === "room" && (
        <CreateRoomModal
          boot={boot}
          onClose={() => setModal(null)}
          onCreated={(created) => {
            setBoot((current) =>
              current ? { ...current, rooms: upsertById(current.rooms, created) } : current
            );
            setSelection({ kind: "room", roomId: created.id });
            setInspectBotId(created.memberIds[0] ?? null);
            toast(`Room "${created.name}" created.`, "success");
          }}
        />
      )}

      {modal === "providers" && (
        <ProvidersModal
          providers={boot.providers}
          onClose={() => setModal(null)}
          onSaved={(provider) =>
            setBoot((current) =>
              current ? { ...current, providers: upsertById(current.providers, provider) } : current
            )
          }
          onDeleted={(providerId) =>
            setBoot((current) =>
              current
                ? {
                    ...current,
                    providers: current.providers.filter((provider) => provider.id !== providerId)
                  }
                : current
            )
          }
        />
      )}

      {modal === "mcp" && (
        <McpModal
          servers={boot.mcpServers}
          onClose={() => setModal(null)}
          onSaved={(server) =>
            setBoot((current) =>
              current ? { ...current, mcpServers: upsertById(current.mcpServers, server) } : current
            )
          }
          onDeleted={(serverId) =>
            setBoot((current) =>
              current
                ? {
                    ...current,
                    mcpServers: current.mcpServers.filter((server) => server.id !== serverId)
                  }
                : current
            )
          }
        />
      )}

      {modal === "connectors" && (
        <ConnectorsModal
          connectors={boot.connectors}
          onClose={() => setModal(null)}
          onSaved={(connector) =>
            setBoot((current) =>
              current ? { ...current, connectors: upsertById(current.connectors, connector) } : current
            )
          }
          onDeleted={(connectorId) =>
            setBoot((current) =>
              current
                ? { ...current, connectors: current.connectors.filter((connector) => connector.id !== connectorId) }
                : current
            )
          }
        />
      )}

      {modal === "marketplace" && (
        <MarketplaceModal boot={boot} onClose={() => setModal(null)} />
      )}

      {modal === "data" && (
        <DataModal
          onClose={() => setModal(null)}
          onRestored={handleRestored}
          onToast={toast}
        />
      )}

      {paletteOpen && (
        <CommandPalette
          boot={boot}
          onClose={() => setPaletteOpen(false)}
          onSelect={(next) => {
            setSelection(next);
            setPaletteOpen(false);
          }}
          onNewBot={() => setModal("bot")}
          onNewRoom={() => setModal("room")}
          onOpenProviders={() => setModal("providers")}
          onOpenMcp={() => setModal("mcp")}
          onOpenConnectors={() => setModal("connectors")}
          onOpenData={() => setModal("data")}
        />
      )}

      <div className="toast-stack" aria-live="polite">
        {toasts.map((item) => (
          <div key={item.id} className={`toast toast-${item.level}`}>
            <span className="toast-icon">{toastIcons[item.level]}</span>
            <span>{item.message}</span>
            <button
              type="button"
              className="toast-close"
              onClick={() => setToasts((current) => current.filter((entry) => entry.id !== item.id))}
              aria-label="Dismiss"
            >
              <X size={13} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
