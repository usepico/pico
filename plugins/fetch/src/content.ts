import * as Effect from "effect/Effect";
import * as Mime from "effect/http/Mime";
import * as Option from "effect/Option";
import { joined } from "./bytes.ts";
import type { Downloaded } from "./download.ts";

export type Kind = "html" | "json" | "text" | "bytes";

const textTypes = new Set([
  "application/javascript",
  "application/ecmascript",
  "application/x-javascript",
  "application/xml",
  "application/yaml",
  "application/x-yaml",
  "application/toml",
]);

const kindOf = (mediaType: string): Kind => {
  if (mediaType === "text/html" || mediaType === "application/xhtml+xml") return "html";
  if (mediaType === "application/json" || mediaType.endsWith("+json")) return "json";
  if (mediaType.startsWith("text/") || mediaType.endsWith("+xml") || textTypes.has(mediaType))
    return "text";
  return "bytes";
};

// Servers send these for files whose type they do not know.
const vagueTypes = new Set(["text/plain", "application/octet-stream"]);

const endingOf = (mediaType: string, { pathname }: URL) =>
  Option.match(vagueTypes.has(mediaType) ? Option.none() : Mime.getExtension(mediaType), {
    onSome: (extension) => `.${extension}`,
    onNone: () => /\.[a-z0-9]{1,16}$/iu.exec(pathname)?.[0] ?? "",
  });

const decoderOf = (label: string | undefined) => {
  if (label === undefined) return undefined;
  try {
    return new TextDecoder(label as Bun.Encoding);
  } catch {
    return undefined;
  }
};

const bomOf = ([a, b, c]: Uint8Array) => {
  if (a === 0xef && b === 0xbb && c === 0xbf) return "utf-8";
  if (a === 0xfe && b === 0xff) return "utf-16be";
  if (a === 0xff && b === 0xfe) return "utf-16le";
  return undefined;
};

const metaCharsetOf = (body: Uint8Array) =>
  /<meta[^>]+charset\s*=\s*["']?\s*([\w.:-]+)/iu.exec(
    new TextDecoder("windows-1252").decode(body.subarray(0, 1024)),
  )?.[1];

const slice = 1024 * 1024;

const inUtf8 = Effect.fnUntraced(function* (body: Uint8Array, decoder: TextDecoder) {
  const encoder = new TextEncoder();
  const parts: Array<Uint8Array> = [];
  for (let at = 0; at < body.length; at += slice) {
    const last = at + slice >= body.length;
    parts.push(encoder.encode(decoder.decode(body.subarray(at, at + slice), { stream: !last })));
    yield* Effect.yieldNow;
  }
  return joined(parts);
});

export const contentOf = Effect.fnUntraced(function* ({ url, contentType, body }: Downloaded) {
  const [type = "", ...parameters] = contentType.split(";");
  const mediaType = type.trim().toLowerCase();
  const kind = kindOf(mediaType);
  const ending = endingOf(mediaType, url);
  if (kind === "bytes") return { kind, ending, data: body };
  const charset = parameters
    .map((parameter) => /^\s*charset\s*=\s*"?([^"\s]+)/iu.exec(parameter)?.[1])
    .find((label) => label !== undefined);
  const decoder =
    decoderOf(bomOf(body)) ??
    decoderOf(charset) ??
    decoderOf(kind === "html" ? metaCharsetOf(body) : undefined) ??
    new TextDecoder();
  return { kind, ending, data: yield* inUtf8(body, decoder) };
});
