import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Endpoint } from "@usepico/server/protocol";
import { homeKeys, type Launch } from "@usepico/ui-page/launch";

// Names the session partition of a home by the string that keys its layout and drafts in the device database, so
// two homes never share a partition and the app opened with no home has one no home can get.
export const partitionOf = (launch: Launch) =>
  launch._tag === "NoHome"
    ? "persist:no-home"
    : `persist:home-${createHash("sha256").update(homeKeys(launch)).digest("hex").slice(0, 32)}`;

const decodeEndpoint = Schema.decodeUnknownOption(Schema.fromJsonString(Endpoint));

// The port pico/server listens on now, read on each call since it changes when pico restarts.
export const serverPort = async (launch: Launch) => {
  if (launch._tag === "NoHome") return undefined;
  try {
    const endpoint = decodeEndpoint(await readFile(`${launch.serverDir}/server.json`, "utf8"));
    return Option.isSome(endpoint) ? endpoint.value.port : undefined;
  } catch {
    return undefined;
  }
};

// The origin of a frame that the page sandboxed, which the CSP's own rule still governs.
const opaqueOrigin = "null";

// Whether a WebSocket may open. The page and any frame that shares its origin may reach only the port of its own
// pico/server. A sandboxed frame has an opaque origin and keeps what the CSP allows. A request with no frame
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
    Number(target.port) === port
  );
};
