# KRL BOTS Marketplace Package Specification

**Version:** 1.0  
**Status:** Phase 2 — Architecture Finalization  
**Date:** Sat Dec 26 2026

---

## Table of Contents

1. [Overview](#overview)
2. [Package Format Specification](#package-format-specification)
3. [Package Types](#package-types)
4. [Package Structure](#package-structure)
5. [Package Metadata (manifest.json)](#package-metadata-manifestjson)
6. [Package Validation](#package-validation)
7. [Package Signing](#package-signing)
8. [Import & Installation Flow](#import--installation-flow)
9. [Uninstall & Rollback](#uninstall--rollback)
10. [Security Constraints](#security-constraints)
11. [Examples](#examples)

---

## Overview

KRL BOTS Marketplace uses a standardized package format for distributing purchasable content. All products distributed through the marketplace must conform to this format. The package format is designed to be:

- **Self-describing** — All metadata included in the package
- **Verifiable** — Cryptographically signed to prevent tampering
- **Safe** — No arbitrary code execution; configuration-only content
- **Portable** — Can be installed into any compatible KRL BOTS workspace
- **Versioned** — Supports side-by-side installation of different versions

---

## Package Format Specification

### Package File Format

Packages are distributed as `.krlbot` files, which are **ZIP archives** containing:

```
my-tool.krlbot/
├── manifest.json          # Required: Package metadata
├── icon.png               # Optional: Product icon (max 512x512)
├── preview.png            # Optional: Product preview screenshot
├── README.md              # Optional: Human-readable documentation
├── LICENSE                # Optional: License text
├── bots/                  # Optional: Bot definitions
│   └── atlas/
│       ├── AGENTS.md
│       └── MEMORY.md
├── rooms/                 # Optional: Room definitions
│   └── launch-room/
│       └── NOTES.md
├── tools/                 # Optional: Custom tool definitions
│   └── read_markdown/
│       └── tool.json
├── mcp/                   # Optional: MCP server configurations
│   └── my-mcp-server/
│       └── mcp.json
└── schedules/             # Optional: Scheduled jobs
    └── daily-summary/
        └── schedule.json
```

### Package Constraints

| Constraint | Limit |
|---|---|
| Maximum package size | 50 MB |
| Maximum file count | 1000 files |
| Maximum nesting depth | 10 directories |
| Allowed file extensions | `.json`, `.md`, `.png`, `.jpg`, `.svg`, `.txt` |
| Prohibited content | Executables (`.exe`, `.bat`, `.sh`, `.ps1`, `.py`, `.js`, `.ts`), scripts, binaries |
| Path traversal | Not allowed (all paths resolved relative to package root) |
| Symlinks | Not allowed (all files must be regular files) |

---

## Package Types

| Type | Description | Typical Contents |
|---|---|---|
| **ai-agent** | A preconfigured bot persona | `bots/<slug>/AGENTS.md`, `bots/<slug>/MEMORY.md` |
| **specialist-prompt** | Single prompt template | `prompts/<name>.md` |
| **prompt-collection** | Multiple related prompts | `prompts/<name>/*.md` |
| **automation-workflow** | Scheduled job definition | `schedules/<name>/schedule.json` |
| **multi-agent-team** | Coordinated bot team | `bots/<slug1>/`, `bots/<slug2>/`, `rooms/<name>/` |
| **mcp-integration** | MCP server configuration | `mcp/<name>/mcp.json` |
| **business-solution** | Complete business solution | Multiple bots + rooms + tools + memory |
| **developer-tools** | Developer productivity tools | `tools/<name>/tool.json`, `bots/<slug>/` |

---

## Package Metadata (manifest.json)

Every package must include a `manifest.json` at the root:

```json
{
  "format": "krl-bots-package",
  "format_version": "1.0",
  "product_id": "uuid-v4",
  "product_name": "My Custom Tool",
  "seller_id": "uuid-v4",
  "seller_name": "Acme Corp",
  "version": "1.2.0",
  "category": "developer-tools",
  "description": "A custom tool for reading markdown files",
  "compatibility": {
    "min_krl_bots_version": "1.0.0",
    "tested_with": ["1.0.0", "1.1.0"]
  },
  "install_instructions": "Import this tool into your workspace. It requires approval before first use.",
  "requirements": ["KRL BOTS 1.0.0+", "Pro tier or higher"],
  "changelog": "v1.2.0 - Added error handling",
  "support_email": "support@acme.com",
  "refund_policy": "30-day money-back guarantee",
  "files": [
    {
      "path": "tools/read_markdown/tool.json",
      "type": "tool",
      "size_bytes": 245,
      "checksum_sha256": "abc123..."
    }
  ],
  "permissions": [
    "read_file",
    "write_file"
  ],
  "created_at": "2026-12-26T10:00:00Z",
  "checksum_sha256": "def456..."  # SHA-256 of entire package
}
```

### Manifest Field Reference

| Field | Type | Required | Description |
|---|---|---|---|
| `format` | string | Yes | Must be `"krl-bots-package"` |
| `format_version` | string | Yes | Package format version (`"1.0"`) |
| `product_id` | UUID | Yes | Unique product identifier |
| `product_name` | string | Yes | Display name (max 200 chars) |
| `seller_id` | UUID | Yes | Seller identifier |
| `seller_name` | string | Yes | Seller display name (max 200 chars) |
| `version` | string | Yes | Semantic version |
| `category` | enum | Yes | One of the 8 package categories |
| `description` | string | Yes | Short description (max 500 chars) |
| `compatibility` | object | Yes | Version compatibility info |
| `install_instructions` | string | Yes | Human-readable instructions (max 2000 chars) |
| `requirements` | array | No | Array of requirement strings |
| `changelog` | string | No | Changelog text |
| `support_email` | string | No | Support contact email |
| `refund_policy` | string | No | Refund policy text |
| `images` | array | No | Array of image URLs |
| `files` | array | Yes | List of files in package |
| `permissions` | array | No | Array of required tool permissions |
| `created_at` | timestamp | Yes | Package creation timestamp |
| `checksum_sha256` | string | Yes | SHA-256 of entire package file |

### File Entry Format

```json
{
  "path": "tools/read_markdown/tool.json",
  "type": "tool",
  "size_bytes": 245,
  "checksum_sha256": "abc123..."
}
```

| Field | Type | Description |
|---|---|---|
| `path` | string | Relative path within package |
| `type` | string | File type (`tool`, `bot`, `room`, `mcp`, `schedule`, `memory`, `agents`, `notes`, `image`, `document`) |
| `size_bytes` | integer | File size in bytes |
| `checksum_sha256` | string | SHA-256 hash of file contents |

---

## Package Validation

### Validation Rules

All packages must pass validation before installation:

1. **ZIP integrity** — Package must be a valid ZIP archive
2. **Manifest presence** — `manifest.json` must exist at root
3. **Manifest validity** — Must parse as valid JSON with all required fields
4. **Checksum verification** — Package-level checksum must match
5. **File checksum verification** — Each file's checksum must match manifest
6. **No path traversal** — No file path may contain `..` or absolute paths
7. **No executables** — No files with executable extensions (`.exe`, `.bat`, `.sh`, `.ps1`, `.py`, `.js`, `.ts`, etc.)
8. **Size limits** — Package ≤ 50 MB, ≤ 1000 files
9. **Category validity** — Category must be one of the 8 allowed values
10. **Tool name validity** — Tool names must match `^[a-zA-Z][a-zA-Z0-9_-]{0,63}$`

### Validation Errors

| Error Code | Description |
|---|---|
| `INVALID_ZIP` | Package is not a valid ZIP archive |
| `MISSING_MANIFEST` | `manifest.json` not found at package root |
| `INVALID_MANIFEST` | Manifest is not valid JSON or missing required fields |
| `CHECKSUM_MISMATCH` | Package or file checksum does not match |
| `PATH_TRAVERSAL` | File path contains `..` or is absolute |
| `PROHIBITED_FILE` | File contains executable code or prohibited extension |
| `PACKAGE_TOO_LARGE` | Package exceeds 50 MB |
| `TOO_MANY_FILES` | Package contains more than 1000 files |
| `INVALID_CATEGORY` | Category is not one of the 8 allowed values |
| `INVALID_TOOL_NAME` | Tool name does not match naming convention |

---

## Package Signing

### Signing Process

Packages are signed by the seller using their Ed25519 key:

```
signature = Ed25519_sign(private_key, package_bytes)
signature_base64 = base64(signature)
```

The signature is stored in the manifest as an optional field:

```json
{
  "seller_signature": "base64encoded...",
  "signature_algorithm": "Ed25519",
  "signature_public_key_id": "seller-key-id"
}
```

### Verification Process

1. Extract package ZIP to temporary directory
2. Read `manifest.json`
3. Verify package-level checksum against manifest
4. Verify each file's checksum against manifest
5. Verify package signature using seller's public key
6. Verify seller is active and not suspended
7. Verify product is approved (not pending/rejected/suspended)
8. Verify compatibility with installed KRL BOTS version

---

## Import & Installation Flow

### Installation Steps

```
1. User purchases product → License key issued
2. User opens "My Purchases" in app
3. User selects purchased product → "Install"
4. App downloads package from signed URL
5. App validates package (checksums, signature, permissions)
6. App shows installation preview (what will be installed)
7. User confirms installation
8. App writes files to workspace:
   - Custom tools → db.tools table
   - Bots → data/bots/<slug>/ (AGENTS.md, MEMORY.md)
   - Rooms → data/rooms/<id>/ (NOTES.md)
   - MCP servers → db.mcpServers table
   - Schedules → db.schedules table
9. App records installation in marketplace_installed_products
10. App broadcasts SSE event (tool_created, bot_created, etc.)
11. Product appears in LLM toolset (requires approval on first call)
```

### Installation Permissions

Each package declares required permissions. The user must confirm:

| Permission | Description |
|---|---|
| `run_shell` | Tool can execute shell commands |
| `write_file` | Tool can write files to workspace |
| `fetch_url` | Tool can fetch web pages |
| `connector_request` | Tool can call external connectors |
| `mcp_server` | Tool can spawn MCP servers |

Users can decline individual permissions; the tool will be installed but disabled for those capabilities.

---

## Uninstall & Rollback

### Uninstall Process

```
User selects installed product → "Uninstall"
    │
    ▼
App shows uninstall confirmation (what will be removed)
    │
    ▼
User confirms
    │
    ▼
App removes:
  - Custom tools from db.tools (if product added tools)
  - Bot folders from data/bots/<slug>/ (if product added bots)
  - Room notes from data/rooms/<id>/ (if product added rooms)
  - MCP servers from db.mcpServers (if product added MCP)
  - Schedules from db.schedules (if product added schedules)
    │
    ▼
App records uninstallation:
  - marketplace_installed_products.status = 'uninstalled'
  - uninstall_reason recorded
    │
    ▼
App broadcasts SSE event (tool_deleted, bot_deleted, etc.)
```

### Rollback Process

If installation fails partway:

```
1. Track all changes made during installation
2. If error occurs:
   - Revert all file writes (delete created files)
   - Revert all database inserts (delete created records)
   - Restore any overwritten files from backup
3. Report error to user
4. Do not mark product as installed
```

### Rollback Triggers

- Checksum verification failure
- Signature verification failure
- Disk full during write
- Database write error
- User cancels installation

---

## Security Constraints

| Constraint | Enforcement |
|---|---|
| **No arbitrary code execution** | Packages cannot contain executable files |
| **No network access at install time** | Packages are self-contained; no downloads during install |
| **No file system escape** | All file paths resolved relative to workspace root |
| **No privilege escalation** | Installed tools run with same permissions as user |
| **Signature verification** | All packages must be signed by seller |
| **Checksum verification** | Every file verified against manifest |
| **Permission declaration** | All required permissions declared in manifest |
| **User consent** | User must explicitly confirm installation and permissions |

---

## Examples

### Example 1: Custom Tool Package

```
my-tool.krlbot/
├── manifest.json
├── icon.png
├── tools/
│   └── read_markdown/
│       └── tool.json
```

`manifest.json`:
```json
{
  "format": "krl-bots-package",
  "format_version": "1.0",
  "product_id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "product_name": "Read Markdown Tool",
  "seller_id": "s1t2u3v4-w5x6-7890-yz12-ab3456789012",
  "seller_name": "Acme Tools",
  "version": "1.0.0",
  "category": "developer-tools",
  "description": "Read markdown files from the workspace",
  "compatibility": {
    "min_krl_bots_version": "1.0.0",
    "tested_with": ["1.0.0"]
  },
  "install_instructions": "Import this tool to read markdown files. Requires read_file approval.",
  "requirements": ["KRL BOTS 1.0.0+"],
  "files": [
    {
      "path": "tools/read_markdown/tool.json",
      "type": "tool",
      "size_bytes": 245,
      "checksum_sha256": "abc123def456"
    }
  ],
  "permissions": ["read_file"],
  "created_at": "2026-12-26T10:00:00Z",
  "checksum_sha256": "def789abc123"
}
```

`tools/read_markdown/tool.json`:
```json
{
  "id": "tool-custom-read-md",
  "name": "read_markdown",
  "label": "Read Markdown",
  "description": "Read a markdown file from the workspace",
  "risk": "Reads text files from the workspace. No writes.",
  "params": {
    "path": {
      "type": "string",
      "description": "File path relative to workspace"
    }
  },
  "enabled": true
}
```

### Example 2: Multi-Agent Team Package

```
my-team.krlbot/
├── manifest.json
├── bots/
│   ├── researcher/
│   │   ├── AGENTS.md
│   │   └── MEMORY.md
│   └── builder/
│       ├── AGENTS.md
│       └── MEMORY.md
├── rooms/
│   └── project-room/
│       └── NOTES.md
```

---

**End of Package Specification Document — Awaiting Review**