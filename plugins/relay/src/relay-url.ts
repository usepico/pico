import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

const loopback = /^(?:localhost|127\.\d+\.\d+\.\d+|\[::1\])$/u;

const originOf = (text: string): string | undefined => {
  if (!URL.canParse(text)) return undefined;
  const { protocol, host, hostname, pathname, search, hash, username, password } = new URL(text);
  const safe = protocol === "wss:" || (protocol === "ws:" && loopback.test(hostname));
  const bare = pathname === "/" && [search, hash, username, password].every((part) => part === "");
  return safe && bare ? `${protocol}//${host}` : undefined;
};

// Over ws:// the daemon's route secret would cross the network in the clear.
export const RelayUrl = Schema.String.check(
  Schema.makeFilter(
    (text) =>
      originOf(text) !== undefined ||
      "Expected wss:// and a host, such as wss://relay.example, or ws:// and a host on this machine, such as ws://127.0.0.1:8787, with nothing after it",
  ),
).pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transform({
      decode: (text) => originOf(text) ?? text,
      encode: (origin) => origin,
    }),
  ),
);
