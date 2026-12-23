// A stand-in for Claude that plays a fixed script over the real API's wire
// format, so the agent can be tested without an account or a network. A text
// comes in one piece, or in `pieces`, with `every` milliseconds between them.
import { createServer } from "node:http";

export function startClaude(script) {
  const seen = { requests: 0, results: [] };
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", chunk => (body += chunk));
    req.on("end", async () => {
      const asked = JSON.parse(body);
      seen.model = asked.model;
      seen.tools = (asked.tools ?? []).map(t => t.name);
      seen.system = String(asked.system);
      const last = asked.messages[asked.messages.length - 1];
      if (Array.isArray(last.content)) for (const block of last.content) if (block.type === "tool_result") seen.results.push(typeof block.content === "string" ? block.content : JSON.stringify(block.content));
      const shared = (String(asked.system).match(/shared with you: id ([A-Za-z0-9]+),/) ?? [])[1] ?? "none";
      const [blocks, stop] = script(shared)[Math.min(seen.requests++, script(shared).length - 1)];
      const events = [
        ["message_start", { message: { id: "msg_" + seen.requests, type: "message", role: "assistant", model: asked.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } }],
        ...blocks.flatMap((block, index) =>
          block.type === "text"
            ? [["content_block_start", { index, content_block: { type: "text", text: "" } }], ...(block.pieces ?? [block.text]).flatMap(text => [["content_block_delta", { index, delta: { type: "text_delta", text } }], ["pause", block.every]]), ["content_block_stop", { index }]]
            : [["content_block_start", { index, content_block: { type: "tool_use", id: block.id, name: block.name, input: {} } }], ["content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } }], ["content_block_stop", { index }]],
        ),
        ["message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 20 } }],
        ["message_stop", {}],
      ];
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const [type, data] of events) {
        if (type !== "pause") res.write("event: " + type + "\ndata: " + JSON.stringify({ type, ...data }) + "\n\n");
        else if (data) await new Promise(done => setTimeout(done, data));
      }
      res.end();
    });
  });
  return new Promise(done => server.listen(0, "127.0.0.1", () => done({ url: "http://127.0.0.1:" + server.address().port, seen, close: () => new Promise(r => server.close(r)) })));
}
