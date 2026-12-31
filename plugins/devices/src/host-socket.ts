import type * as Socket from "effect/socket/Socket";

// A websocket that Bun's server accepted, shaped as the websocket that accept takes. It is open when made.
export class HostSocket extends EventTarget implements Socket.WebSocketLike {
  readyState = 1;
  readonly #peer: Bun.ServerWebSocket<unknown>;

  constructor(peer: Bun.ServerWebSocket<unknown>) {
    super();
    this.#peer = peer;
  }

  // Bun drops what it cannot buffer and says so only in what send returns.
  send(data: string | Uint8Array<ArrayBuffer>) {
    if (this.#peer.send(data) === 0) throw new Error("the connection's send buffer is full");
  }

  close(code?: number, reason?: string) {
    if (this.readyState > 1) return;
    this.readyState = 2;
    this.#peer.close(code, reason);
  }

  // Ends the connection with no close frame, which the other end sees as code 1006.
  terminate() {
    this.readyState = 3;
    this.#peer.terminate();
  }

  receive(data: string | Uint8Array) {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }

  end(code: number, reason: string) {
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event("close"), { code, reason }));
  }
}
