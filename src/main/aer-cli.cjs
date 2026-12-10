// The `aer` command, for agents working in one of Aer's terminals: a way to
// open pages in the browser they are running inside, read them, and act on
// them. It can only touch tabs it opened itself.
const HELP = `aer: drive the Aer browser from this terminal

  aer open <url>                 open a page in a new background tab; prints its tab id
  aer tabs                       list the tabs opened this way
  aer text <tab>                 the page's visible text
  aer shot <tab> <file.png>      save a picture of the page
  aer click <tab> <selector>     click the first element matching a CSS selector
  aer type <tab> <selector> <text>   put text into a field
  aer eval <tab> <javascript>    run an expression in the page and print the result
  aer go <tab> <url>             send the tab to another address
  aer close <tab>                close the tab

Only tabs opened with "aer open" can be read or driven; your other tabs are out of reach.`;

const [, , command, ...rest] = process.argv;
const shape = {
  open: ["url"], tabs: [], text: ["tab"], shot: ["tab", "file"], click: ["tab", "selector"],
  type: ["tab", "selector", "text"], eval: ["tab", "code"], go: ["tab", "url"], close: ["tab"],
};
if (!command || command === "help" || !shape[command]) {
  console.log(HELP);
  process.exit(command && command !== "help" ? 1 : 0);
}
if (!process.env.AER_BROWSER || !process.env.AER_TOKEN) {
  console.error("aer: this only works in a terminal tab inside Aer.");
  process.exit(1);
}
const names = shape[command];
const args = {};
names.forEach((name, index) => (args[name] = index === names.length - 1 ? rest.slice(index).join(" ") : rest[index]));
if (names.some(name => !args[name])) {
  console.error("aer " + command + " needs: " + names.map(n => "<" + n + ">").join(" "));
  process.exit(1);
}
if (args.file) args.file = require("path").resolve(args.file);
fetch(process.env.AER_BROWSER, { method: "POST", headers: { authorization: "Bearer " + process.env.AER_TOKEN, "content-type": "application/json" }, body: JSON.stringify({ command, args }) })
  .then(response => response.json())
  .then(answer => {
    if (answer.error) {
      console.error("aer: " + answer.error);
      process.exit(1);
    }
    console.log(typeof answer.result === "string" ? answer.result : JSON.stringify(answer.result, null, 2));
  })
  .catch(error => {
    console.error("aer: could not reach the browser (" + error.message + ")");
    process.exit(1);
  });
