// What the board comparisons share: the two servers, raw requests and their answers.
import { spawn } from "node:child_process";
import { connect } from "node:net";
import { join, resolve } from "node:path";

export const ROOT = resolve(import.meta.dirname, "../../..");
/** The TypeScript nf: the one of this checkout, or the launcher of an installed package in `NF_TS_LAUNCHER`. */
export const BIN = process.env.NF_TS_LAUNCHER ?? join(ROOT, "packages/cli/bin/nf.js");

const children = [];
/** Starts a server on a port of its own and answers the port. */
export function start(command, args, { cwd, env }) {
  const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "inherit"] });
  children.push(child);
  return new Promise((found, reject) => {
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      out += chunk;
      const port = /http:\/\/localhost:(\d+)\//.exec(out)?.[1];
      if (port !== undefined) found(Number(port));
    });
    child.once("exit", () => reject(new Error(`the server ended: ${out}`)));
  });
}

/** Sends bytes and reads one answer; `status` 0 when the server closed without one. */
export function send(port, bytes, headOnly, timeout = 3_000) {
  return new Promise((done) => {
    const socket = connect(port, "127.0.0.1");
    let got = Buffer.alloc(0);
    const finish = (closed) => {
      const answer = parse(got, closed, headOnly);
      if (answer === null) return;
      socket.destroy();
      done(answer);
    };
    socket.setTimeout(timeout, () => {
      socket.destroy();
      done({ status: -1, headers: {}, body: Buffer.alloc(0) });
    });
    socket.on("data", (chunk) => {
      got = Buffer.concat([got, chunk]);
      finish(false);
    });
    socket.on("error", () => undefined);
    socket.on("close", () => finish(true));
    socket.write(bytes);
  });
}

function parse(got, closed, headOnly) {
  const none = { status: 0, headers: {}, body: Buffer.alloc(0) };
  const end = got.indexOf("\r\n\r\n");
  if (end < 0) return closed ? none : null;
  const [first, ...lines] = got.subarray(0, end).toString("latin1").split("\r\n");
  const headers = {};
  for (const line of lines) {
    const at = line.indexOf(":");
    const name = line.slice(0, at).toLowerCase();
    const value = line.slice(at + 1).trim();
    headers[name] = headers[name] === undefined ? value : `${headers[name]} & ${value}`;
  }
  const status = Number(first.split(" ")[1]);
  let body = got.subarray(end + 4);
  if (headOnly || status === 304 || status === 204) {
    // Wait a moment longer would hide a body that must not be there, so it is compared as it came.
    return { status, headers, body };
  }
  const length = headers["content-length"];
  if (length === undefined) {
    if (!closed) return null;
  } else if (body.length < Number(length)) {
    return closed ? { ...none, status: -2 } : null;
  } else {
    body = body.subarray(0, Number(length));
  }
  return { status, headers, body };
}

const CRLF = "\r\n";
/** A request with `{PORT}` and `{TOKEN}` where a server's own go. */
export function raw(method, path, headers = {}, text = "", options = {}) {
  const body = Buffer.from(text, "utf8").toString("latin1");
  const lines = [`${method} ${path} HTTP/1.1`];
  const all = { Host: "127.0.0.1:{PORT}", ...headers };
  for (const [name, value] of Object.entries(all)) {
    if (value === null) continue;
    for (const one of Array.isArray(value) ? value : [value]) lines.push(`${name}: ${one}`);
  }
  if (options.chunked) lines.push("Transfer-Encoding: chunked");
  else if (body !== "" || options.length) lines.push(`Content-Length: ${String(options.length ?? body.length)}`);
  const sent = options.chunked && body !== "" ? `${body.length.toString(16)}${CRLF}${body}${CRLF}0${CRLF}${CRLF}` : options.chunked ? `0${CRLF}${CRLF}` : body;
  return `${lines.join(CRLF)}${CRLF}${CRLF}${sent}`;
}

/** Ends what `start` started. */
export const stopAll = () =>
  Promise.all(
    children.splice(0).map((child) => new Promise((resume) => {
      if (child.exitCode !== null) return resume();
      child.once("exit", resume);
      child.kill();
    })),
  );
