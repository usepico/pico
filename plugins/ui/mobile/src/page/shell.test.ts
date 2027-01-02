// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { settled } from "../../test/document.ts";
import { installNative } from "../../test/native.ts";

let bar: boolean | undefined = true;
const taken: Array<{ session: string } | undefined> = [];
const native = installNative(
  { Shell: ["atRoot", "addListener", "takeSession"] },
  (_plugin, method) => {
    if (method === "takeSession") return taken.shift();
    if (method !== "atRoot") return undefined;
    if (bar === undefined) throw new Error("not implemented");
    return { bar };
  },
);
const { nativeShell } = await import("@usepico/ui-mobile/shell-native");

it.effect(
  "asks the app whether it has a bar, and takes an app that fails the call for one without",
  () =>
    Effect.gen(function* () {
      bar = true;
      expect(yield* nativeShell.pages.atRoot(true)).toBe(true);
      expect(native.calls.at(-1)).toMatchObject({
        plugin: "Shell",
        method: "atRoot",
        options: { root: true },
      });
      bar = false;
      expect(yield* nativeShell.pages.atRoot(false)).toBe(false);
      bar = undefined;
      expect(yield* Effect.flip(nativeShell.pages.atRoot(true))).toContain("not implemented");
    }),
);

it.effect(
  "hears the name the app tells it, with the number of sessions that wait on the user's other hosts",
  () =>
    Effect.gen(function* () {
      const heard = yield* Effect.forkChild(Stream.runHead(nativeShell.host));
      yield* settled(() => native.heard("Shell", "host"));
      native.tell("Shell", "host", { name: "Trainer", hostId: "h", othersNeedYou: 3 });
      expect(yield* Fiber.join(heard)).toStrictEqual(
        Option.some({ name: "Trainer", hostId: "h", othersNeedYou: 3 }),
      );
    }),
);

it.effect(
  "takes the session the app holds when it is told of one and when it starts to listen, and hears nothing of a moot request",
  () =>
    Effect.gen(function* () {
      taken.push({ session: "01KDVDNA006WS0A7AS7VS1T4T1" });
      const opened = yield* Effect.forkChild(
        Stream.runCollect(Stream.take(nativeShell.openSession, 2)),
      );
      yield* settled(() => native.heard("Shell", "openSession"));
      // The start-up ask took the first; the event carries no session, and the answer to the next ask is the second.
      taken.push({ session: "01KDVDNA006WS0A7AS7VS1T4T2" });
      native.tell("Shell", "openSession");
      expect(Array.from(yield* Fiber.join(opened))).toStrictEqual([
        "01KDVDNA006WS0A7AS7VS1T4T1",
        "01KDVDNA006WS0A7AS7VS1T4T2",
      ]);
      // A moot request answers nothing, and the page opens nothing.
      taken.push(undefined, { session: "01KDVDNA006WS0A7AS7VS1T4T3" });
      const later = yield* Effect.forkChild(Stream.runHead(nativeShell.openSession));
      yield* settled(() => taken.length === 1);
      native.tell("Shell", "openSession");
      expect(yield* Fiber.join(later)).toStrictEqual(Option.some("01KDVDNA006WS0A7AS7VS1T4T3"));
    }),
);
