import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { type Client as Renderer, disconnected } from "@usepico/renderer";
import type { Client } from "@usepico/server/protocol";
import type { Outcome } from "@usepico/ui-api";

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

export const sha256 = async (text: string) =>
  hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

// The renderer's view of a pico/server client. lost hears each time the connection is gone.
export const rendererClient = (client: Client, lost: (problem: string) => void): Renderer => ({
  call: (call) =>
    Effect.runPromise(
      client.call(call.action, call.input).pipe(
        Effect.map((outcome): Outcome =>
          outcome._tag === "Success"
            ? outcome
            : { _tag: "Failure", error: { code: outcome.code, message: outcome.message } },
        ),
        Effect.catchTag("Disconnected", (error) =>
          Effect.sync((): Outcome => {
            lost(error.message);
            return { _tag: "Failure", error: { code: disconnected, message: error.message } };
          }),
        ),
      ),
    ),
  subscribe: (call, to) => {
    const fiber = Effect.runFork(
      Effect.scoped(
        Effect.flatMap(client.subscribe(call.action, call.input), (items) =>
          Stream.runForEach(items, (item) => Effect.sync(() => to.item(item))),
        ),
      ).pipe(
        Effect.matchEffect({
          onSuccess: () => Effect.sync(() => to.end(`${call.action} ended its stream`)),
          onFailure: (error) =>
            Effect.sync(() => {
              if (error._tag === "Disconnected") lost(error.message);
              to.end(error.message);
            }),
        }),
      ),
    );
    return () => {
      Effect.runFork(Fiber.interrupt(fiber));
    };
  },
  sha256,
});
