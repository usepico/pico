import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// What one host says of its sessions, as the phone keeps it: a host is a stranger, so every text is cut and every number
// bounded before anything draws it.
export const Waiting = Schema.Struct({
  session: Schema.String,
  since: Schema.Finite,
  about: Schema.NullOr(Schema.String),
});
export type Waiting = typeof Waiting.Type;

export const Attention = Schema.Struct({
  running: Schema.Finite,
  waiting: Schema.Array(Waiting),
});
export type Attention = typeof Attention.Type;

export const MAX_WAITING = 100;
export const MAX_ABOUT = 200;
const MAX_RUNNING = 9999;
const MAX_SESSION = 200;
const MAX_TIME = 8.64e15;
// Text that is cut before it is split into characters, so that a host cannot make the phone segment megabytes.
const READ_AT_MOST = 16 * MAX_ABOUT;

// Controls, and the characters that reorder the text around them.
const UNWANTED = /[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]|\s+/gu;
const HAS_UNWANTED = /[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069\s]/u;

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export const aboutOf = (text: string): string | null => {
  const line = text.slice(0, READ_AT_MOST).replace(UNWANTED, " ").replace(/ {2,}/gu, " ").trim();
  let cut = "";
  let kept = 0;
  for (const { segment } of segmenter.segment(line)) {
    if (kept === MAX_ABOUT) break;
    cut += segment;
    kept += 1;
  }
  return cut === "" ? null : cut;
};

const bounded = (value: number, max: number) => Math.min(Math.max(Math.trunc(value), 0), max);

const WireAttention = Schema.Struct({ running: Schema.Finite, waiting: Schema.Array(Waiting) });

// The text of a session id that is safe to send back to its host and to keep as a key.
const sessionOf = (id: string) =>
  id.length > 0 && id.length <= MAX_SESSION && !HAS_UNWANTED.test(id);

// What a host sent, or null when it is not an attention value.
export const attentionOf = (value: unknown): Attention | null => {
  if (typeof value !== "object" || value === null) return null;
  const { running, waiting } = value as { running?: unknown; waiting?: unknown };
  if (!Array.isArray(waiting)) return null;
  const decoded = Schema.decodeUnknownOption(WireAttention)({
    running,
    waiting: waiting.slice(0, MAX_WAITING),
  });
  if (Option.isNone(decoded)) return null;
  return {
    running: bounded(decoded.value.running, MAX_RUNNING),
    waiting: decoded.value.waiting.flatMap(({ session, since, about }) =>
      sessionOf(session)
        ? [
            {
              session,
              since: bounded(since, MAX_TIME),
              about: about === null ? null : aboutOf(about),
            },
          ]
        : [],
    ),
  };
};
