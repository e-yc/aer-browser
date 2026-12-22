// Conversations with an AI service, watched the way Aer watches an agent in a
// terminal: whether it is working and for how long, what it last said, and a
// box to answer in.
import type { Report, Site } from "./types";
import { $$, at, button, cut, press, prose, shown, until, write, writtenIn } from "./kit";

type Chat = { name: string; hosts: string[]; path?: RegExp; stop?: string; said: string; box: string; send?: string };
const CHATS: Chat[] = [
  { name: "ChatGPT", hosts: ["chatgpt.com"], stop: '[data-testid="stop-button"]', said: '[data-message-author-role="assistant"], [data-message-role="assistant"] [data-assistant-markdown]', box: "#prompt-textarea, form textarea, textarea", send: '[data-testid="send-button"], #composer-submit-button' },
  { name: "Claude", hosts: ["claude.ai"], stop: '[data-is-streaming="true"]', said: "[data-is-streaming], .font-claude-response, .font-claude-message", box: '[data-testid="chat-input"], div.ProseMirror[contenteditable="true"]' },
  { name: "Gemini", hosts: ["gemini.google.com"], said: "model-response message-content, message-content", box: '[data-test-id="prompt-input"], rich-textarea [contenteditable="true"]' },
  { name: "AI Studio", hosts: ["aistudio.google.com"], said: '[data-turn-role="Model"], ms-chat-turn .model', box: "ms-prompt-box textarea, ms-autosize-textarea textarea, textarea" },
  { name: "Duck.ai", hosts: ["duck.ai", "duckduckgo.com"], path: /^\/chat|[?&](ia=chat|duckai=1)|^\/$/, said: '[data-testid*="assistant"]', box: 'textarea[name="user-prompt"]' },
  { name: "Copilot", hosts: ["copilot.com", "copilot.microsoft.com", "m365.cloud.microsoft", "copilot.cloud.microsoft"], said: '[data-content="ai-message"], [data-testid="copilot-message-div"]', box: "#userInput, #m365-chat-editor-target-element, textarea" },
  { name: "Perplexity", hosts: ["perplexity.ai"], stop: '[data-testid="stop-generating-response-button"]', said: '[id^="markdown-content"], .prose', box: "#ask-input, textarea" },
  { name: "Grok", hosts: ["grok.com"], said: ".response-content-markdown, .message-bubble", box: 'div.ProseMirror[contenteditable="true"], textarea' },
  { name: "Grok", hosts: ["x.com"], path: /^\/i\/grok/, said: '[data-testid="primaryColumn"] div[dir="ltr"]', box: "textarea" },
  { name: "DeepSeek", hosts: ["chat.deepseek.com"], said: ".ds-markdown", box: "textarea" },
  { name: "Le Chat", hosts: ["chat.mistral.ai"], said: '[data-message-author-role="assistant"]', box: 'div.ProseMirror[contenteditable="true"], textarea' },
  { name: "Meta AI", hosts: ["meta.ai"], said: '[data-testid="assistant-message"], [data-message-type="assistant"]', box: 'textarea, [contenteditable="true"]' },
  { name: "Poe", hosts: ["poe.com"], said: '[class*="Message_leftSideMessageBubble"], [class*="Message_bot"]', box: "textarea" },
  { name: "Kimi", hosts: ["kimi.com", "kimi.ai"], said: ".segment-assistant .markdown", box: '[contenteditable="true"]' },
  { name: "Qwen", hosts: ["chat.qwen.ai"], said: ".response-message-content, .qwen-markdown", box: "textarea" },
];

const STOP = /^(stop|cancel)( (generating|generation|response|responding|answering|streaming|research|thinking|run|reply|task|chat response))?$/i;
const SEND = /^(send|submit|ask)( (message|prompt|question|a message))?$/i;
const UNDER = /^(copy( response| message| answer)?|good response|bad response|regenerate|retry|read aloud)$/i;

// Services rename the parts of their pages without notice. The buttons under an
// answer keep their names, so failing all else the answer is what they stand under.
function besideButtons(): HTMLElement | null {
  let around = $$("button").findLast(b => UNDER.test(b.getAttribute("aria-label") ?? "") && shown(b))?.parentElement ?? null;
  for (let i = 0; around && i < 6; i++, around = around.parentElement) if (prose(around).length > 1) return around;
  return null;
}

// A conversation is known by its address, so its clock starts again with another one.
let working = { of: "", since: 0 };

function frontend(chat: Chat): Site {
  const stop = () => (chat.stop && $$(chat.stop).find(shown)) || button(STOP);
  return {
    name: chat.name,
    at: url => at(...chat.hosts)(url) && (!chat.path || chat.path.test(url.pathname + url.search)),
    read(): Report | null {
      const box = $$(chat.box).find(shown);
      const last = $$(chat.said).findLast(e => e.textContent?.trim()) ?? besideButtons();
      const busy = !!stop();
      // A page with nothing asked yet, or that wants a sign-in, is only a page.
      if (!last && !busy) return null;
      if (busy && working.of !== location.pathname) working = { of: location.pathname, since: Date.now() };
      if (!busy) working = { of: "", since: 0 };
      const text = prose(last);
      return {
        site: chat.name,
        ...(busy ? { state: "busy" as const, since: working.since } : {}),
        // At work, the newest words; finished, the answer from its beginning.
        said: busy ? (text.length > 220 ? "…" + text.slice(-219).replace(/^\S*\s/, "") : text) : cut(text, 420),
        ...(busy ? { acts: [{ id: "stop", name: "Stop" }] } : box ? { reply: "Reply" } : {}),
      };
    },
    acts: {
      stop: () => press(button(STOP) ?? (stop() || null)),
      async reply(text) {
        // Some would drop it, and some keep it in their box without a word.
        if (stop()) throw new Error("It is still answering");
        const box = $$(chat.box).find(shown) ?? null;
        const begun = writtenIn(box);
        // These words may be there from a try that did not get as far as sending.
        if (begun && begun !== text.replace(/\s+/g, " ").trim()) throw new Error("Something is begun in the page's own box. Send or clear that first");
        await write(box, text);
        const send = await until(() => {
          const found = (chat.send && $$(chat.send).find(shown)) || button(SEND);
          return found && !(found as HTMLButtonElement).disabled && found.getAttribute("aria-disabled") !== "true" ? found : null;
        }, 2500);
        if (send) return press(send);
        // Where there is no button to be found, Enter sends.
        box!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true, cancelable: true } as KeyboardEventInit));
      },
    },
  };
}

export const chats = CHATS.map(frontend);
