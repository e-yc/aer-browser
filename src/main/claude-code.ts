// The agent's other engine: the person's own Claude Code. Aer starts it
// without a terminal, gives it nothing but Aer's own tools (over the MCP
// server), and turns what it prints into the same events the panel already
// shows. It runs on whatever account Claude Code is signed in to.
import { spawn, type ChildProcess } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { labelOf, system, type AgentEvent, type Effort, type Request } from "./agent";
import { forOthers } from "./work";

export interface ClaudeCodeLink {
  dir: string; // a folder of this task's own, for its two small files
  launcher: string; // the MCP server's launcher
  address: string; // where this Aer listens for its tools
  token: string;
  emit(event: AgentEvent): void;
}

const DEPTH: Record<Effort, string> = { low: "low", medium: "medium", high: "high", ultra: "xhigh" };

// Claude Code names a tool mcp__aer__aer_read; the panel words it as it does its own.
const PANEL_TOOL: Record<string, string> = {
  aer_list: "list_tabs",
  aer_open_page: "open_tab",
  aer_read: "read_page",
  aer_screenshot: "screenshot",
  aer_click: "click",
  aer_type: "type_text",
  aer_key: "press_key",
  aer_navigate: "navigate",
  aer_close: "close_tab",
  aer_eval: "inspect",
  aer_confirm: "confirm_with_user",
  aer_ask: "ask_user",
  aer_remember: "remember",
  aer_card: "site_card",
};

const quoted = (value: string) => '"' + value + '"';

export class ClaudeCodeTask {
  private child: ChildProcess | null = null;
  private session: string | null = null;
  private stopped = false;

  constructor(
    readonly id: string,
    private readonly link: ClaudeCodeLink,
  ) {}

  get running() {
    return this.child !== null;
  }

  stop() {
    this.stopped = true;
    // Its tools run in a child of its own, so the whole tree goes.
    if (!this.child?.pid) return;
    if (process.platform === "win32") spawn("taskkill", ["/pid", String(this.child.pid), "/t", "/f"], { windowsHide: true });
    else {
      try {
        process.kill(-this.child.pid, "SIGTERM"); // started as the head of its own group
      } catch {
        this.child.kill();
      }
    }
  }

  send(prompt: string, options: Request) {
    if (this.child) return;
    this.stopped = false;
    fs.mkdirSync(this.link.dir, { recursive: true });
    const servers = path.join(this.link.dir, "mcp.json");
    const brief = path.join(this.link.dir, "system.txt");
    fs.writeFileSync(
      servers,
      JSON.stringify({ mcpServers: { aer: { ...(process.platform === "win32" ? { command: "cmd", args: ["/c", this.link.launcher] } : { command: this.link.launcher, args: [] }), env: { AER_BROWSER: this.link.address, AER_TOKEN: this.link.token, AER_TASK: this.id } } } }),
    );
    fs.writeFileSync(brief, system(options.shared, options.confirm, "aer_confirm", options.memory, "aer_remember"));
    const first = this.session === null;
    this.session ??= crypto.randomUUID();
    const child = spawn(
      "claude",
      [
        "-p",
        "--output-format", "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--mcp-config", quoted(servers),
        "--strict-mcp-config",
        // No files, no shell: in this panel it is a browser agent and nothing else.
        "--tools", '""',
        "--allowedTools", "mcp__aer",
        "--system-prompt-file", quoted(brief),
        "--effort", DEPTH[options.effort],
        first ? "--session-id" : "--resume", this.session,
      ],
      // A question to the person can wait a long while for its answer.
      { cwd: this.link.dir, shell: true, windowsHide: true, detached: process.platform !== "win32", stdio: ["pipe", "pipe", "pipe"], env: { ...forOthers(), MCP_TOOL_TIMEOUT: "1800000" } },
    );
    this.child = child;
    child.stdin!.end(prompt);

    let buffer = "";
    let errors = "";
    let finished = false;
    const finish = (event: Omit<Extract<AgentEvent, { type: "done" }>, "task" | "type">) => {
      if (finished) return;
      finished = true;
      this.link.emit({ task: this.id, type: "done", ...event });
    };
    child.stdout!.on("data", chunk => {
      buffer += chunk;
      for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        if (!line.startsWith("{")) continue;
        let said: Record<string, any>;
        try {
          said = JSON.parse(line);
        } catch {
          continue;
        }
        this.read(said, finish);
      }
    });
    child.stderr!.on("data", chunk => (errors = (errors + chunk).slice(-600)));
    child.on("error", () => finish({ reason: "failed", message: "Claude Code could not be started. Is it installed and on the PATH?" }));
    child.on("close", () => {
      this.child = null;
      if (this.stopped) finish({ reason: "stopped" });
      else finish({ reason: "failed", message: errors.trim() || "Claude Code ended without an answer." });
    });
  }

  private read(said: Record<string, any>, finish: (event: { reason: "finished" | "stopped" | "failed"; message?: string }) => void) {
    if (said.type === "stream_event") {
      const delta = said.event?.type === "content_block_delta" ? said.event.delta : null;
      if (delta?.type === "text_delta" && !said.parent_tool_use_id) this.link.emit({ task: this.id, type: "text", delta: delta.text });
      return;
    }
    if (said.type === "assistant") {
      for (const block of said.message?.content ?? []) {
        if (block.type !== "tool_use") continue;
        const tool = PANEL_TOOL[String(block.name).replace(/^mcp__aer__/, "")] ?? String(block.name);
        const { id, ...rest } = (block.input ?? {}) as Record<string, unknown>;
        this.link.emit({ task: this.id, type: "step", id: block.id, tool, label: labelOf(tool, { ...rest, tab: id }), state: "running" });
        this.steps.set(block.id, { tool, label: labelOf(tool, { ...rest, tab: id }) });
      }
      return;
    }
    if (said.type === "user") {
      const content = said.message?.content;
      for (const block of Array.isArray(content) ? content : []) {
        const step = block.type === "tool_result" ? this.steps.get(block.tool_use_id) : undefined;
        if (!step) continue;
        this.steps.delete(block.tool_use_id);
        this.link.emit({ task: this.id, type: "step", id: block.tool_use_id, ...step, state: block.is_error ? "failed" : "done" });
      }
      return;
    }
    if (said.type === "result") {
      if (said.is_error) finish({ reason: this.stopped ? "stopped" : "failed", message: typeof said.result === "string" && said.result ? said.result : "Claude Code reported an error (" + said.subtype + ")." });
      else finish({ reason: "finished" });
    }
  }

  private steps = new Map<string, { tool: string; label: string }>();
}
