import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import type * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import { ActionFailed, Denied, Invalid, type Outcome, SessionId, Timeout } from "@pico/plugin-api";
import { handlers } from "@pico/protocol";
import { connect, messages, wire } from "../test/wire.ts";

const s1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");

const unused = (): Effect.Effect<Outcome> => Effect.die("the test calls no action");

interface Heard {
  readonly action: string;
  readonly input: Schema.Json;
  readonly options: { readonly session?: SessionId };
}

const tagged = (lines: ReadonlyArray<string>, tag: string) =>
  messages(lines).filter((message) => Reflect.get(Object(message), "_tag") === tag);

const reasons = [
  ActionFailed.failed("the toner sensor is unplugged"),
  new ActionFailed({
    reason: new Invalid({ message: "unknown action plugns_watch; closest: plugins_watch" }),
  }),
  new ActionFailed({ reason: new Denied({ message: "Clients may not watch the printer." }) }),
  new ActionFailed({ reason: new Timeout({ message: "the printer stopped answering" }) }),
];

describe("Subscribe over ndjson", () => {
  it.effect(
    "streams the daemon's items in order, handing it the Subscribe's action, input and session",
    () =>
      Effect.gen(function* () {
        const heard: Array<Heard> = [];
        const items = [
          { seq: 121, text: "Buy toner." },
          { seq: 125, text: "Call the shop." },
          null,
        ];
        const served = handlers({
          call: unused,
          subscribe: (action, input, options) =>
            Stream.fromEffect(Effect.sync(() => heard.push({ action, input, options }))).pipe(
              Stream.drain,
              Stream.concat(Stream.fromIterable(items)),
            ),
        });
        const { socket, lines } = yield* wire(served);
        const client = yield* connect(socket);
        const input = { after: 120, tags: ["office"], urgent: true };
        expect(
          yield* Stream.runCollect(client.Subscribe({ action: "notes_lines", input, session: s1 })),
        ).toStrictEqual(items);
        expect(
          yield* Stream.runCollect(client.Subscribe({ action: "plugins_watch", input: {} })),
        ).toStrictEqual(items);
        expect(heard).toStrictEqual([
          { action: "notes_lines", input, options: { session: s1 } },
          { action: "plugins_watch", input: {}, options: {} },
        ]);
        expect(
          tagged(lines.fromClient, "Request").map((request) =>
            Reflect.get(Object(request), "payload"),
          ),
        ).toStrictEqual([
          { action: "notes_lines", input, session: s1 },
          { action: "plugins_watch", input: {} },
        ]);
      }),
  );

  it.effect(
    "ends with the daemon's ActionFailed after the items before it, keeping each reason",
    () =>
      Effect.gen(function* () {
        const served = handlers({
          call: unused,
          subscribe: (action) =>
            Stream.make({ level: 40 }).pipe(
              Stream.concat(Stream.fail(reasons[Number(action)] ?? ActionFailed.failed(action))),
            ),
        });
        const { socket } = yield* wire(served);
        const client = yield* connect(socket);
        for (const [at, reason] of reasons.entries()) {
          const items: Array<Schema.Json> = [];
          const error = yield* Stream.runForEach(
            client.Subscribe({ action: String(at), input: {} }),
            (item) => Effect.sync(() => items.push(item)),
          ).pipe(Effect.flip);
          expect(items).toStrictEqual([{ level: 40 }]);
          expect(error).toBeInstanceOf(ActionFailed);
          expect(error).toStrictEqual(reason);
        }
      }),
  );

  it.effect(
    "ends with an interrupt, not a clean end, when the daemon's stream is interrupted",
    () =>
      Effect.gen(function* () {
        const served = handlers({
          call: unused,
          subscribe: () =>
            Stream.make({ level: 40 }).pipe(Stream.concat(Stream.fromEffect(Effect.interrupt))),
        });
        const { socket } = yield* wire(served);
        const client = yield* connect(socket);
        const exit = yield* Effect.exit(
          Stream.runCollect(client.Subscribe({ action: "plugins_watch", input: {} })),
        );
        expect(Exit.hasInterrupts(exit)).toBe(true);
      }),
  );

  it.effect(
    "refuses a Subscribe whose payload has a key it does not name, such as a timeout, before the daemon's subscribe runs",
    () =>
      Effect.gen(function* () {
        const heard: Array<string> = [];
        const served = handlers({
          call: unused,
          subscribe: (action) => Stream.fromEffect(Effect.sync(() => heard.push(action))),
        });
        const { socket, lines } = yield* wire(served);
        const writer = yield* socket.writer;
        const reader = yield* socket.reader;
        yield* writer.write(
          '{"_tag":"Request","id":"1","tag":"Subscribe","payload":{"action":"plugins_watch","input":{},"timeout":1500},"headers":[]}\n',
        );
        yield* reader.pull;
        const [reply] = messages(lines.fromDaemon);
        expect(reply).toMatchObject({ _tag: "Exit", requestId: "1", exit: { _tag: "Failure" } });
        expect(heard).toStrictEqual([]);
      }),
  );

  it.effect("stops the daemon's stream when the client interrupts its Subscribe", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const stopped = yield* Deferred.make<void>();
      const served = handlers({
        call: unused,
        subscribe: () =>
          Stream.fromEffect(Deferred.succeed(started, undefined)).pipe(
            Stream.as({ level: 40 }),
            Stream.concat(Stream.never),
            Stream.ensuring(Deferred.succeed(stopped, undefined)),
          ),
      });
      const { socket } = yield* wire(served);
      const client = yield* connect(socket);
      const fiber = yield* Effect.forkChild(
        Stream.runDrain(client.Subscribe({ action: "plugins_watch", input: {} })),
      );
      yield* Deferred.await(started);
      yield* Fiber.interrupt(fiber);
      expect(Exit.hasInterrupts(yield* Fiber.await(fiber))).toBe(true);
      yield* Deferred.await(stopped);
    }),
  );

  it.effect("stops the daemon's stream when the client's connection closes", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const stopped = yield* Deferred.make<void>();
      const served = handlers({
        call: unused,
        subscribe: () =>
          Stream.fromEffect(Deferred.succeed(started, undefined)).pipe(
            Stream.as({ level: 40 }),
            Stream.concat(Stream.never),
            Stream.ensuring(Deferred.succeed(stopped, undefined)),
          ),
      });
      const { socket } = yield* wire(served);
      const client = yield* connect(socket);
      const fiber = yield* Effect.forkChild(
        Stream.runDrain(client.Subscribe({ action: "plugins_watch", input: {} })),
      );
      yield* Deferred.await(started);
      const writer = yield* socket.writer;
      yield* writer.write(new Socket.CloseEvent(1000));
      yield* Deferred.await(stopped);
      expect(Exit.isFailure(yield* Fiber.await(fiber))).toBe(true);
    }),
  );

  it.effect(
    "pulls the daemon's next item only after the client acks the one before, so a slow client holds the daemon back",
    () =>
      Effect.gen(function* () {
        let fromClient: ReadonlyArray<string> = [];
        const acksAtPull: Array<number> = [];
        const served = handlers({
          call: unused,
          subscribe: () =>
            Stream.fromEffectRepeat(
              Effect.sync(() => {
                acksAtPull.push(tagged(fromClient, "Ack").length);
                return { n: acksAtPull.length };
              }),
            ),
        });
        const { socket, lines } = yield* wire(served);
        fromClient = lines.fromClient;
        const client = yield* connect(socket);
        const taken = yield* Stream.runCollect(
          Stream.take(
            client.Subscribe({ action: "notes_lines", input: {} }, { streamBufferSize: 1 }),
            5,
          ),
        );
        expect(taken).toStrictEqual([{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }, { n: 5 }]);
        expect(acksAtPull.every((acks, before) => acks >= before)).toBe(true);
        expect(acksAtPull.length).toBeLessThanOrEqual(7);
        expect(
          tagged(lines.fromDaemon, "Chunk").every(
            (chunk) => Reflect.get(Object(chunk), "values").length === 1,
          ),
        ).toBe(true);
      }),
  );
});
