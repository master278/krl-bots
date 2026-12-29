import {
  Activity,
  BarChart3,
  Bot,
  Cable,
  Hash,
  MessagesSquare,
  Pin,
  Plug,
  Plus,
  Search,
  Server,
  Sparkles,
  Wifi,
  WifiOff,
  Wrench,
  X
} from "lucide-react";
import { Eye } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Bootstrap, SearchResult, Selection, Workspace } from "../lib/types";
import { api } from "../lib/api";
import { Avatar } from "./Avatar";

interface SidebarProps {
  boot: Bootstrap;
  selection: Selection | null;
  onSelect: (selection: Selection) => void;
  onNewBot: () => void;
  onNewRoom: () => void;
  onOpenProviders: () => void;
  onOpenMcp: () => void;
  onOpenConnectors: () => void;
  onOpenTools: () => void;
  onOpenObservability: () => void;
  onOpenMarketplace: () => void;
  connected: boolean;
  typing: Record<string, string[]>;
  unread: Record<string, number>;
  workspace?: Workspace;
  onWorkspaceChange?: (slug: string) => void;
  onTogglePin: (selection: Selection) => void;
  onReorder: (kind: "dm" | "room", draggedId: string, targetId: string) => void;
  onClose?: () => void;
}

function selectionFor(conversationId: string): Selection | null {
  const [kind, id] = conversationId.split(":");
  if (kind === "dm") return { kind: "dm", botId: id };
  if (kind === "room") return { kind: "room", roomId: id };
  return null;
}

function sortItems<T extends { pinned?: boolean; order?: number; createdAt: number }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    const orderA = a.order ?? Number.MAX_SAFE_INTEGER;
    const orderB = b.order ?? Number.MAX_SAFE_INTEGER;
    if (orderA !== orderB) return orderA - orderB;
    return a.createdAt - b.createdAt;
  });
}

function UnreadBadge({ count }: { count?: number }) {
  if (!count) return null;
  return <span className="unread-badge">{count > 9 ? "9+" : count}</span>;
}

export function Sidebar({
  boot,
  selection,
  onSelect,
  onNewBot,
  onNewRoom,
  onOpenProviders,
  onOpenMcp,
  onOpenConnectors,
  onOpenTools,
  onOpenObservability,
  onOpenMarketplace,
  connected,
  typing,
  unread,
  workspace,
  onWorkspaceChange,
  onTogglePin,
  onReorder,
  onClose
}: SidebarProps) {
  const providerCount = boot.providers.length;
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const dragRef = useRef<{ kind: "dm" | "room"; id: string } | null>(null);
  const searchTimer = useRef<number | null>(null);

  useEffect(() => {
    if (searchTimer.current) window.clearTimeout(searchTimer.current);
    const term = query.trim();
    if (term.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    searchTimer.current = window.setTimeout(() => {
      api
        .search(term)
        .then((data) => setResults(data.results))
        .catch(() => setResults([]))
        .finally(() => setSearching(false));
    }, 240);
    return () => {
      if (searchTimer.current) window.clearTimeout(searchTimer.current);
    };
  }, [query]);

  const lower = query.trim().toLowerCase();
  const bots = sortItems(
    boot.bots.filter(
      (bot) => !lower || bot.name.toLowerCase().includes(lower) || bot.role.toLowerCase().includes(lower)
    )
  );
  const rooms = sortItems(
    boot.rooms.filter(
      (room) => !lower || room.name.toLowerCase().includes(lower) || room.description.toLowerCase().includes(lower)
    )
  );

  function dragProps(kind: "dm" | "room", id: string) {
    return {
      draggable: true,
      onDragStart: (event: React.DragEvent) => {
        dragRef.current = { kind, id };
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", id);
      },
      onDragOver: (event: React.DragEvent) => {
        if (dragRef.current?.kind === kind && dragRef.current.id !== id) event.preventDefault();
      },
      onDrop: (event: React.DragEvent) => {
        event.preventDefault();
        const dragged = dragRef.current;
        dragRef.current = null;
        if (dragged && dragged.kind === kind && dragged.id !== id) onReorder(kind, dragged.id, id);
      },
      onDragEnd: () => {
        dragRef.current = null;
      }
    };
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-top">
        <div className="brand">
          <div className="brand-mark">
            <Sparkles size={18} />
          </div>
          <div className="brand-text">
            <h1>KRL BOTS</h1>
            <p>multi-agent workspace</p>
          </div>
          <div className="brand-workspace">
            {workspace?.name ? (
              <>
                <span className="workspace-current">
                  {workspace.name}
                </span>
                <svg className="workspace-arrow" viewBox="0 0 12 8" aria-hidden="true">
                  <path fill="currentColor" d="M1.5 1.5l4.5 4.5 4.5-4.5"/>
                </svg>
              </>
            ) : (
              <span className="workspace-current">default</span>
            )}
          </div>
          {onClose && (
            <button type="button" className="icon-btn sidebar-close" onClick={onClose} aria-label="Close sidebar">
              <X size={16} />
            </button>
          )}
        </div>

        <div className="brand-workspace-selector">
          <select
            value={workspace?.slug ?? "default"}
            onChange={(e) => onWorkspaceChange?.((e.target as HTMLSelectElement).value)}
            className="workspace-select"
            aria-label="Workspace"
          >
            {boot.workspaces?.map((ws) => (
              <option key={ws.slug} value={ws.slug}>
                {ws.name}
              </option>
            ))}
          </select>
        </div>

        <div className="new-actions">
          <button type="button" className="btn btn-primary" onClick={onNewBot}>
            <Plus size={15} /> New bot
          </button>
          <button type="button" className="btn btn-ghost" onClick={onNewRoom} title="New room">
            <MessagesSquare size={15} /> Room
          </button>
          <button type="button" className="btn btn-ghost" onClick={onOpenTools} title="Tools">
            <Wrench size={15} /> Tools
          </button>
          <button type="button" className="btn btn-ghost" onClick={onOpenObservability} title="Observability">
            <BarChart3 size={15} /> Observability
          </button>
        </div>

        <div className="side-search">
          <Search size={13} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search chats and messages…"
            aria-label="Search chats and messages"
          />
          {query && (
            <button type="button" className="icon-btn tiny" onClick={() => setQuery("")} aria-label="Clear search">
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      <div className="sidebar-scroll">
        <div className="side-section">
          <div className="side-label">
            <span>
              <Bot size={12} /> Direct messages
            </span>
            <span className="side-count">{boot.bots.length}</span>
          </div>
          <div className="side-list">
            {bots.map((bot) => {
              const active = selection?.kind === "dm" && selection.botId === bot.id;
              const busy = (typing[`dm:${bot.id}`] ?? []).length > 0;
              return (
                <div
                  key={bot.id}
                  className={`side-row ${active ? "active" : ""}`}
                  {...dragProps("dm", bot.id)}
                >
                  <button
                    type="button"
                    className={`side-item bot-item ${active ? "active" : ""}`}
                    onClick={() => onSelect({ kind: "dm", botId: bot.id })}
                    style={{ "--item-accent": bot.accent } as React.CSSProperties}
                  >
                    <Avatar emoji={bot.emoji} name={bot.name} accent={bot.accent} size="sm" />
                    <span className="side-item-body">
                      <span className="side-item-title">
                        {bot.name}
                        {busy && <span className="live-dot" title="Replying" />}
                        <UnreadBadge count={unread[`dm:${bot.id}`]} />
                      </span>
                      <span className="side-item-sub">{bot.role}</span>
                    </span>
                    <span className="side-item-glow" />
                  </button>
                  <button
                    type="button"
                    className={`pin-btn ${bot.pinned ? "pinned" : ""}`}
                    onClick={() => onTogglePin({ kind: "dm", botId: bot.id })}
                    aria-label={bot.pinned ? `Unpin ${bot.name}` : `Pin ${bot.name}`}
                    title={bot.pinned ? "Unpin" : "Pin to top"}
                  >
                    <Pin size={11} />
                  </button>
                </div>
              );
            })}
            {boot.bots.length === 0 && <p className="side-empty">No bots yet. Create your first teammate.</p>}
          </div>
        </div>

        <div className="side-section">
          <div className="side-label">
            <span>
              <Hash size={12} /> Rooms
            </span>
            <span className="side-count">{boot.rooms.length}</span>
          </div>
          <div className="side-list">
            {rooms.map((room) => {
              const active = selection?.kind === "room" && selection.roomId === room.id;
              const busy = (typing[`room:${room.id}`] ?? []).length > 0;
              const memberCount = room.memberIds.length;
              return (
                <div
                  key={room.id}
                  className={`side-row ${active ? "active" : ""}`}
                  {...dragProps("room", room.id)}
                >
                  <button
                    type="button"
                    className={`side-item room-item ${active ? "active" : ""}`}
                    onClick={() => onSelect({ kind: "room", roomId: room.id })}
                    style={{ "--item-accent": "#7c6cff" } as React.CSSProperties}
                  >
                    <span className="room-emoji" aria-hidden="true">
                      {room.emoji}
                    </span>
                    <span className="side-item-body">
                      <span className="side-item-title">
                        {room.name}
                        {busy && <span className="live-dot" title="Bot replying" />}
                        <UnreadBadge count={unread[`room:${room.id}`]} />
                      </span>
                      <span className="side-item-sub">
                        {memberCount} {memberCount === 1 ? "agent" : "agents"}
                        {room.autoRespond ? " · auto" : " · mention-only"}
                      </span>
                    </span>
                    <span className="side-item-glow" />
                  </button>
                  <button
                    type="button"
                    className={`pin-btn ${room.pinned ? "pinned" : ""}`}
                    onClick={() => onTogglePin({ kind: "room", roomId: room.id })}
                    aria-label={room.pinned ? `Unpin ${room.name}` : `Pin ${room.name}`}
                    title={room.pinned ? "Unpin" : "Pin to top"}
                  >
                    <Pin size={11} />
                  </button>
                </div>
              );
            })}
            {boot.rooms.length === 0 && <p className="side-empty">No rooms yet. Create one for a group thread.</p>}
          </div>
        </div>

        {lower.length >= 2 && (
          <div className="side-section search-results">
            <div className="side-label">
              <span>
                <Search size={12} /> Message matches
              </span>
              <span className="side-count">{searching ? "…" : results.length}</span>
            </div>
            <div className="search-list">
              {results.map((result) => (
                <button
                  key={result.messageId}
                  type="button"
                  className="search-hit"
                  onClick={() => {
                    const next = selectionFor(result.conversationId);
                    if (next) onSelect(next);
                    setQuery("");
                  }}
                >
                  <span className="search-hit-title">
                    {result.kind === "room" ? <Hash size={11} /> : <Bot size={11} />}
                    {result.title}
                    <time>{new Date(result.createdAt).toLocaleDateString()}</time>
                  </span>
                  <span className="search-hit-snippet">{result.snippet}</span>
                </button>
              ))}
              {!searching && results.length === 0 && <p className="side-empty">No matching messages.</p>}
            </div>
          </div>
        )}

        <div className="side-note">
          <Activity size={13} />
          <span>
            Agents keep <code>AGENTS.md</code> and <code>MEMORY.md</code> on disk. Memory updates after every reply.
          </span>
        </div>
      </div>

      <div className="sidebar-footer">
        <div className="connection">
          <span className={`connection-dot ${connected ? "on" : "off"}`}>
            {connected ? <Wifi size={12} /> : <WifiOff size={12} />}
          </span>
          <span>{connected ? "Live · local server" : "Reconnecting…"}</span>
        </div>
        <div className="footer-actions">
          <button type="button" className="footer-btn" onClick={onOpenProviders}>
            <Server size={14} />
            <span>Providers</span>
            <span className="footer-badge">{providerCount}</span>
          </button>
          <button type="button" className="footer-btn" onClick={onOpenMcp} title="MCP servers">
            <Plug size={14} />
            <span>MCP</span>
            <span className="footer-badge">{boot.mcpServers.length}</span>
          </button>
          <button type="button" className="footer-btn" onClick={onOpenConnectors} title="Connectors">
            <Cable size={14} />
            <span>Connectors</span>
            <span className="footer-badge">{boot.connectors.length}</span>
          </button>
          <button type="button" className="footer-btn" onClick={onOpenMarketplace} title="Marketplace">
            <Eye size={14} />
            <span>Marketplace</span>
            <span className="footer-badge">{boot.marketplaceProducts?.length || 0}</span>
          </button>
        </div>
        <div className="version-line">
          <span>v{boot.app.version}</span>
          <span>local-only · port 3000</span>
        </div>
      </div>
    </aside>
  );
}
