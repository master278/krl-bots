# KRL BOTS — local multi-agent workspace

KRL BOTS is a local, self-hosted AI workspace with bot personas, shared rooms, persistent Markdown memory, OpenAI-compatible model routing, and approval-gated tools. Everything runs on your machine, stores data in plain files under `data/`, and works fully offline with the built-in **Demo** provider.

![Three-pane dark UI: bots and rooms on the left, a room conversation in the middle, live memory inspector on the right.](docs/screenshot.png)

## Quick start

Requires **Node.js 20+** (tested on Node 26).

```powershell
cd app
npm install
npm run dev
```

Open <http://localhost:3000>.

Other scripts:

| Command | What it does |
| --- | --- |
| `npm run dev` | Express + Vite middleware, watch mode, port `3000` |
| `npm run typecheck` | Type-checks the client and the server |
| `npm run lint` | ESLint over the client, server, and tests |
| `npm test` | Runs the server test suite (`node --test` via tsx) |
| `npm run check` | Typecheck + lint + tests |
| `npm run build` | Type-checks, then builds the client into `dist/` |
| `npm start` | Serves the production build (`npm run build` first) |

A GitHub Actions workflow (`.github/workflows/ci.yml`) runs typecheck, lint, tests, and build on Windows.

### Windows desktop app

- `npm run desktop` launches the Electron shell. It starts the local service on `127.0.0.1:47321` (next free port if busy) and stores data in `%LOCALAPPDATA%\KRL BOTS\data`.
- **File → Open in browser** shares the same service and SQLite database with your browser; the desktop window and browser are two views of one backend.
- `npm run package:win` builds an NSIS installer into `release/` (requires `electron-builder`).
- The service token is generated once and encrypted with Windows DPAPI (`safeStorage`); provider keys stay in the local database. Closing the window stops the service.
- Desktop data is intentionally separate from the project's `data/` folder, so the installed app and development workspace never write to the same database.

Environment overrides: `PORT` (default `3000`), `HOST` (default `127.0.0.1`).

### Licensing

License keys are verified fully offline (Ed25519 signatures, no license server).
Tiers and their limits live in `server/license.ts`; live usage counters (bots,
workspaces, tools) are exposed at `GET /api/license`.

- `node scripts/license-keygen.mjs` creates `license-keys/private.pem` and `public.pem` (git-ignored). The public key is embedded in `server/licensePublicKey.ts`.
- `node scripts/issue-license.mjs --tier pro --email buyer@example.com --days 365` prints a key.
- Activate it in the app under **Observability → License**, or with `POST /api/license { "key": "KRL1.…" }`. `DELETE /api/license` removes it.
- Pricing copy draft: `docs/pricing.md`.

**Checkout (Polar.sh or Stripe).** Set `POLAR_ACCESS_TOKEN`, `POLAR_CHECKOUT_LINK` and `KRL_LICENSE_PRIVATE_KEY` (the PEM, with `\n` for newlines) on the deployment, and set the Checkout Link's **Success URL** to `https://<your-host>/checkout/success?checkout_id={CHECKOUT_ID}`. The success page verifies the checkout with Polar (`GET /v1/checkouts/{id}`, status must be `succeeded`), signs a key and shows it (idempotent per checkout; `/checkout/` is exempt from the access token). Optional metadata `tier`, `seats` and `days` on the link control what is issued (defaults: `pro`, 1, 365). Use `POLAR_API_BASE=https://sandbox-api.polar.sh` to test against Polar's sandbox. Stripe works the same way with `STRIPE_SECRET_KEY`/`STRIPE_PAYMENT_LINK` and `session_id={CHECKOUT_SESSION_ID}`.

## What you get

- **Bots** — name, emoji avatar, accent color, role, persona prompt, provider, model, temperature, and a tools switch. Each bot gets a private DM plus its own folder of Markdown memory.
- **Rooms** — pick member bots and talk to all of them. Bots reply only when `@mentioned` (DMs always reply). Replies stream token-by-token over SSE, one bot at a time, and each bot sees the shared recent history. Every room also has a shared `NOTES.md` that all members read and update, and a handoff row lets you pass the thread to another member with one click.
- **Persistent memory** — every bot owns `data/bots/<slug>/AGENTS.md` and `MEMORY.md`. Both are loaded into the system context on every turn. After each reply the app appends a short dated journal note; memory auto-consolidates once it grows past its comfort limit. The right-hand inspector edits and saves both files live, and **Consolidate** rewrites memory with the model (deterministic local fallback).
- **Context budgeting** — long conversations keep the most recent messages verbatim and fold older ones into a stored rolling summary, so prompts stay bounded without losing the thread.
- **Provider routing** — seeded presets for Demo (offline), FreeLLMAPI, Ollama, and OpenRouter, plus custom OpenAI-compatible endpoints. Per-bot provider/model/temperature, optional per-provider token pricing, streamed `/chat/completions` parsing, streamed `tool_calls`, fetch-models, and a connection test with latency.
- **Token & cost meter** — every reply records prompt/completion tokens; the message shows its usage (and cost when the provider has pricing) and the header shows conversation totals.
- **Approval-gated tools** — built-in sandboxed tools (`run_shell`, `read_file`, `list_files`, `write_file`, `fetch_url`) and stdio MCP servers. When a model asks for a tool, a pending card appears inline with the exact command and a risk note. Nothing runs until you press **Approve & run**; **Deny** records the refusal and the bot continues gracefully. **Always allow** trusts that tool for the rest of the session, and every approved/denied call lands in an audit log in the Tools tab.
- **Connectors** — connect Shopify, GitHub, Slack, Notion, Stripe, Linear, webhooks, or any custom HTTP API with its own base URL and credentials. Agents can then call them through the approval-gated `connector_request` tool; tokens stay on the server and are never sent to the model or browser.
- **Per-bot tool allowlist** — narrow which built-in and MCP tools a bot may request, and see MCP server health at a glance.
- **Chat controls** — stop a streaming reply, regenerate the last answer, edit and resend the last user message, and search across every conversation from the sidebar.
- **Workspace data** — export a conversation as Markdown or JSON, download a full backup (database plus every memory file) and restore it later.
- **Dark three-pane UI** — sidebar with providers/MCP status, center chat with markdown + highlighted code + copy buttons, right inspector with Memory / Agents / Settings / Tools (and Room notes) tabs. Pin and drag-reorder sidebar items, unread badges per conversation, and a `Ctrl/⌘+K` command palette. Responsive overlays below 1380px (inspector) and 1040px (sidebar).

## Seeded workspace

| Agent | Role | Notes |
| --- | --- | --- |
| 🧭 Atlas | Research & Strategy | Plans, trade-offs, next actions. Tools on. |
| ⚡ Nova | Engineer & Builder | Implementation, commands, review. Tools on. |
| 🌿 Sage | Writer & Critic | Copy, critique, closing lines. Tools off. |

Also seeded: room **Launch Room** with all three bots, four providers, and the **Workspace Notes** MCP server (`mcp/demo-server.mjs`).

### Demo walkthrough

1. Open **Nova** → ask *“run node --version”*. An approval card appears; approve it and Nova reports the output.
2. Ask Nova *“list the files in the workspace”* and press **Deny** to see the refusal path.
3. Open **Launch Room** → send *“@Sage critique this: …”*. Only Sage answers.
4. With a room open, switch the inspector’s **Inspecting** dropdown to any member and edit its `MEMORY.md`; edits autosave with a visible save state.
5. Open **MCP** in the sidebar footer → **Discover** on *Workspace Notes* to list `workspace_info`, `list_notes`, `read_note`, `save_note`.

## Project layout

```
app/
├─ server/            Express + TypeScript API
│  ├─ index.ts        routes, SSE, static/Vite serving
│  ├─ store.ts        JSON persistence (data/db.json)
│  ├─ seed.ts         bots, providers, rooms, welcome messages
│  ├─ memory.ts       AGENTS.md / MEMORY.md templates, I/O, consolidation
│  ├─ providers.ts    Demo provider + OpenAI-compatible streaming
│  ├─ turns.ts        turn orchestration, mentions, tool continuation
│  ├─ tools.ts        sandboxed built-in tools
│  ├─ mcp.ts          stdio MCP discovery + execution
│  └─ events.ts       SSE fan-out
├─ mcp/
│  └─ demo-server.mjs seeded MCP server (Workspace Notes)
├─ src/               React + TypeScript client
│  ├─ App.tsx         shell, SSE wiring, selection, actions
│  ├─ components/     Sidebar, ChatPane, ApprovalCard, Inspector, Modals
│  ├─ lib/            typed API client and shared types
│  └─ styles.css      hand-written dark theme
├─ data/              created at first run (git-ignore this)
│  ├─ krl-bots.db     SQLite store: bots, rooms, providers, MCP, messages, audit
│  ├─ bots/<slug>/    AGENTS.md + MEMORY.md per bot
│  ├─ rooms/<id>/     shared NOTES.md per room
│  ├─ workspace/      sandbox for shell and file tools
│  └─ bots/_trash/    deleted bot folders are moved here
└─ dist/              production client build
```

## API surface

| Method & path | Purpose |
| --- | --- |
| `GET /api/health` | liveness, stats, SSE client count |
| `GET /api/bootstrap` | bots, rooms, providers, MCP servers, recent messages, built-in tools |
| `GET /api/events` | SSE stream (`message`, `chunk`, `typing`, `memory_updated`, CRUD events, …) |
| `GET/POST /api/conversations/:id/messages` | read / send (`dm:<botId>` or `room:<roomId>`) |
| `POST /api/conversations/:id/stop` | stop the reply that is streaming |
| `GET /api/conversations/:id/export?format=md\|json` | export a conversation |
| `GET /api/search?q=` | search every message |
| `POST /api/messages/:messageId/regenerate` | regenerate a bot reply |
| `PATCH /api/messages/:messageId` | edit and resend a user message |
| `POST /api/messages/:messageId/tool-calls/:toolCallId/decision` | approve or deny a tool call |
| `GET/POST /api/bots`, `PATCH/DELETE /api/bots/:id` | bot CRUD (incl. `allowedTools`, `pinned`, `order`) |
| `GET/PUT /api/bots/:id/files[/:kind]` | read / write `AGENTS.md` and `MEMORY.md` |
| `POST /api/bots/:id/consolidate` | rewrite memory |
| `GET/POST /api/rooms`, `PATCH/DELETE /api/rooms/:id` | room CRUD |
| `GET /api/rooms/:id/files`, `PUT /api/rooms/:id/files/notes` | shared room `NOTES.md` |
| `GET/POST /api/providers`, `PATCH/DELETE /api/providers/:id` | provider CRUD |
| `POST /api/providers/:id/test`, `POST /api/providers/:id/models` | connectivity + model discovery |
| `GET/POST /api/mcp/servers`, `PATCH/DELETE /api/mcp/servers/:id` | MCP CRUD |
| `GET /api/mcp/servers/:id/tools` | discover MCP tools (`?force=1` skips the cache) |
| `GET /api/mcp/health` | per-server health and tool counts |
| `GET/POST /api/connectors`, `PATCH/DELETE /api/connectors/:id` | connector CRUD (tokens are masked in responses) |
| `POST /api/connectors/:id/test` | call the connector once and report the HTTP status |
| `GET /api/audit?limit=` | recent tool activity |
| `GET /api/license`, `POST /api/license`, `DELETE /api/license` | license status, activate a key, remove it (includes usage counters) |
| `GET /api/backup`, `POST /api/backup/restore` | full workspace export / restore |
| `POST /api/workspace/reorder` | persist sidebar ordering |

## Providers and memory notes

- **Demo (offline)** requires no key and streams plausible replies; it also demonstrates tool requests and room mention routing. Real providers use the standard `POST {baseUrl}/chat/completions` contract with `Authorization: Bearer <key>` when a key is set.
- FreeLLMAPI defaults to `http://127.0.0.1:31415/v1`; Ollama to `http://localhost:11434/v1`. API keys are stored only in the local `data/db.json` (or the SQLite store).
- A provider can carry token pricing ($/1M input and output) so replies show their cost. Without pricing, only token counts are shown.
- Shell and file tools are confined to `data/workspace`; commands time out and large output is truncated. `fetch_url` fetches public http(s) pages over the network (15 s timeout, 400 KB cap). MCP servers are spawned locally with the exact command shown in the approval card.
- Storage is SQLite (`data/krl-bots.db`) when the Node runtime provides `node:sqlite`, with an automatic one-time migration from `data/db.json` and a JSON fallback otherwise.
- Bind beyond localhost with care: set `KRL_BOTS_TOKEN` to require an access token, then open the app once with `?token=<value>` (it is kept in a cookie).
- **Reset the workspace** by stopping the server and deleting `data/` (or just the database file). The app reseeds bots, memory files, the demo room, and providers on the next start.
