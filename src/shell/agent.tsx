// The agent's panel: a conversation down the right of the window. What the
// agent says streams in as text, what it does shows as quiet single lines,
// and anything it must not do unasked waits here for a yes.
import { useEffect, useRef, useState } from "preact/hooks";

type AgentEvent =
  | { task: string; type: "text"; delta: string }
  | { task: string; type: "step"; id: string; tool: string; label: string; state: "running" | "done" | "failed"; note?: string }
  | { task: string; type: "ask"; id: string; kind: "confirm" | "question"; text: string }
  | { task: string; type: "done"; reason: "finished" | "stopped" | "failed"; message?: string };

declare const aer: {
  agentState(): Promise<Engine>;
  setAgentKey(key: string): Promise<Engine>;
  setAgentEngine(engine: string): Promise<Engine>;
  agentSend(request: { task: string; prompt: string; effort: string; confirm: boolean; tab: string | null }): void;
  agentAnswer(ask: string, answer: string): void;
  agentStop(task: string): void;
  agentForget(task: string): void;
  agentMemory(): void;
  onAgentEvent(handler: (event: AgentEvent) => void): () => void;
  keyboard(shells: boolean): void;
};

// What the agent runs on: the person's own Claude Code, or their API key.
type Engine = { hasKey: boolean; claudeCode: boolean; engine: "claude-code" | "key" };

type Entry =
  | { kind: "you"; text: string }
  | { kind: "said"; text: string }
  | { kind: "step"; id: string; label: string; state: "running" | "done" | "failed"; note?: string }
  | { kind: "ask"; id: string; ask: "confirm" | "question"; text: string; answer?: string }
  | { kind: "note"; text: string };

const EFFORTS = [
  ["low", "Quick"],
  ["medium", "Balanced"],
  ["high", "Thorough"],
  ["ultra", "Long run"],
] as const;

const newTask = () => "t" + Math.random().toString(36).slice(2, 10);

// The conversation as it stands, for as long as the panel is open. When a newer
// build's shell takes the place of this one, its panel goes on with it.
export type Talk = { task: string; entries: Entry[]; running: boolean; effort: (typeof EFFORTS)[number][0]; confirm: boolean; draft: string; typing: boolean };
let talk: (() => Talk) | null = null;
let left: Talk | null = null;
export const talkNow = () => talk?.() ?? null;
export const goOnWith = (one: Talk | null) => void (left = one);

export function AgentPanel({ activeId, hand, onClose }: { activeId: string | null; hand: { text: string; send: boolean; n: number } | null; onClose: () => void }) {
  const [from] = useState(() => {
    const one = left;
    left = null;
    return one;
  });
  const [entries, setEntries] = useState<Entry[]>(from?.entries ?? []);
  const [running, setRunning] = useState(from?.running ?? false);
  const [engine, setEngine] = useState<Engine | null>(null);
  const hasKey = engine === null ? null : engine.engine === "claude-code" || engine.hasKey;
  const [editingKey, setEditingKey] = useState(false);
  const [effort, setEffort] = useState<Talk["effort"]>(from?.effort ?? "medium");
  const [confirm, setConfirm] = useState(from?.confirm ?? true);
  const [draft, setDraft] = useState(from?.draft ?? "");
  const task = useRef(from?.task ?? newTask());
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const write = () => {
    input.current?.focus();
    aer.keyboard(true);
  };
  talk = () => ({ task: task.current, entries, running, effort, confirm, draft, typing: document.activeElement === input.current });
  useEffect(
    () => () => {
      talk = null;
      if (document.hasFocus()) aer.keyboard(false);
    },
    [],
  );

  useEffect(() => {
    void aer.agentState().then(setEngine);
    if (!from) write();
    else if (from.typing) input.current?.focus();
    return aer.onAgentEvent(event => {
      if (event.task !== task.current) return;
      if (event.type === "done") {
        setRunning(false);
        if (event.reason === "failed") setEntries(list => [...list, { kind: "note", text: event.message ?? "Something went wrong." }]);
        if (event.reason === "stopped") setEntries(list => [...list, { kind: "note", text: "Stopped." }]);
        return;
      }
      setEntries(list => {
        const last = list[list.length - 1];
        if (event.type === "text") {
          if (last?.kind === "said") return [...list.slice(0, -1), { kind: "said", text: last.text + event.delta }];
          return [...list, { kind: "said", text: event.delta }];
        }
        if (event.type === "step") {
          const at = list.findIndex(entry => entry.kind === "step" && entry.id === event.id);
          const step: Entry = { kind: "step", id: event.id, label: event.label, state: event.state, note: event.note };
          // A question shows as its own card, so its step line is left out.
          if (event.tool === "ask_user" || event.tool === "confirm_with_user") return list;
          return at < 0 ? [...list, step] : list.map((entry, index) => (index === at ? step : entry));
        }
        return [...list, { kind: "ask", id: event.id, ask: event.kind, text: event.text }];
      });
    });
  }, []);

  // The newest line stays in view while the agent works.
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [entries]);

  const send = (text = draft) => {
    const prompt = text.trim();
    if (!prompt || running) return;
    setDraft("");
    setEntries(list => [...list, { kind: "you", text: prompt }]);
    setRunning(true);
    aer.agentSend({ task: task.current, prompt, effort, confirm, tab: activeId });
  };

  // Something handed over from the command bar or a page's menu.
  const taken = useRef(0);
  useEffect(() => {
    if (!hand || hand.n === taken.current || hasKey === null) return;
    taken.current = hand.n;
    if (hand.send && hasKey && !running) return send(hand.text);
    setDraft(hand.text);
    write();
  }, [hand?.n, hasKey]);

  const answer = (id: string, value: string) => {
    aer.agentAnswer(id, value);
    setEntries(list => list.map(entry => (entry.kind === "ask" && entry.id === id ? { ...entry, answer: value } : entry)));
  };

  const fresh = () => {
    aer.agentForget(task.current);
    task.current = newTask();
    setEntries([]);
    setRunning(false);
    write();
  };

  return (
    <aside class="agent" aria-label="Agent">
      <header class="agent-head">
        <span class="agent-title">Agent</span>
        <button title="New conversation" aria-label="New conversation" onClick={fresh}>
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round">
            <path d="M6 2.5v7M2.5 6h7" />
          </svg>
        </button>
        <button title="Close" aria-label="Close agent" onClick={onClose}>
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round">
            <path d="M3 3l6 6M9 3l-6 6" />
          </svg>
        </button>
      </header>

      <div class="agent-log" ref={log}>
        {entries.length === 0 && hasKey !== false && (
          <p class="agent-empty">Ask about this page, or hand over a task. It works in your tabs, signed in as you, and asks before anything it cannot undo.</p>
        )}
        {entries.map((entry, index) => {
          if (entry.kind === "you") return <div key={index} class="agent-you">{entry.text}</div>;
          if (entry.kind === "said") return <div key={index} class="agent-said">{entry.text}</div>;
          if (entry.kind === "note") return <div key={index} class="agent-note">{entry.text}</div>;
          if (entry.kind === "step")
            return (
              <div key={entry.id} class={"agent-step " + entry.state}>
                <span class="agent-dot" aria-hidden="true" />
                <span class="agent-step-label">{entry.label}</span>
                {entry.note && <span class="agent-step-note">{entry.note}</span>}
              </div>
            );
          return <Ask key={entry.id} entry={entry} onAnswer={answer} />;
        })}
        {running && entries[entries.length - 1]?.kind === "you" && (
          <div class="agent-step running">
            <span class="agent-dot" aria-hidden="true" />
            <span class="agent-step-label">Thinking</span>
          </div>
        )}
      </div>

      {hasKey === false || editingKey ? (
        <KeyForm
          first={hasKey === false}
          onSaved={state => {
            setEngine(state);
            setEditingKey(false);
          }}
          onCancel={() => setEditingKey(false)}
        />
      ) : (
        <form
          class="agent-form"
          onSubmit={e => {
            e.preventDefault();
            send();
          }}
        >
          <textarea
            ref={input}
            rows={2}
            placeholder="Ask, or give it something to do"
            aria-label="Message to the agent"
            value={draft}
            onInput={e => setDraft((e.target as HTMLTextAreaElement).value)}
            onKeyDown={e => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
              if (e.key === "Escape" && !draft) onClose();
            }}
          />
          <div class="agent-controls">
            <div class="agent-efforts" role="group" aria-label="How much effort">
              {EFFORTS.map(([value, name]) => (
                <button type="button" key={value} class={effort === value ? "current" : ""} aria-pressed={effort === value} onClick={() => setEffort(value)}>
                  {name}
                </button>
              ))}
            </div>
            {running ? (
              <button type="button" class="agent-go" onClick={() => aer.agentStop(task.current)}>
                Stop
              </button>
            ) : (
              <button type="submit" class="agent-go" disabled={!draft.trim()}>
                Send
              </button>
            )}
          </div>
          <div class="agent-foot">
            <button type="button" class={"agent-check" + (confirm ? " on" : "")} role="switch" aria-checked={confirm} onClick={() => setConfirm(!confirm)}>
              <span class="agent-box" aria-hidden="true" />
              Ask before it buys, sends or deletes
            </button>
            <span class="agent-engine">
              <button type="button" class="agent-link" title="What the agent remembers between conversations: notes you can read, edit or delete" onClick={() => aer.agentMemory()}>
                Memory
              </button>
              {engine?.claudeCode && (
                <button
                  type="button"
                  class="agent-link"
                  title={engine.engine === "claude-code" ? "Running on your Claude Code. Switch to an API key" : "Running on your API key. Switch to Claude Code"}
                  disabled={running}
                  onClick={() => void aer.setAgentEngine(engine.engine === "claude-code" ? "key" : "claude-code").then(state => (setEngine(state), fresh()))}
                >
                  {engine.engine === "claude-code" ? "Claude Code" : "API key"}
                </button>
              )}
              {engine?.engine === "key" && (
                <button type="button" class="agent-link" onClick={() => setEditingKey(true)}>
                  {engine.claudeCode ? "Edit" : "Key"}
                </button>
              )}
            </span>
          </div>
        </form>
      )}
    </aside>
  );
}

function Ask({ entry, onAnswer }: { entry: Extract<Entry, { kind: "ask" }>; onAnswer: (id: string, value: string) => void }) {
  const [reply, setReply] = useState("");
  const open = entry.answer === undefined;
  return (
    <div class={"agent-ask" + (open ? "" : " answered")} role="group" aria-label={entry.ask === "confirm" ? "The agent asks to confirm" : "The agent asks"}>
      <span class="agent-ask-kind">{entry.ask === "confirm" ? "Wants to" : "Asks"}</span>
      <p>{entry.text}</p>
      {entry.ask === "confirm" ? (
        open ? (
          <div class="agent-ask-row">
            <button onClick={() => onAnswer(entry.id, "yes")}>Allow</button>
            <button onClick={() => onAnswer(entry.id, "no")}>Don't allow</button>
          </div>
        ) : (
          <span class="agent-ask-done">{entry.answer === "yes" ? "Allowed" : "Not allowed"}</span>
        )
      ) : open ? (
        <form
          class="agent-ask-row"
          onSubmit={e => {
            e.preventDefault();
            if (reply.trim()) onAnswer(entry.id, reply.trim());
          }}
        >
          <input aria-label="Your answer" placeholder="Your answer" value={reply} onInput={e => setReply((e.target as HTMLInputElement).value)} />
          <button type="submit">Reply</button>
        </form>
      ) : (
        <span class="agent-ask-done">{entry.answer}</span>
      )}
    </div>
  );
}

function KeyForm({ first, onSaved, onCancel }: { first: boolean; onSaved: (state: Engine) => void; onCancel: () => void }) {
  const [key, setKey] = useState("");
  return (
    <form
      class="agent-key"
      onSubmit={e => {
        e.preventDefault();
        void aer.setAgentKey(key).then(onSaved);
      }}
    >
      <p>{first ? "The agent runs on Claude. Install Claude Code and it will use that, or paste an Anthropic API key here; the key is kept encrypted on this computer and used only to talk to Claude." : "Replace the Anthropic API key, or save it empty to remove it."}</p>
      <input type="password" aria-label="Anthropic API key" placeholder="sk-ant-…" value={key} autoFocus onInput={e => setKey((e.target as HTMLInputElement).value)} />
      <div class="agent-ask-row">
        <button type="submit" disabled={first && !key.trim()}>
          Save
        </button>
        {!first && (
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
