import { useEffect, useRef, useState } from "react";
import {
  Ban,
  Check,
  CheckCheck,
  ChevronDown,
  CircleAlert,
  Clock3,
  FilePenLine,
  FileSearch,
  FolderOpen,
  Loader2,
  Plug,
  ShieldCheck,
  Terminal,
  X
} from "lucide-react";
import type { ToolCall } from "../lib/types";

interface ApprovalCardProps {
  messageId: string;
  call: ToolCall;
  onDecide: (messageId: string, toolCallId: string, approved: boolean) => Promise<void>;
  sessionAllowed?: string[];
  onAllowTool?: (name: string) => void;
}

function ToolIcon({ call }: { call: ToolCall }) {
  if (call.serverId) return <Plug size={16} />;
  switch (call.name) {
    case "run_shell":
      return <Terminal size={16} />;
    case "write_file":
      return <FilePenLine size={16} />;
    case "read_file":
      return <FileSearch size={16} />;
    case "list_files":
      return <FolderOpen size={16} />;
    default:
      return <Terminal size={16} />;
  }
}

const statusMeta: Record<
  ToolCall["status"],
  { label: string; className: string; icon: React.ReactNode }
> = {
  pending: { label: "Waiting for approval", className: "pending", icon: <Clock3 size={12} /> },
  running: { label: "Running", className: "running", icon: <Loader2 size={12} className="spin" /> },
  done: { label: "Approved · completed", className: "done", icon: <CheckCheck size={12} /> },
  denied: { label: "Denied · not run", className: "denied", icon: <Ban size={12} /> },
  error: { label: "Ran with an error", className: "error", icon: <CircleAlert size={12} /> },
  cancelled: { label: "Cancelled · stopped", className: "cancelled", icon: <Ban size={12} /> }
};

function argPreview(call: ToolCall) {
  const args = call.args ?? {};
  if (call.name === "run_shell") {
    return (
      <div className="tool-command">
        <span className="prompt-char">$</span>
        <code>{String(args.command ?? "(no command)")}</code>
      </div>
    );
  }
  if (call.name === "write_file") {
    const content = String(args.content ?? "");
    return (
      <div className="tool-file">
        <div className="tool-file-path">{String(args.path ?? "(no path)")}</div>
        {content && (
          <details className="tool-details">
            <summary>
              Preview content <ChevronDown size={12} />
            </summary>
            <pre>{content.slice(0, 3000)}</pre>
          </details>
        )}
      </div>
    );
  }
  if (call.name === "read_file" || call.name === "list_files") {
    return <div className="tool-file-path">{String(args.path ?? ".")}</div>;
  }
  if (call.name === "connector_request") {
    const body = typeof args.body === "string" ? args.body : args.body ? JSON.stringify(args.body, null, 2) : "";
    return (
      <div className="tool-file">
        <div className="tool-command">
          <span className="prompt-char">{String(args.method ?? "GET")}</span>
          <code>{String(args.path ?? "/")}</code>
        </div>
        <div className="tool-file-path">Connector: {String(args.connector ?? "(none)")}</div>
        {body && (
          <details className="tool-details">
            <summary>
              Preview body <ChevronDown size={12} />
            </summary>
            <pre>{body.slice(0, 3000)}</pre>
          </details>
        )}
      </div>
    );
  }
  return <pre className="tool-json">{JSON.stringify(args, null, 2)}</pre>;
}

export function ApprovalCard({ messageId, call, onDecide, sessionAllowed, onAllowTool }: ApprovalCardProps) {
  const [decision, setDecision] = useState<"approve" | "deny" | null>(null);
  const [showOutput, setShowOutput] = useState(true);
  const autoApproved = useRef(false);
  const meta = statusMeta[call.status];
  const result = call.result;
  const output = result?.output ?? "";
  const longOutput = output.length > 1400;
  const allowedThisSession = sessionAllowed?.includes(call.name) ?? false;

  useEffect(() => {
    if (call.status !== "running") setDecision(null);
  }, [call.status]);

  useEffect(() => {
    if (call.status === "pending" && allowedThisSession && !autoApproved.current) {
      autoApproved.current = true;
      void decide(true);
    }
  }, [call.status, allowedThisSession]);

  async function decide(approved: boolean) {
    setDecision(approved ? "approve" : "deny");
    try {
      await onDecide(messageId, call.id, approved);
    } catch {
      setDecision(null);
      autoApproved.current = false;
    }
  }

  return (
    <div className={`approval-card status-${meta.className}`}>
      <div className="approval-head">
        <div className="approval-title">
          <span className="approval-icon">
            <ToolIcon call={call} />
          </span>
          <div>
            <strong>{call.label}</strong>
            <span className="approval-sub">
              {call.serverName ? `MCP · ${call.serverName}` : "Local tool"} · {call.name}
            </span>
          </div>
        </div>
        <span className={`status-chip ${meta.className}`}>
          {meta.icon}
          {meta.label}
        </span>
      </div>

      <div className="approval-body">
        {argPreview(call)}
        <div className="approval-risk">
          <ShieldCheck size={13} />
          <span>{call.risk}</span>
        </div>

        {call.status === "pending" && (
          <div className="approval-actions">
            <span className="approval-hint">
              {allowedThisSession ? "Allowed for this session · running…" : "Nothing runs before you approve."}
            </span>
            <div className="approval-buttons">
              <button
                type="button"
                className="btn btn-deny"
                onClick={() => void decide(false)}
                disabled={decision !== null}
              >
                <X size={14} /> Deny
              </button>
              {onAllowTool && !allowedThisSession && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    onAllowTool(call.name);
                    void decide(true);
                  }}
                  disabled={decision !== null}
                  title={`Automatically approve ${call.name} for the rest of this session`}
                >
                  Always allow
                </button>
              )}
              <button
                type="button"
                className="btn btn-approve"
                onClick={() => void decide(true)}
                disabled={decision !== null}
              >
                {decision === "approve" ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
                Approve &amp; run
              </button>
            </div>
          </div>
        )}

        {call.status === "running" && (
          <div className="approval-running">
            <Loader2 size={14} className="spin" /> Running with your approval…
          </div>
        )}

        {(call.status === "done" || call.status === "error") && result && (
          <div className="tool-result">
            <button type="button" className="tool-result-head" onClick={() => setShowOutput((value) => !value)}>
              <span>
                <span className={`result-dot ${result.ok ? "ok" : "bad"}`} />
                {result.ok ? "Command output" : "Tool error"}
                {result.exitCode !== undefined && result.exitCode !== null && (
                  <span className="result-meta">exit {result.exitCode}</span>
                )}
                {result.durationMs !== undefined && <span className="result-meta">{result.durationMs} ms</span>}
              </span>
              <ChevronDown size={14} className={showOutput ? "flip" : ""} />
            </button>
            {showOutput && (
              <pre className="tool-output">
                {longOutput ? `${output.slice(0, 6000)}\n\n… output truncated in the card.` : output || result.error || "(no output)"}
                {result.error && output ? `\n\n${result.error}` : ""}
              </pre>
            )}
          </div>
        )}

        {call.status === "denied" && (
          <div className="tool-denied">
            <Ban size={13} /> You denied this action. Nothing was executed.
          </div>
        )}

        {call.status === "cancelled" && (
          <div className="tool-denied cancelled">
            <Ban size={13} /> You stopped this action. The process tree was terminated and the turn did not
            continue.
          </div>
        )}
      </div>
    </div>
  );
}
