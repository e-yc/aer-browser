// A small web of our own: made-up pages under the names of the real sites that
// Aer has cards for. The browser is told that every name leads here, so
// nothing leaves the machine, and a page says exactly what a test needs it to.
import { createServer } from "node:https";
import { generateKeyPairSync, sign } from "node:crypto";

// The names are known to be spoken over TLS only, so there has to be a
// certificate. One that signs itself will do, as the browser is told not to mind.
function certificate() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const der = (tag, ...parts) => {
    const body = Buffer.concat(parts);
    const { length } = body;
    return Buffer.concat([Buffer.from([tag, ...(length < 128 ? [length] : length < 256 ? [0x81, length] : [0x82, length >> 8, length & 255])]), body]);
  };
  const algorithm = der(0x30, Buffer.from("06082a8648ce3d040302", "hex")); // ECDSA with SHA-256
  const name = der(0x30, der(0x31, der(0x30, Buffer.from("0603550403", "hex"), der(0x0c, Buffer.from("Aer test")))));
  const day = days => der(0x17, Buffer.from(new Date(Date.now() + days * 86400000).toISOString().replace(/^..|[-:T]|\.\d+/g, "")));
  const body = der(0x30, der(0x02, Buffer.from([1])), algorithm, name, der(0x30, day(-1), day(30)), name, publicKey.export({ type: "spki", format: "der" }));
  const whole = der(0x30, body, algorithm, der(0x03, Buffer.from([0]), sign("sha256", body, privateKey)));
  return { key: privateKey.export({ type: "pkcs8", format: "pem" }), cert: `-----BEGIN CERTIFICATE-----\n${whole.toString("base64").replace(/.{64}/g, "$&\n")}\n-----END CERTIFICATE-----\n` };
}

export const page = (title, body, head = "") => `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title}</title>${head}<body>${body}</body></html>`;

/** `site(host, answer)` says what a host gives for an address: a page, or { type, body, status }, or nothing for a 404, or a promise of any of these. */
export async function startWeb() {
  const hosts = new Map();
  const asked = [];
  const server = createServer(certificate(), async (request, response) => {
    const url = new URL(request.url, "https://" + request.headers.host);
    asked.push(url.href);
    const got = (await hosts.get(url.hostname.replace(/^www\./, ""))?.(url, request)) ?? (url.pathname === "/robots.txt" ? { type: "text/plain", body: "User-agent: *" } : null);
    const { type = "text/html; charset=utf-8", status = 200, body = "", headers = {} } = typeof got === "string" ? { body: got } : (got ?? { status: 404, body: "nothing here" });
    response.writeHead(status, { "content-type": type, "cache-control": "no-store", ...headers }).end(body);
  });
  let cut = false;
  server.prependListener("connection", socket => cut && socket.destroy());
  await new Promise(ready => server.listen(0, "127.0.0.1", ready));
  const { port } = server.address();
  return {
    port,
    asked,
    site: (host, answer) => hosts.set(host, answer),
    // The shell of the stand-in engine is served from this machine by its number, and stays where it is.
    flags: [`--host-resolver-rules=MAP * 127.0.0.1:${port}, EXCLUDE 127.0.0.1, EXCLUDE localhost`, "--ignore-certificate-errors"],
    /** As if the cable were pulled out, or put back in. */
    cut(now) {
      cut = now;
      if (now) server.closeAllConnections();
    },
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}
