import type * as Socket from "effect/socket/Socket";
import type { OpenSocket } from "@usepico/mobile/app";

export type Step = "error" | { readonly close: string };

// The close reason React Native's WebSocket gave on an iOS 18.3 simulator for a free port.
export const refused = { close: "The operation couldn’t be completed. Connection refused" };

// A websocket that never opens, and fires the given events in order once it is listened to.
export const failing =
  (...steps: ReadonlyArray<Step>): OpenSocket =>
  () => {
    const events = new EventTarget();
    let readyState = 0;
    void Promise.resolve().then(() => {
      for (const step of steps)
        if (step === "error") events.dispatchEvent(new Event("error"));
        else {
          readyState = 3;
          events.dispatchEvent(
            Object.assign(new Event("close"), { code: 1006, reason: step.close }),
          );
        }
    });
    const socket: Socket.WebSocketLike = {
      get readyState() {
        return readyState;
      },
      addEventListener: (type, listener, options) =>
        events.addEventListener(type, listener, options),
      removeEventListener: (type, listener) => events.removeEventListener(type, listener),
      close: () => undefined,
      send: () => undefined,
    };
    return socket;
  };
