import type * as Socket from "effect/socket/Socket";

// A websocket that a Bun server accepted, shaped as the websocket accept takes. It is open when made.
export class HostSocket extends EventTarget implements Socket.WebSocketLike {
  readyState = 1;
  readonly #peer: Bun.ServerWebSocket<unknown>;

  constructor(peer: Bun.ServerWebSocket<unknown>) {
    super();
    this.#peer = peer;
  }

  send(data: string | Uint8Array<ArrayBuffer>) {
    this.#peer.send(data);
  }

  close(code?: number, reason?: string) {
    this.#peer.close(code, reason);
  }

  receive(data: string | Uint8Array) {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }

  end(code: number, reason: string) {
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event("close"), { code, reason }));
  }
}
