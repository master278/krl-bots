import { ArrowRight, Cable, Database, MessagesSquare, Plug, Plus, Search, Server } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Bootstrap, Selection } from "../lib/types";

interface CommandItem {
  id: string;
  label: string;
  hint?: string;
  icon: ReactNode;
  run: () => void;
}

export function CommandPalette({
  boot,
  onClose,
  onSelect,
  onNewBot,
  onNewRoom,
  onOpenProviders,
  onOpenMcp,
  onOpenConnectors,
  onOpenData
}: {
  boot: Bootstrap;
  onClose: () => void;
  onSelect: (selection: Selection) => void;
  onNewBot: () => void;
  onNewRoom: () => void;
  onOpenProviders: () => void;
  onOpenMcp: () => void;
  onOpenConnectors: () => void;
  onOpenData: () => void;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    setIndex(0);
  }, [query]);

  const items = useMemo(() => {
    const list: CommandItem[] = [
      { id: "new-bot", label: "New bot", icon: <Plus size={14} />, run: onNewBot },
      { id: "new-room", label: "New room", icon: <MessagesSquare size={14} />, run: onNewRoom },
      { id: "providers", label: "Providers & routing", icon: <Server size={14} />, run: onOpenProviders },
      { id: "mcp", label: "MCP servers", icon: <Plug size={14} />, run: onOpenMcp },
      { id: "connectors", label: "Connectors · Shopify, GitHub, Slack…", icon: <Cable size={14} />, run: onOpenConnectors },
      { id: "data", label: "Workspace data · backup / restore", icon: <Database size={14} />, run: onOpenData },
      ...boot.bots.map((bot) => ({
        id: `bot-${bot.id}`,
        label: bot.name,
        hint: bot.role,
        icon: <span className="command-emoji">{bot.emoji}</span>,
        run: () => onSelect({ kind: "dm", botId: bot.id })
      })),
      ...boot.rooms.map((room) => ({
        id: `room-${room.id}`,
        label: room.name,
        hint: `${room.memberIds.length} agents`,
        icon: <span className="command-emoji">{room.emoji}</span>,
        run: () => onSelect({ kind: "room", roomId: room.id })
      }))
    ];
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (item) => item.label.toLowerCase().includes(q) || (item.hint ?? "").toLowerCase().includes(q)
    );
  }, [boot, query, onSelect, onNewBot, onNewRoom, onOpenProviders, onOpenMcp, onOpenConnectors, onOpenData]);

  function choose(item: CommandItem | undefined) {
    if (!item) return;
    item.run();
    onClose();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setIndex((current) => (current + 1) % Math.max(1, items.length));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setIndex((current) => (current - 1 + items.length) % Math.max(1, items.length));
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(items[index]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  }

  return (
    <div
      className="command-overlay"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="command-panel" role="dialog" aria-label="Command palette">
        <div className="command-input">
          <Search size={15} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Jump to a chat, or run an action…"
            aria-label="Command palette input"
          />
          <kbd>Esc</kbd>
        </div>
        <div className="command-list">
          {items.map((item, position) => (
            <button
              key={item.id}
              type="button"
              className={`command-item ${position === index ? "active" : ""}`}
              onMouseEnter={() => setIndex(position)}
              onClick={() => choose(item)}
            >
              <span className="command-icon">{item.icon}</span>
              <span className="command-label">{item.label}</span>
              {item.hint && <span className="command-hint">{item.hint}</span>}
              <ArrowRight size={12} className="command-arrow" />
            </button>
          ))}
          {items.length === 0 && <div className="command-empty">Nothing matches “{query}”.</div>}
        </div>
      </div>
    </div>
  );
}
