// Aer's MCP server: lets a coding agent see and drive what is open in Aer -
// web pages it opens, Aer's terminals, and other programs attached to a tab -
// through one set of tools. It speaks MCP over standard input and output and
// passes each request to the Aer that is running on this machine.
const fs = require("fs");
const readline = require("readline");

function connection() {
  if (process.env.AER_BROWSER && process.env.AER_TOKEN) return { address: process.env.AER_BROWSER, token: process.env.AER_TOKEN };
  try {
    return JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
  } catch {
    return null;
  }
}
async function aer(command, args) {
  const to = connection();
  if (!to) throw new Error("Aer is not running. Start Aer and try again.");
  let response;
  try {
    response = await fetch(to.address, { method: "POST", headers: { authorization: "Bearer " + to.token, "content-type": "application/json" }, body: JSON.stringify({ command, args }) });
  } catch {
    throw new Error("Aer is not running. Start Aer and try again.");
  }
  const answer = await response.json();
  if (answer.error) throw new Error(answer.error);
  return answer.result;
}

const id = { type: "string", description: "The id of a page, terminal or program, as given by aer_list or aer_open_page." };
const tool = (name, description, properties, required) => ({ name, description, inputSchema: { type: "object", properties, required: required ?? Object.keys(properties), additionalProperties: false } });
const TOOLS = [
  tool("aer_list", "List everything in Aer you can work with: web pages you opened, terminals, and other programs attached to a tab. Each has an id and a kind (page, terminal or app).", {}),
  tool(
    "aer_open_page",
    "Open a web address in a new background tab in Aer and wait for it to load. Returns the page's id. On a Mac the sites known to send video under protection (Netflix and the like) open in a protected tab by themselves, and say so with protected: true.",
    { url: { type: "string", description: "An address, or words to search for." }, protected: { type: "boolean", description: "Mac only: open it in a protected tab whatever its site, for a site whose video would not play otherwise." } },
    ["url"],
  ),
  tool("aer_read", "Read a page's visible text, or a terminal's recent output. For an attached program, use aer_screenshot instead.", { id }),
  tool("aer_screenshot", "Take a picture of a page, a terminal or an attached program. For a program, and for a page in a protected tab, positions in the picture are the positions aer_click expects. Video under protection is left out of every picture by the system: its place is black or empty.", { id }),
  tool("aer_click", "Click. On a page, give a CSS selector, or x and y in the page. On an attached program, give x and y as seen in its screenshot.", { id, selector: { type: "string", description: "Pages only: a CSS selector for the element to click." }, x: { type: "number" }, y: { type: "number" }, double: { type: "boolean", description: "Double-click." } }, ["id"]),
  tool("aer_type", "Type text. On a page, into the element matching selector, or wherever the cursor is if none is given. In a terminal, at the prompt (this does not press Enter; use aer_key). In an attached program, wherever its cursor is.", { id, text: { type: "string" }, selector: { type: "string", description: "Pages only: the field to fill." } }, ["id", "text"]),
  tool("aer_key", "Press a key or a combination, such as enter, tab, escape, backspace, up, ctrl+c, ctrl+shift+p.", { id, keys: { type: "string" } }),
  tool("aer_eval", "Pages only: run a JavaScript expression in the page and return its value.", { id, code: { type: "string" } }),
  tool("aer_navigate", "Pages only: send the page to another address and wait for it to load.", { id, url: { type: "string" } }),
  tool("aer_close", "Close a page you opened.", { id }),
  tool("aer_card", "Write a small frontend for a site, which Aer then shows in the sidebar beside that site's tabs: a word on the tab, a panel under it, buttons that work the page. Use it when the person asks for a card, a widget or to keep an eye on something in a site. Call it with action help first; that explains how a card is written. Then try the code on an open page until its report is right, and save it. Saving asks the person.", { action: { type: "string", enum: ["help", "show", "try", "save", "remove"] }, id: { type: "string", description: "A page at the site. Not needed for help." }, code: { type: "string", description: "The card, for try and save." } }, ["action"]),
];
// Only the Chromium build draws cards for sites, and says so where it leaves its address.
try {
  if (!JSON.parse(fs.readFileSync(process.argv[2], "utf8")).cards) throw new Error();
} catch {
  TOOLS.splice(
    TOOLS.findIndex(t => t.name === "aer_card"),
    1,
  );
}
// Started by Aer's own panel, there is a person there to ask.
const TASK = process.env.AER_TASK;
if (TASK) {
  TOOLS.push(
    tool("aer_confirm", "Ask the person to approve one specific action before you take it. Required before anything that spends money, sends or posts on their behalf, deletes or overwrites their data, or changes an account. Say exactly what will happen. Answers approved or declined.", { action: { type: "string" } }),
    tool("aer_ask", "Ask the person a question when you cannot go on without their answer.", { question: { type: "string" } }),
    tool("aer_remember", "Keep a short note for future conversations, or change or remove one. Use it when the person tells you something lasting about themselves or how they want things done, or asks you to remember or forget something. Never keep passwords, card numbers or other secrets. Writing to an existing name replaces that note; empty text removes it.", { name: { type: "string", description: "A short name in plain words, such as travel-preferences." }, text: { type: "string", description: "The note, in markdown. Empty to remove it." } }),
  );
}
const INSTRUCTIONS =
  "These tools drive Aer, the browser this machine's user works in. You can open web pages and act on them, read and type into Aer's terminal tabs, and see and operate other programs the user has attached to an Aer tab. You can only reach pages you opened yourself; the user's own tabs are out of reach, and so is any program they have not attached. Clicking or typing in an attached program briefly uses the real mouse and keyboard. On a Mac a page marked protected: true is drawn by the Mac's own web engine so that video under protection plays there: the same tools work in it, what the user is signed in to there is kept apart from their other tabs, and whether such a video plays is to be asked of the video with aer_eval, not judged from a picture.";

const send = message => process.stdout.write(JSON.stringify(message) + "\n");
async function handle(message) {
  const { id: requestId, method, params } = message;
  const reply = result => requestId !== undefined && send({ jsonrpc: "2.0", id: requestId, result });
  if (method === "initialize") return reply({ protocolVersion: (params && params.protocolVersion) || "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "aer", version: "0.0.1" }, instructions: INSTRUCTIONS });
  if (method === "ping") return reply({});
  if (method === "tools/list") return reply({ tools: TOOLS });
  if (method === "tools/call") {
    try {
      const result = await aer(params.name, TASK ? { ...(params.arguments || {}), task: TASK } : params.arguments || {});
      if (result && result.png) return reply({ content: [{ type: "image", data: result.png, mimeType: "image/png" }, ...(result.note ? [{ type: "text", text: result.note }] : [])] });
      return reply({ content: [{ type: "text", text: typeof result === "string" ? result : JSON.stringify(result, null, 2) }] });
    } catch (error) {
      return reply({ content: [{ type: "text", text: error.message }], isError: true });
    }
  }
  if (requestId !== undefined && !String(method).startsWith("notifications/")) send({ jsonrpc: "2.0", id: requestId, error: { code: -32601, message: "Method not found: " + method } });
}
readline.createInterface({ input: process.stdin }).on("line", line => {
  if (!line.trim()) return;
  try {
    handle(JSON.parse(line));
  } catch {
    // Not a message; nothing to answer.
  }
});
