// The bridge for Aer's own pages (a terminal, a review) in the Chromium build.
// What they need lives in Aer's host program, which reaches the page over the
// browser's debugging channel and installs window.aerHost; until it has, calls
// wait in a queue.
(() => {
  const data = new Set();
  const exit = new Set();
  const queue = [];
  const waiting = new Map();
  let next = 1;
  const post = (id, channel, payload) => {
    const message = JSON.stringify({ id, channel, payload: payload === undefined ? null : payload });
    if (window.aerHost) window.aerHost(message);
    else queue.push(message);
  };
  const wait = setInterval(() => {
    if (!window.aerHost) return;
    clearInterval(wait);
    for (const message of queue.splice(0)) window.aerHost(message);
  }, 40);
  const invoke = channel =>
    new Promise(done => {
      const id = next++;
      waiting.set(id, done);
      post(id, channel);
    });
  window.aerPageReply = (id, value) => {
    waiting.get(id)?.(value);
    waiting.delete(id);
  };
  window.aerTermIn = (kind, text) => {
    for (const handler of kind === "data" ? data : exit) handler(text);
  };
  window.aerTerm = {
    start: (cols, rows) => post(0, "term:start", { cols, rows }),
    write: text => post(0, "term:write", text),
    resize: (cols, rows) => post(0, "term:resize", { cols, rows }),
    onData: handler => data.add(handler),
    onExit: handler => exit.add(handler),
    bell: () => post(0, "term:bell"),
  };
  window.aerDiff = { get: () => invoke("diff:get") };
})();
