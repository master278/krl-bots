import {
  ArrowUp,
  Brain,
  ChevronRight,
  Download,
  FileJson,
  Hash,
  Loader2,
  Mic,
  MicOff,
  PanelRight,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Terminal,
  Users,
  Volume2,
  VolumeX,
  Wrench
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent
} from "react";
import type { Bot, Bootstrap, ComposerDraft, Message, Provider, Selection } from "../lib/types";
import { Avatar, UserAvatar } from "./Avatar";
import { Markdown } from "./Markdown";
import { ApprovalCard } from "./ApprovalCard";

/* ------------------------------------------------------------------ */
/* Web Speech API recognition types (vendor-prefixed, not in DOM lib) */
/* ------------------------------------------------------------------ */

declare global {
  interface SpeechRecognitionEvent extends Event {
    results: SpeechRecognitionResultList;
  }
  interface SpeechRecognitionResultList {
    item(index: number): SpeechRecognitionResult;
    [index: number]: SpeechRecognitionResult;
  }
  interface SpeechRecognitionResult {
    readonly isFinal: boolean;
    readonly length: number;
    item(index: number): SpeechRecognitionAlternative;
    [index: number]: SpeechRecognitionAlternative;
  }
  interface SpeechRecognitionAlternative {
    readonly transcript: string;
    readonly confidence: number;
  }
  interface SpeechRecognitionErrorEvent extends Event {
    error: string;
    message?: string;
  }
  interface SpeechRecognition {
    continuous: boolean;
    interimResults: boolean;
    lang: string;
    onresult: ((event: SpeechRecognitionEvent) => void) | null;
    onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
    onend: ((event: Event) => void) | null;
    start(): void;
    stop(): void;
    abort(): void;
  }
  interface Window {
    SpeechRecognition?: new () => SpeechRecognition;
    webkitSpeechRecognition?: new () => SpeechRecognition;
  }
}

interface ChatPaneProps {
  boot: Bootstrap;
  selection: Selection;
  messages: Message[];
  typing: Record<string, string[]>;
  sending: boolean;
  draft: ComposerDraft | null;
  editing: boolean;
  sessionAllowed: string[];
  onSend: (text: string) => Promise<void>;
  onStop: () => Promise<void>;
  onDecide: (messageId: string, toolCallId: string, approved: boolean) => Promise<void>;
  onRegenerate: (messageId: string) => Promise<void>;
  onEdit: (message: Message) => void;
  onCancelEdit: () => void;
  onAllowTool: (name: string) => void;
  onHandoff: (name: string) => void;
  onOpenInspector: () => void;
  onOpenSidebar?: () => void;
  onExport: (format: "md" | "json") => void;
  onSummarize: () => Promise<void>;
}

function conversationId(selection: Selection): string {
  return selection.kind === "dm" ? `dm:${selection.botId}` : `room:${selection.roomId}`;
}

function timeOf(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function dayOf(timestamp: number): string {
  const date = new Date(timestamp);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/* ------------------------------------------------------------------ */
/* Voice input (Web Speech API)                                       */
/* ------------------------------------------------------------------ */

interface VoiceInput {
  supported: boolean;
  listening: boolean;
  error: string | null;
  startVoice: (onResult: (text: string) => void) => void;
  stopVoice: () => void;
}

function useVoiceInput(): VoiceInput {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognition | null>(null);

  useEffect(() => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognition;
      webkitSpeechRecognition?: new () => SpeechRecognition;
    };
    const SpeechRecognitionCtor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) return;
    setSupported(true);
    const recognition = new SpeechRecognitionCtor();
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang = "en-US";
    recognitionRef.current = recognition;
    return () => {
      recognition.abort();
      recognitionRef.current = null;
    };
  }, []);

  const startVoice = (onResult: (text: string) => void) => {
    if (!recognitionRef.current || listening) return;
    setError(null);
    setListening(true);
    recognitionRef.current.onresult = (event: SpeechRecognitionEvent) => {
      const results = event.results as unknown as SpeechRecognitionResult[];
      const text = results.map((result) => result[0].transcript).join("");
      onResult(text);
    };
    recognitionRef.current.onerror = (event: SpeechRecognitionErrorEvent) => {
      setError(event.error ?? "Voice input failed.");
      setListening(false);
    };
    recognitionRef.current.onend = () => {
      setListening(false);
    };
    try {
      recognitionRef.current.start();
    } catch {
      setListening(false);
      setError("Could not start voice input.");
    }
  };

  const stopVoice = () => {
    if (recognitionRef.current) {
      recognitionRef.current.abort();
    }
    setListening(false);
  };

  return { supported, listening, error, startVoice, stopVoice };
}

/* ------------------------------------------------------------------ */
/* Read-aloud (Web Speech API synthesis)                              */
/* ------------------------------------------------------------------ */

interface ReadAloud {
  supported: boolean;
  speaking: boolean;
  speak: (text: string) => void;
  cancel: () => void;
}

function useReadAloud(): ReadAloud {
  const [supported, setSupported] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  useEffect(() => {
    if (!window.speechSynthesis) return;
    setSupported(true);
    return () => {
      window.speechSynthesis.cancel();
    };
  }, []);

  const speak = (text: string) => {
    if (!window.speechSynthesis || speaking) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.onstart = () => setSpeaking(true);
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    utteranceRef.current = utterance;
    window.speechSynthesis.speak(utterance);
  };

  const cancel = () => {
    window.speechSynthesis?.cancel();
    setSpeaking(false);
    utteranceRef.current = null;
  };

  return { supported, speaking, speak, cancel };
}

function TypingDots() {
  return (
    <span className="typing-dots" aria-label="Replying">
      <span />
      <span />
      <span />
    </span>
  );
}

function costOf(usage: Message["usage"], provider?: Provider): number | undefined {
  if (!usage) return undefined;
  const priceIn = provider?.pricePerMTokIn ?? 0;
  const priceOut = provider?.pricePerMTokOut ?? 0;
  if (!priceIn && !priceOut) return undefined;
  return (usage.promptTokens / 1_000_000) * priceIn + (usage.completionTokens / 1_000_000) * priceOut;
}

function MessageItem({
  message,
  bot,
  provider,
  isLastAssistant,
  isLastUser,
  onDecide,
  onRegenerate,
  onEdit,
  sessionAllowed,
  onAllowTool
}: {
  message: Message;
  bot?: Bot;
  provider?: Provider;
  isLastAssistant: boolean;
  isLastUser: boolean;
  onDecide: (messageId: string, toolCallId: string, approved: boolean) => Promise<void>;
  onRegenerate: (messageId: string) => Promise<void>;
  onEdit: (message: Message) => void;
  sessionAllowed: string[];
  onAllowTool: (name: string) => void;
}) {
  const { supported: ttsSupported, speaking: ttsSpeaking, speak, cancel } = useReadAloud();

  if (message.role === "user") {
    return (
      <div className="message-row user-row">
        <div className="message-main user-main">
          <div className="message-meta user-meta">
            <span>You</span>
            <time>{timeOf(message.createdAt)}</time>
            {isLastUser && (
              <button type="button" className="msg-action" onClick={() => onEdit(message)} title="Edit and resend">
                <Pencil size={11} /> Edit
              </button>
            )}
          </div>
          <div className="user-bubble">
            <Markdown>{message.content}</Markdown>
          </div>
        </div>
        <UserAvatar size="sm" />
      </div>
    );
  }

  if (message.role !== "assistant") return null;

  const usage = message.usage;
  const cost = costOf(usage, provider);

  return (
    <div className="message-row assistant-row" style={{ "--accent": bot?.accent ?? "#c8f85a" } as CSSProperties}>
      <Avatar emoji={bot?.emoji ?? "🤖"} name={bot?.name ?? "Agent"} accent={bot?.accent} size="sm" />
      <div className="message-main">
        <div className="message-meta">
          <strong>{bot?.name ?? "Agent"}</strong>
          <span className="meta-role">{bot?.role}</span>
          <time>{timeOf(message.createdAt)}</time>
          {message.stopped && <span className="stopped-chip">stopped</span>}
          {ttsSupported && message.content && !message.pending && (
            <button
              type="button"
              className="msg-action"
              onClick={() => {
                if (ttsSpeaking) cancel();
                else speak(message.content);
              }}
              aria-label={ttsSpeaking ? "Stop reading aloud" : "Read aloud"}
              title={ttsSpeaking ? "Stop reading aloud" : "Read aloud"}
            >
              {ttsSpeaking ? <VolumeX size={12} /> : <Volume2 size={12} />}
            </button>
          )}
          {isLastAssistant && !message.pending && (
            <button
              type="button"
              className="msg-action"
              onClick={() => void onRegenerate(message.id)}
              title="Regenerate this reply"
            >
              <RotateCcw size={11} /> Regenerate
            </button>
          )}
        </div>

        {message.content ? (
          <div className={`assistant-bubble ${message.pending ? "streaming" : ""}`}>
            <Markdown>{message.content}</Markdown>
          </div>
        ) : message.pending ? (
          <div className="assistant-bubble bubble-pending">
            <TypingDots />
          </div>
        ) : message.stopped ? (
          <div className="assistant-bubble bubble-stopped">Stopped before any text was written.</div>
        ) : null}

        {usage && (usage.promptTokens > 0 || usage.completionTokens > 0) && (
          <div className="usage-line">
            {usage.promptTokens + usage.completionTokens} tok
            <span>·</span>
            {usage.promptTokens} in / {usage.completionTokens} out
            {cost !== undefined && (
              <>
                <span>·</span>${cost.toFixed(4)}
              </>
            )}
          </div>
        )}

        {message.error && (
          <div className="message-error">
            <strong>Could not complete the reply.</strong>
            <span>{message.error}</span>
            <span className="error-hint">Check the provider URL and key in Providers, or switch this bot to Demo.</span>
          </div>
        )}

        {message.toolCalls?.map((call) => (
          <ApprovalCard
            key={call.id}
            messageId={message.id}
            call={call}
            onDecide={onDecide}
            sessionAllowed={sessionAllowed}
            onAllowTool={onAllowTool}
          />
        ))}
      </div>
    </div>
  );
}

function EmptyState({
  isRoom,
  room,
  bot,
  members,
  prompts,
  onQuickPrompt
}: {
  isRoom: boolean;
  room?: { name: string; emoji: string; description: string };
  bot?: Bot;
  members: Bot[];
  prompts: { label: string; text: string; icon: React.ReactNode }[];
  onQuickPrompt: (text: string) => void;
}) {
  return (
    <div className="empty-state">
      <div className="empty-glyph">
        <span>{isRoom ? room?.emoji ?? "#" : bot?.emoji ?? "✨"}</span>
        <span className="orbit orbit-a" />
        <span className="orbit orbit-b" />
      </div>
      <h2>{isRoom ? `Start ${room?.name ?? "the room"}` : `Meet ${bot?.name ?? "your new teammate"}`}</h2>
      <p>
        {isRoom
          ? room?.description || "Mention a bot by name and the room comes alive. Everyone here can see the thread."
          : bot?.role
            ? `${bot.role}. Ask anything — the conversation is saved, and ${bot.name} remembers what matters.`
            : "Ask anything. Your teammate keeps notes between sessions."}
      </p>
      {isRoom && members.length > 0 && (
        <div className="empty-members">
          {members.map((member) => (
            <span key={member.id} className="member-pill">
              <Avatar emoji={member.emoji} name={member.name} accent={member.accent} size="xs" />
              @{member.name}
            </span>
          ))}
        </div>
      )}
      <div className="suggestion-grid">
        {prompts.map((prompt) => (
          <button key={prompt.label} type="button" className="suggestion-card" onClick={() => onQuickPrompt(prompt.text)}>
            <span className="suggestion-icon">{prompt.icon}</span>
            <span>
              <strong>{prompt.label}</strong>
              <small>{prompt.text}</small>
            </span>
            <ChevronRight size={14} />
          </button>
        ))}
      </div>
      <div className="empty-note">
        <Brain size={13} /> Memory updates automatically. Review it in the inspector.
      </div>
    </div>
  );
}

interface ComposerProps {
  isRoom: boolean;
  bot?: Bot;
  members: Bot[];
  onSend: (text: string) => Promise<void>;
  quickPrompts: { label: string; text: string; icon: React.ReactNode }[];
  showQuickPrompts: boolean;
  busy: boolean;
  onStop: () => Promise<void>;
  draft: ComposerDraft | null;
  editing: boolean;
  onCancelEdit: () => void;
}

function Composer({
  isRoom,
  bot,
  members,
  onSend,
  quickPrompts,
  showQuickPrompts,
  busy,
  onStop,
  draft,
  editing,
  onCancelEdit
}: ComposerProps) {
  const [text, setText] = useState("");
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [sending, setSending] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const key = isRoom ? "room" : bot?.id ?? "dm";
  const {
    supported: voiceSupported,
    listening: voiceListening,
    error: voiceError,
    startVoice: startVoiceInput,
    stopVoice: stopVoiceInput
  } = useVoiceInput();

  useEffect(() => {
    setText("");
    setMentionQuery(null);
  }, [key]);

  useEffect(() => {
    if (!draft) return;
    setText(draft.text);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(draft.text.length, draft.text.length);
      el.style.height = "0px";
      el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
    });
  }, [draft?.nonce]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [text]);

  const candidates = useMemo(() => {
    if (!isRoom || mentionQuery === null) return [];
    const query = mentionQuery.toLowerCase();
    return members
      .filter((member) => member.name.toLowerCase().startsWith(query) || member.slug.toLowerCase().startsWith(query))
      .slice(0, 8);
  }, [isRoom, members, mentionQuery]);

  useEffect(() => {
    setMentionIndex(0);
  }, [mentionQuery]);

  function detectMention(value: string, caret: number) {
    if (!isRoom) {
      setMentionQuery(null);
      return;
    }
    const before = value.slice(0, caret);
    const match = /(?:^|\s)@([\p{L}\p{N}_-]*)$/u.exec(before);
    setMentionQuery(match ? match[1] : null);
  }

  function insertMention(member: Bot) {
    const el = textareaRef.current;
    if (!el) return;
    const caret = el.selectionStart;
    const before = text.slice(0, caret);
    const at = before.lastIndexOf("@");
    if (at < 0) return;
    const after = text.slice(caret);
    const next = `${text.slice(0, at)}@${member.name} ${after}`;
    setText(next);
    setMentionQuery(null);
    requestAnimationFrame(() => {
      const position = at + member.name.length + 2;
      el.focus();
      el.setSelectionRange(position, position);
    });
  }

  async function submit() {
    const content = text.trim();
    if (!content || sending) return;
    setSending(true);
    try {
      await onSend(content);
      setText("");
      setMentionQuery(null);
    } finally {
      setSending(false);
      requestAnimationFrame(() => textareaRef.current?.focus());
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (candidates.length > 0) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setMentionIndex((index) => (index + 1) % candidates.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setMentionIndex((index) => (index - 1 + candidates.length) % candidates.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        insertMention(candidates[mentionIndex]);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setMentionQuery(null);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  }

  const tools = isRoom ? members.some((member) => member.toolsEnabled) : bot?.toolsEnabled;

  return (
    <div className="composer-wrap">
      {showQuickPrompts && (
        <div className="prompt-rail">
          <span className="rail-label">Try</span>
          {quickPrompts.map((prompt) => (
            <button key={prompt.label} type="button" className="rail-chip" onClick={() => void onSend(prompt.text)}>
              {prompt.icon}
              {prompt.label}
            </button>
          ))}
        </div>
      )}

      {editing && (
        <div className="editing-bar">
          <Pencil size={12} />
          <span>Editing your last message. Sending replaces it and continues from there.</span>
          <button type="button" className="link-btn" onClick={onCancelEdit}>
            Cancel
          </button>
        </div>
      )}

      <div className="composer">
        {candidates.length > 0 && (
          <div className="mention-pop">
            <div className="mention-head">Mention a bot</div>
            {candidates.map((member, index) => (
              <button
                key={member.id}
                type="button"
                className={`mention-item ${index === mentionIndex ? "active" : ""}`}
                onMouseDown={(event) => {
                  event.preventDefault();
                  insertMention(member);
                }}
              >
                <Avatar emoji={member.emoji} name={member.name} accent={member.accent} size="xs" />
                <span>
                  <strong>{member.name}</strong>
                  <small>{member.role}</small>
                </span>
                <span className="mention-enter">↵</span>
              </button>
            ))}
          </div>
        )}

        <textarea
          ref={textareaRef}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            detectMention(event.target.value, event.target.selectionStart);
          }}
          onKeyDown={handleKeyDown}
          onClick={(event) => detectMention(text, event.currentTarget.selectionStart)}
          placeholder={
            isRoom
              ? "Message the room — mention a bot with @…"
              : bot
                ? `Message ${bot.name}…`
                : "Write a message…"
          }
          rows={1}
          aria-label="Message"
        />

        <div className="composer-bar">
          <div className="composer-chips">
            <span className={`mini-chip ${tools ? "on" : ""}`}>
              <Wrench size={12} /> {tools ? "Tools on" : "Tools off"}
            </span>
            {isRoom ? (
              <span className="mini-chip">
                <Users size={12} /> {members.length} agents
              </span>
            ) : (
              bot && (
                <span className="mini-chip" style={{ "--chip": bot.accent } as CSSProperties}>
                  <span className="chip-dot" /> {bot.model}
                </span>
              )
            )}
          </div>
          <div className="composer-right">
            {voiceSupported && (
              <button
                type="button"
                className={`icon-btn voice-btn ${voiceListening ? "listening" : ""}`}
                onClick={() => {
                  if (voiceListening) {
                    stopVoiceInput();
                  } else {
                    startVoiceInput((transcript: string) => {
                      setText((current) => (current ? `${current} ${transcript}` : transcript));
                      textareaRef.current?.focus();
                    });
                  }
                }}
                aria-label={voiceListening ? "Stop voice input" : "Start voice input"}
                title={voiceListening ? "Stop voice input" : "Start voice input"}
              >
                {voiceListening ? <MicOff size={15} fill="currentColor" /> : <Mic size={15} fill="currentColor" />}
              </button>
            )}
            <span className="composer-hint">Enter to send · Shift+Enter for a new line</span>
            {busy ? (
              <button
                type="button"
                className="send-btn stop-btn"
                onClick={() => void onStop()}
                aria-label="Stop generating"
                title="Stop generating"
              >
                <Square size={13} fill="currentColor" />
              </button>
            ) : (
              <button
                type="button"
                className="send-btn"
                onClick={() => void submit()}
                disabled={!text.trim() || sending}
                aria-label="Send message"
              >
                {sending ? <Loader2 size={17} className="spin" /> : <ArrowUp size={17} />}
              </button>
            )}
            {voiceError && <span className="composer-error">{voiceError}</span>}
          </div>
        </div>
      </div>
      {isRoom && (
        <div className="composer-note">
          <Hash size={12} />
          {text.includes("@")
            ? "Mentioned bots will answer in turn."
            : "Mention @Nova, @Atlas, or @Sage to get a reply."}
        </div>
      )}
    </div>
  );
}

export function ChatPane({
  boot,
  selection,
  messages,
  typing,
  sending,
  draft,
  editing,
  sessionAllowed,
  onSend,
  onStop,
  onDecide,
  onRegenerate,
  onEdit,
  onCancelEdit,
  onAllowTool,
  onHandoff,
  onOpenInspector,
  onOpenSidebar,
  onExport,
  onSummarize
}: ChatPaneProps) {
  const convId = conversationId(selection);
  const room = selection.kind === "room" ? boot.rooms.find((item) => item.id === selection.roomId) : undefined;
  const dmBot = selection.kind === "dm" ? boot.bots.find((item) => item.id === selection.botId) : undefined;
  const botById = (id?: string) => boot.bots.find((bot) => bot.id === id);
  const members = room
    ? room.memberIds.map((id) => boot.bots.find((bot) => bot.id === id)).filter((bot): bot is Bot => Boolean(bot))
    : dmBot
      ? [dmBot]
      : [];
  const provider = boot.providers.find((item) => item.id === (dmBot?.providerId ?? members[0]?.providerId));
  const typingBotIds = typing[convId] ?? [];
  const typingBots = typingBotIds.map((id) => botById(id)).filter((bot): bot is Bot => Boolean(bot));
  const busy = typingBots.length > 0 || messages.some((message) => message.pending);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const [inspectorHint, setInspectorHint] = useState(false);

  useEffect(() => {
    stickToBottom.current = true;
    setInspectorHint(false);
  }, [convId]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages, typingBots.length]);

  const lastAssistantIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === "assistant") return i;
    }
    return -1;
  }, [messages]);

  const lastUserIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === "user") return i;
    }
    return -1;
  }, [messages]);

  const totals = useMemo(() => {
    let prompt = 0;
    let completion = 0;
    let cost = 0;
    let priced = false;
    for (const message of messages) {
      if (!message.usage) continue;
      prompt += message.usage.promptTokens;
      completion += message.usage.completionTokens;
      const messageBot = botById(message.botId);
      const messageProvider = boot.providers.find((item) => item.id === messageBot?.providerId);
      const messageCost = costOf(message.usage, messageProvider);
      if (messageCost !== undefined) {
        cost += messageCost;
        priced = true;
      }
    }
    return { prompt, completion, cost, priced };
  }, [messages, boot.providers]);

  const quickPrompts = useMemo(() => {
    if (room) {
      const first = members[0]?.name ?? "Atlas";
      const toolBot = members.find((member) => member.toolsEnabled)?.name ?? first;
      const writer = members.find((member) => member.slug === "sage")?.name ?? first;
      return [
        { label: "Plan", text: `@${first} give me a 3-step launch plan.`, icon: <Sparkles size={13} /> },
        { label: "Tool demo", text: `@${toolBot} run node --version so I can approve the tool card.`, icon: <Terminal size={13} /> },
        { label: "Critique", text: `@${writer} critique this: we need a clearer launch message.`, icon: <Brain size={13} /> }
      ];
    }
    const tools = dmBot?.toolsEnabled;
    return [
      { label: "Plan", text: "Give me a 3-step plan for today.", icon: <Sparkles size={13} /> },
      ...(tools
        ? [{ label: "Tool demo", text: "Run node --version so I can approve the tool card.", icon: <Terminal size={13} /> }]
        : []),
      { label: "Memory", text: "What do you remember about this workspace?", icon: <Brain size={13} /> }
    ];
  }, [dmBot?.name, dmBot?.toolsEnabled, members, room]);

  const providerLabel = provider ? provider.name : "No provider";
  const roomHint = room?.autoRespond ? "auto-reply" : "mention-only";
  const lastAssistant = lastAssistantIndex >= 0 ? messages[lastAssistantIndex] : undefined;
  const handoffMembers =
    room && lastAssistant && !lastAssistant.pending
      ? members.filter((member) => member.id !== lastAssistant.botId)
      : [];

  return (
    <main className="chat-pane">
      <header className="chat-header">
        <div className="chat-title">
          {onOpenSidebar && (
            <button type="button" className="icon-btn mobile-only" onClick={onOpenSidebar} aria-label="Open sidebar">
              <Plus size={17} />
            </button>
          )}
          {room ? (
            <span className="room-mark" aria-hidden="true">
              {room.emoji}
            </span>
          ) : (
            <Avatar emoji={dmBot?.emoji ?? "🤖"} name={dmBot?.name ?? "Bot"} accent={dmBot?.accent} size="md" />
          )}
          <div className="chat-title-text">
            <div className="title-line">
              <h2>{room ? room.name : dmBot?.name ?? "Conversation"}</h2>
              {room && <span className="policy-chip">{roomHint}</span>}
              {(totals.prompt > 0 || totals.completion > 0) && (
                <span className="usage-chip" title="Tokens used in this conversation">
                  {totals.prompt + totals.completion} tok
                  {totals.priced && <> · ${totals.cost.toFixed(4)}</>}
                </span>
              )}
            </div>
            <p>
              {room ? (
                <>
                  {room.description}
                  <span className="dot-sep">·</span>
                  {members.length} agents
                </>
              ) : (
                <>
                  {dmBot?.role ?? "Teammate"}
                  <span className="dot-sep">·</span>
                  <span className="provider-inline">{providerLabel}</span>
                  <span className="dot-sep">·</span>
                  <code>{dmBot?.model ?? "no model"}</code>
                </>
              )}
            </p>
          </div>
        </div>

        <div className="chat-header-right">
          {room && (
            <div className="member-stack" aria-label={`${members.length} members`}>
              {members.slice(0, 4).map((member) => (
                <Avatar key={member.id} emoji={member.emoji} name={member.name} accent={member.accent} size="xs" />
              ))}
              {members.length > 4 && <span className="stack-more">+{members.length - 4}</span>}
            </div>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={() => onExport("md")}
            aria-label="Export conversation as Markdown"
            title="Export as Markdown"
          >
            <Download size={16} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => onExport("json")}
            aria-label="Export conversation as JSON"
            title="Export as JSON"
          >
            <FileJson size={16} />
          </button>
          <button
            type="button"
            className={`icon-btn inspector-toggle ${inspectorHint ? "pulse" : ""}`}
            onClick={onOpenInspector}
            aria-label="Open inspector"
            title="Inspector"
          >
            <PanelRight size={17} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => void onSummarize()}
            aria-label="Summarize this thread into memory"
            title="Summarize thread → MEMORY.md"
            disabled={busy}
          >
            <Brain size={17} />
          </button>
        </div>
      </header>

      <div
        className="chat-scroll"
        ref={scrollRef}
        onScroll={(event) => {
          const el = event.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
        }}
      >
        <div className="chat-inner">
          {messages.length === 0 ? (
            <EmptyState
              isRoom={Boolean(room)}
              room={room}
              bot={dmBot}
              members={members}
              prompts={quickPrompts}
              onQuickPrompt={(text) => void onSend(text)}
            />
          ) : (
            messages.map((message, index) => {
              const previous = messages[index - 1];
              const day = dayOf(message.createdAt);
              const showDay = !previous || dayOf(previous.createdAt) !== day;
              const messageBot = botById(message.botId);
              const messageProvider = boot.providers.find((item) => item.id === messageBot?.providerId);
              return (
                <div key={message.id}>
                  {showDay && (
                    <div className="day-divider">
                      <span>{day}</span>
                    </div>
                  )}
                  <MessageItem
                    message={message}
                    bot={messageBot}
                    provider={messageProvider}
                    isLastAssistant={index === lastAssistantIndex}
                    isLastUser={index === lastUserIndex}
                    onDecide={onDecide}
                    onRegenerate={onRegenerate}
                    onEdit={onEdit}
                    sessionAllowed={sessionAllowed}
                    onAllowTool={onAllowTool}
                  />
                  {index === lastAssistantIndex && handoffMembers.length > 0 && (
                    <div className="handoff-row">
                      <span>Hand off to</span>
                      {handoffMembers.map((member) => (
                        <button
                          key={member.id}
                          type="button"
                          className="handoff-chip"
                          onClick={() => onHandoff(member.name)}
                        >
                          <Avatar emoji={member.emoji} name={member.name} accent={member.accent} size="xs" />@{member.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}

          {typingBots.length > 0 && (
            <div className="typing-row">
              <Avatar
                emoji={typingBots[0].emoji}
                name={typingBots[0].name}
                accent={typingBots[0].accent}
                size="sm"
              />
              <div className="typing-bubble">
                <TypingDots />
                <span>
                  {typingBots.map((bot) => bot.name).join(" & ")} {typingBots.length === 1 ? "is" : "are"} thinking…
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="composer-shell">
        <Composer
          isRoom={Boolean(room)}
          bot={dmBot}
          members={members}
          onSend={onSend}
          quickPrompts={quickPrompts}
          showQuickPrompts={messages.length < 8}
          busy={busy}
          onStop={onStop}
          draft={draft}
          editing={editing}
          onCancelEdit={onCancelEdit}
        />
        {sending && <div className="sending-line" />}
      </div>
    </main>
  );
}
