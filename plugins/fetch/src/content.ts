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

const charsetIn = (parameters: string) =>
  /(?:^|;)\s*charset\s*=\s*["']?([^"';\s]+)/iu.exec(parameters)?.[1];

// What reads as ASCII is not in UTF-16, whatever it declares.
const declaredDecoderOf = (label: string | undefined) => {
  const decoder = decoderOf(label);
  return decoder?.encoding.startsWith("utf-16") ? new TextDecoder() : decoder;
};

const metaDecoderOf = (start: string) => {
  let decoder: TextDecoder | undefined;
  new HTMLRewriter()
    .on("meta", {
      element: (meta) => {
        const type =
          meta.getAttribute("http-equiv")?.toLowerCase() === "content-type"
            ? charsetIn(meta.getAttribute("content") ?? "")
            : undefined;
        decoder ??= declaredDecoderOf(meta.getAttribute("charset") ?? type);
      },
    })
    .transform(start);
  return decoder;
};

const xmlDecoderOf = (start: string) =>
  declaredDecoderOf(/^<\?xml[^>]*\sencoding\s*=\s*["']([^"']+)/u.exec(start)?.[1]);

const textControls = new Set([0x09, 0x0a, 0x0c, 0x0d, 0x1b]);

// What browsers check of text/plain, which servers send for files whose type they do not know.
const isBinary = (body: Uint8Array) =>
  body.subarray(0, 1445).some((byte) => byte < 0x20 && !textControls.has(byte));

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
  const mediaType = contentType.replace(/;.*/su, "").trim().toLowerCase();
  const kind = kindOf(mediaType);
  const ending = endingOf(mediaType, url);
  if (kind === "bytes") return { kind, ending, data: body };
  const start = new TextDecoder("windows-1252").decode(body.subarray(0, 1024));
  const decoder =
    decoderOf(bomOf(body)) ??
    decoderOf(charsetIn(contentType)) ??
    (kind === "html" ? metaDecoderOf(start) : undefined) ??
    xmlDecoderOf(start) ??
    new TextDecoder();
  if (mediaType === "text/plain" && !decoder.encoding.startsWith("utf-16") && isBinary(body))
    return { kind: "bytes" as const, ending, data: body };
  return { kind, ending, data: yield* inUtf8(body, decoder) };
});
