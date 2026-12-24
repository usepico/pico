import type * as Socket from "effect/socket/Socket";

type Data = string | Uint8Array;
type End = "client" | "server";

const browserCodes = (code: number) => code === 1000 || (code >= 3000 && code <= 4999);

class PipeSocket extends EventTarget {
  readyState = 0;
  closedWith: number | undefined;
  readonly role: End;
  private readonly forward: (data: Data) => void;
  private readonly hangUp: () => void;

  constructor(role: End, forward: (data: Data) => void, hangUp: () => void) {
    super();
    this.role = role;
    this.forward = forward;
    this.hangUp = hangUp;
  }

  send(data: Data) {
    this.forward(data);
  }

  receive(data: Data) {
    if (this.readyState === 1) this.dispatchEvent(new MessageEvent("message", { data }));
  }

  open() {
    if (this.readyState !== 0) return;
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }

  close(code = 1000, reason = "") {
    if (this.role === "client" && !browserCodes(code))
      throw new DOMException(`${code} is not a code a browser accepts`, "InvalidAccessError");
    if (this.readyState >= 2) return;
    this.closedWith = code;
    this.drop(code, reason);
    this.hangUp();
  }

  drop(code: number, reason: string) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event("close"), { code, reason }));
  }
}

export interface PipeOptions {
  // What the relay forwards for the nth message an end sends, counting from 0.
  readonly alter?: (from: End, data: Data, index: number) => ReadonlyArray<Data>;
  // Delivers each message before the send returns, in place of a microtask later.
  readonly atOnce?: boolean;
}

// An in-memory relay between one client and one server, in place of the network. It opens both
// websockets once both ends have dialed, and forwards each message in a microtask of its own.
export const pipeRelay = ({
  alter = (_from, data) => [data],
  atOnce = false,
}: PipeOptions = {}) => {
  const sockets: Partial<Record<End, PipeSocket>> = {};
  const seen: Record<End, Array<Data>> = { client: [], server: [] };
  const headers: Array<unknown> = [];
  const urls: Array<string> = [];
  let held: Array<() => void> | undefined;

  const construct: Socket.WebSocketConstructor["Service"] = (url, options) => {
    urls.push(url);
    if (typeof options === "object" && !Array.isArray(options)) headers.push(options.headers);
    const role: End = new URL(url).searchParams.get("role") === "client" ? "client" : "server";
    const other: End = role === "client" ? "server" : "client";
    const socket = new PipeSocket(
      role,
      (data) => {
        const forwarded = alter(role, data, seen[role].length);
        seen[role].push(data);
        for (const each of forwarded) {
          const deliver = () => sockets[other]?.receive(each);
          if (held !== undefined) held.push(deliver);
          else if (atOnce) deliver();
          else queueMicrotask(deliver);
        }
      },
      () =>
        queueMicrotask(() =>
          sockets[other]?.drop(role === "client" ? 1001 : 1012, `the ${role} disconnected`),
        ),
    );
    sockets[role] = socket;
    if (sockets.client !== undefined && sockets.server !== undefined)
      queueMicrotask(() => {
        sockets.server?.open();
        sockets.client?.open();
      });
    return socket;
  };

  return {
    construct,
    seen,
    urls,
    headers,
    closedWith: (end: End) => sockets[end]?.closedWith,
    open: (end: End) => sockets[end]?.open(),
    hold: () => {
      held = [];
    },
    release: () => {
      const deliveries = held ?? [];
      held = undefined;
      for (const deliver of deliveries) deliver();
    },
  };
};
