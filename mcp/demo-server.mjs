#!/usr/bin/env node
/**
 * A tiny stdio MCP server used to demonstrate real MCP tool discovery and calls.
 * It exposes the local sandbox workspace as read/write notes.
 */
import fs from "node:fs";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const root = path.resolve(process.cwd(), "data", "workspace");
fs.mkdirSync(root, { recursive: true });

function safePath(name) {
  const clean = String(name || "note.md").replace(/[^a-zA-Z0-9._-]/g, "-");
  const file = path.resolve(root, clean.endsWith(".md") ? clean : `${clean}.md`);
  const rootKey = root.toLowerCase();
  if (!file.toLowerCase().startsWith(rootKey)) throw new Error("Path escapes the sandbox.");
  return file;
}

const server = new McpServer({ name: "krl-bots-workspace-notes", version: "1.0.0" });

server.registerTool(
  "workspace_info",
  {
    title: "Workspace info",
    description: "Describe the local KRL BOTS sandbox workspace: its path, note files, and sizes.",
    inputSchema: {}
  },
  async () => {
    const files = fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isFile());
    const notes = files.filter((entry) => entry.name.endsWith(".md"));
    const lines = [
      `Sandbox: ${root}`,
      `Files: ${files.length} (${notes.length} Markdown note${notes.length === 1 ? "" : "s"})`,
      ...notes.slice(0, 20).map((entry) => `- ${entry.name} (${fs.statSync(path.join(root, entry.name)).size} bytes)`)
    ];
    return { content: [{ type: "text", text: lines.join("\n") }] };
  }
);

server.registerTool(
  "list_notes",
  {
    title: "List notes",
    description: "List the Markdown notes in the sandbox workspace.",
    inputSchema: {}
  },
  async () => {
    const notes = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
      .map((entry) => entry.name);
    return {
      content: [
        {
          type: "text",
          text: notes.length ? notes.map((name) => `- ${name}`).join("\n") : "No notes yet. Use save_note to create one."
        }
      ]
    };
  }
);

server.registerTool(
  "read_note",
  {
    title: "Read note",
    description: "Read one Markdown note from the sandbox workspace by file name.",
    inputSchema: {
      name: z.string().describe("Note file name, for example plan.md")
    }
  },
  async ({ name }) => {
    const file = safePath(name);
    if (!fs.existsSync(file)) {
      return {
        isError: true,
        content: [{ type: "text", text: `No note named ${path.basename(file)}.` }]
      };
    }
    return {
      content: [{ type: "text", text: fs.readFileSync(file, "utf8").slice(0, 20_000) }]
    };
  }
);

server.registerTool(
  "save_note",
  {
    title: "Save note",
    description: "Create or replace a Markdown note in the sandbox workspace. Requires human approval in KRL BOTS.",
    inputSchema: {
      name: z.string().describe("Note file name, for example plan.md"),
      content: z.string().describe("Full Markdown content")
    }
  },
  async ({ name, content }) => {
    const file = safePath(name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, "utf8");
    return {
      content: [{ type: "text", text: `Saved ${path.basename(file)} (${content.length} characters) in the sandbox.` }]
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
