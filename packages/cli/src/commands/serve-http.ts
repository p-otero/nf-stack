import type { IncomingMessage, ServerResponse } from "node:http";
import { gzipSync } from "node:zlib";

const json = (value: unknown): string => JSON.stringify(value);

const acceptsGzip = (req: IncomingMessage): boolean => {
  const header = req.headers["accept-encoding"];
  if (typeof header !== "string") return false;
  return header.split(",").some((part) => {
    const [coding = "", ...parameters] = part.trim().toLowerCase().split(";");
    if (coding !== "gzip" && coding !== "x-gzip") return false;
    return !parameters.some((parameter) => /^\s*q\s*=\s*0(?:\.0*)?\s*$/.test(parameter));
  });
};

const send = (
  res: ServerResponse,
  status: number,
  body: string | Buffer,
  headers: Record<string, string>,
): void => {
  res.writeHead(status, { "Content-Length": Buffer.byteLength(body), ...headers });
  res.end(body);
};

const sendJson = (
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  value: unknown,
  headers: Record<string, string> = {},
): void => {
  const common = {
    "Content-Type": "application/json; charset=utf-8",
    Vary: "Accept-Encoding",
    ...headers,
  };
  const body = json(value);
  if (!acceptsGzip(req)) return send(res, status, body, common);
  send(res, status, gzipSync(body), { ...common, "Content-Encoding": "gzip" });
};

const notModified = (res: ServerResponse, etag: string): void => {
  res.writeHead(304, { ETag: etag });
  res.end();
};

const ifNoneMatch = (req: IncomingMessage, etag: string): boolean => {
  const header = req.headers["if-none-match"];
  return header === etag || header === "*";
};

export { acceptsGzip, ifNoneMatch, json, notModified, send, sendJson };
