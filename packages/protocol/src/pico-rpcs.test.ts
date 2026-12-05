import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import type * as Schema from "effect/Schema";
import { type CallOptions, type Outcome, SessionId } from "@pico/plugin-api";
import { handlers } from "@pico/protocol";
import { connect, messages, wire } from "../test/wire.ts";

const s1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");

interface Heard {
  readonly action: string;
  readonly input: Schema.Json;
  readonly options: CallOptions & { readonly session?: SessionId };
}

const answering = (answer: (action: string) => Outcome) => {
  const heard: Array<Heard> = [];
  const served = handlers({
    call: (action, input, options) =>
      Effect.sync(() => {
        heard.push({ action, input, options });
        return answer(action);
      }),
    subscribe: () => Stream.empty,
  });
  return { heard, served };
};

const requests = (lines: ReadonlyArray<string>) =>
  messages(lines).filter(
    (message) =>
      typeof message === "object" && message !== null && Reflect.get(message, "_tag") === "Request",
  );

const added: Outcome = { _tag: "Success", output: { count: 1 } };

const outcomes: ReadonlyArray<Outcome> = [
  { _tag: "Success", output: { notes: ["Buy toner."], count: 1, full: false, last: null } },
  { _tag: "Failure", code: "failed", message: "the printer is offline" },
  {
    _tag: "Failure",
    code: "invalid",
    message: "unknown action plugns_list; closest: plugins_list",
  },
  { _tag: "Failure", code: "denied", message: "Clients may not print." },
  {
    _tag: "Failure",
    code: "timeout",
    message: "notes_print ran longer than 1s; it may or may not have taken effect",
  },
  { _tag: "Failure", code: "interrupted", message: "notes_print was interrupted" },
];

describe("PicoRpcs over ndjson", () => {
  it.effect(
    "answers Initialize with the daemon's protocol version, 2, whatever the client sent",
    () =>
      Effect.gen(function* () {
        const { served } = answering(() => added);
        const { socket } = yield* wire(served);
        const client = yield* connect(socket);
        expect(yield* client.Initialize({ protocolVersion: 99 })).toStrictEqual({
          protocolVersion: 2,
        });
        expect(yield* client.Initialize({ protocolVersion: 1 })).toStrictEqual({
          protocolVersion: 2,
        });
      }),
  );

  it.effect(
    "hands a Call's action, input, session and timeout to the daemon's call, the timeout as whole milliseconds on the wire",
    () =>
      Effect.gen(function* () {
        const { heard, served } = answering(() => added);
        const { socket, lines } = yield* wire(served);
        const client = yield* connect(socket);
        const input = { text: "Buy toner.", tags: ["office"], urgent: true, due: null };
        expect(
          yield* client.Call({
            action: "notes_add",
            input,
            session: s1,
            timeout: Duration.seconds(90),
          }),
        ).toStrictEqual(added);
        expect(yield* client.Call({ action: "notes_list", input: {} })).toStrictEqual(added);
        expect(
          heard.map(({ action, input, options }) => ({
            action,
            input,
            session: options.session,
            timeout: options.timeout === undefined ? undefined : Duration.toMillis(options.timeout),
          })),
        ).toStrictEqual([
          { action: "notes_add", input, session: s1, timeout: 90000 },
          { action: "notes_list", input: {}, session: undefined, timeout: undefined },
        ]);
        expect(heard[1]?.options).toStrictEqual({});
        expect(
          requests(lines.fromClient).map((request) => Reflect.get(Object(request), "payload")),
        ).toStrictEqual([
          { action: "notes_add", input, session: s1, timeout: 90000 },
          { action: "notes_list", input: {} },
        ]);
      }),
  );

  it.effect("brings every Outcome back unchanged", () =>
    Effect.gen(function* () {
      const { served } = answering((action) => outcomes[Number(action)] ?? added);
      const { socket } = yield* wire(served);
      const client = yield* connect(socket);
      const back = yield* Effect.forEach(outcomes, (_, at) =>
        client.Call({ action: String(at), input: {} }),
      );
      expect(back).toStrictEqual(outcomes);
    }),
  );

  it.effect(
    "answers a Call written by hand as one ndjson line with the Outcome as the Exit's value",
    () =>
      Effect.gen(function* () {
        const { heard, served } = answering(() => added);
        const { socket, lines } = yield* wire(served);
        const writer = yield* socket.writer;
        const reader = yield* socket.reader;
        yield* writer.write(
          `{"_tag":"Request","id":"7","tag":"Call","payload":{"action":"notes_add","input":{"text":"Buy toner."},"session":"${s1}","timeout":1500},"headers":[]}\n`,
        );
        yield* reader.pull;
        expect(messages(lines.fromDaemon)).toStrictEqual([
          { _tag: "Exit", requestId: "7", exit: { _tag: "Success", value: added } },
        ]);
        expect(
          heard.map(({ options }) => ({
            session: options.session,
            timeout: options.timeout === undefined ? undefined : Duration.toMillis(options.timeout),
          })),
        ).toStrictEqual([{ session: s1, timeout: 1500 }]);
      }),
  );

  it.effect.each([
    { timeout: "0", kind: "zero" },
    { timeout: "-1000", kind: "a negative count" },
    { timeout: "1.5", kind: "a fraction of a millisecond" },
    { timeout: '"90s"', kind: "a string" },
    { timeout: "null", kind: "null, which an infinite Duration turns into through JSON" },
  ])("refuses a Call whose timeout is $kind before the daemon's call runs", ({ timeout }) =>
    Effect.gen(function* () {
      const { heard, served } = answering(() => added);
      const { socket, lines } = yield* wire(served);
      const writer = yield* socket.writer;
      const reader = yield* socket.reader;
      yield* writer.write(
        `{"_tag":"Request","id":"1","tag":"Call","payload":{"action":"notes_add","input":{},"timeout":${timeout}},"headers":[]}\n`,
      );
      yield* reader.pull;
      const [reply] = messages(lines.fromDaemon);
      expect(reply).toMatchObject({ _tag: "Exit", requestId: "1", exit: { _tag: "Failure" } });
      expect(heard).toStrictEqual([]);
    }),
  );

  it.effect(
    "refuses a Call whose payload has a key it does not name, such as a misspelt timeout, before the daemon's call runs",
    () =>
      Effect.gen(function* () {
        const { heard, served } = answering(() => added);
        const { socket, lines } = yield* wire(served);
        const writer = yield* socket.writer;
        const reader = yield* socket.reader;
        yield* writer.write(
          '{"_tag":"Request","id":"1","tag":"Call","payload":{"action":"notes_add","input":{},"timout":1500},"headers":[]}\n',
        );
        yield* reader.pull;
        const [reply] = messages(lines.fromDaemon);
        expect(reply).toMatchObject({ _tag: "Exit", requestId: "1", exit: { _tag: "Failure" } });
        expect(heard).toStrictEqual([]);
      }),
  );

  it.effect("answers an Initialize whose payload has a key it does not name", () =>
    Effect.gen(function* () {
      const { served } = answering(() => added);
      const { socket, lines } = yield* wire(served);
      const writer = yield* socket.writer;
      const reader = yield* socket.reader;
      yield* writer.write(
        '{"_tag":"Request","id":"1","tag":"Initialize","payload":{"protocolVersion":2,"clientName":"pico-cli"},"headers":[]}\n',
      );
      yield* reader.pull;
      expect(messages(lines.fromDaemon)).toStrictEqual([
        { _tag: "Exit", requestId: "1", exit: { _tag: "Success", value: { protocolVersion: 2 } } },
      ]);
    }),
  );

  it.effect("interrupts the daemon's call when the client interrupts its Call", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const stopped = yield* Deferred.make<void>();
      const served = handlers({
        call: () =>
          Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Effect.never),
            Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
          ),
        subscribe: () => Stream.empty,
      });
      const { socket } = yield* wire(served);
      const client = yield* connect(socket);
      const call = yield* Effect.forkChild(client.Call({ action: "notes_print", input: {} }));
      yield* Deferred.await(started);
      yield* Fiber.interrupt(call);
      expect(Exit.hasInterrupts(yield* Fiber.await(call))).toBe(true);
      yield* Deferred.await(stopped);
    }),
  );

  it.effect("interrupts the daemon's call when the client's connection closes", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const stopped = yield* Deferred.make<void>();
      const served = handlers({
        call: () =>
          Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Effect.never),
            Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
          ),
        subscribe: () => Stream.empty,
      });
      const { socket, lines } = yield* wire(served);
      const client = yield* connect(socket);
      const call = yield* Effect.forkChild(client.Call({ action: "notes_print", input: {} }));
      yield* Deferred.await(started);
      const writer = yield* socket.writer;
      yield* writer.write(new Socket.CloseEvent(1000));
      yield* Deferred.await(stopped);
      expect(Exit.isFailure(yield* Fiber.await(call))).toBe(true);
      expect(
        messages(lines.fromClient).map((message) => Reflect.get(Object(message), "_tag")),
      ).toStrictEqual(["Request"]);
    }),
  );
});
