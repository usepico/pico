import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Endpoint } from "@usepico/server/protocol";
import { homeKeys, type Launch } from "@usepico/ui-page/launch";

// Named by the string that keys the home in the device database, so "the same home" means what it did there.
export const partitionOf = (launch: Launch) =>
  launch._tag === "NoHome"
    ? "persist:no-home"
    : `persist:home-${createHash("sha256").update(homeKeys(launch)).digest("hex").slice(0, 32)}`;

const decodeEndpoint = Schema.decodeUnknownOption(Schema.fromJsonString(Endpoint));

// Where pico/server listens now, read on each call since it can change when pico restarts.
export const serverEndpoint = async (launch: Launch) => {
  if (launch._tag === "NoHome") return undefined;
  try {
    const endpoint = decodeEndpoint(await readFile(`${launch.serverDir}/server.json`, "utf8"));
    return Option.getOrUndefined(endpoint);
  } catch {
    return undefined;
  }
};

export const serverPort = async (launch: Launch) => (await serverEndpoint(launch))?.port;

// The origin of a frame that the page sandboxed. Its frame.html is served without the page's CSP.
const opaqueOrigin = "null";

// Whether a WebSocket may open. The page and any frame that shares its origin may reach only the port of its own
// pico/server. The rule leaves a sandboxed frame, which has an opaque origin, alone. A request with no frame
// origin, such as one from a worker or a destroyed frame, is judged as the page's.
export const mayOpenSocket = (
  url: string,
  frameOrigin: string | undefined,
  port: number | undefined,
) => {
  if (frameOrigin === opaqueOrigin) return true;
  const target = URL.parse(url);
  return (
    port !== undefined &&
    target !== null &&
    target.protocol === "ws:" &&
    target.hostname === "127.0.0.1" &&
    // URL.parse leaves the port of a URL that names the scheme's default empty.
    (target.port === "" ? 80 : Number(target.port)) === port
  );
};

// Whether the page itself, and not a sandboxed frame of it, opens a WebSocket to its own pico/server: the page has
// reached its pico.
export const reachesPico = (
  url: string,
  frameOrigin: string | undefined,
  port: number | undefined,
) => frameOrigin !== opaqueOrigin && mayOpenSocket(url, frameOrigin, port);
