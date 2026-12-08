import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import {
  ActionName,
  CallId,
  type CallPart,
  type Context,
  type Entry,
  type HandlerServices,
  Hooks,
  type ModelError,
  type ModelRef,
  type Outcome,
  Plugin,
  type Provider,
  type ProviderResult,
  Providers,
  type SessionId,
  type Text,
  Transcript,
} from "@pico/plugin-api";

export const model: ModelRef = { provider: "scripted", model: "scripted-1" };

export type Answer = ProviderResult | Effect.Effect<ProviderResult, never, HandlerServices>;

const asEffect = (answer: Answer) => (Effect.isEffect(answer) ? answer : Effect.succeed(answer));

const Scripted = Plugin.api("test/scripted", {});

export const scripted = (name = model.provider) =>
  Effect.gen(function* () {
    const answers = yield* Queue.unbounded<Effect.Effect<ProviderResult, never, HandlerServices>>();
    const received: Array<Context> = [];
    const provider: Provider = {
      call: (context) =>
        Effect.sync(() => received.push(context)).pipe(
          Effect.andThen(Queue.take(answers)),
          Effect.flatten,
        ),
    };
    return {
      plugin: Plugin.define(Scripted, { setup: () => Providers.register(name, provider) }),
      received,
      answer: (...next: ReadonlyArray<Answer>) => Queue.offerAll(answers, next.map(asEffect)),
    };
  });

export const scriptedBySession = (
  script: ReadonlyArray<readonly [SessionId, ReadonlyArray<Answer>]>,
) => {
  const left = new Map(script.map(([session, answers]) => [session, [...answers]]));
  const provider: Provider = {
    call: (context) =>
      Effect.suspend(() => {
        const next = left.get(context.session.id)?.shift();
        return next === undefined ? Effect.never : asEffect(next);
      }),
  };
  return Plugin.define(Scripted, { setup: () => Providers.register(model.provider, provider) });
};

const Models = Plugin.api("test/models", {});

export const models = (chosen: ModelRef = model, only?: SessionId) =>
  Plugin.define(Models, {
    setup: () =>
      Hooks.context({
        init: (context) =>
          Effect.succeed(
            only === undefined || context.session.id === only
              ? { ...context, model: chosen }
              : context,
          ),
        entry: (context) => Effect.succeed(context),
      }),
  });

const Held = Plugin.api("test/held", {});

export const held = [
  Plugin.define(Held, {
    setup: () => Providers.register(model.provider, { call: () => Effect.never }),
  }),
  models(),
];

const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

export const text = (body: string): Text => ({ type: "text", text: body });

export const call = (id: string, action: string, input: Schema.Json): CallPart => ({
  type: "call",
  id: CallId.make(id),
  action: ActionName.make(action),
  input,
});

export const reply = (...content: ReadonlyArray<Text | CallPart>): ProviderResult => ({
  _tag: "Reply",
  content,
  stop: "end",
  usage,
});

export const error = (failure: ModelError): ProviderResult => ({ _tag: "Error", error: failure });

const jsonText = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

const outcomeLine = (outcome: Outcome): string =>
  outcome._tag === "Success" ? jsonText(outcome.output) : `${outcome.code}: ${outcome.message}`;

const lineOf = (entry: Entry): string => {
  switch (entry.kind) {
    case "input":
      return `input ${entry.data.text}`;
    case "model-result":
      return entry.data._tag === "Error"
        ? `Error ${entry.data.error._tag}`
        : `Reply ${entry.data.content.map((part) => (part.type === "call" ? `${part.id}:${part.action}` : part.text)).join(" ")}`;
    case "action-result":
      return entry.data._tag === "Direct"
        ? `result ${entry.data.call} ${outcomeLine(entry.data.outcome)}`
        : `nested ${entry.data.call} of ${entry.data.parent} ${entry.data.action} ${jsonText(entry.data.input)} => ${outcomeLine(entry.data.outcome)}`;
    case "run-end":
      return entry.data._tag === "Failed"
        ? `run-end Failed: ${entry.data.error}`
        : `run-end ${entry.data._tag}`;
    case "run-start":
    case "resume":
      return entry.kind;
  }
};

export const linesOf = (entries: ReadonlyArray<Entry>): ReadonlyArray<string> =>
  entries.map(lineOf);

export const transcriptOnce = (
  session: SessionId,
  done: (entries: ReadonlyArray<Entry>) => boolean,
) =>
  Effect.gen(function* () {
    for (let polls = 0; polls < 1000; polls++) {
      const entries = yield* Transcript.read(session);
      if (done(entries)) return entries;
      yield* Effect.yieldNow;
    }
    return yield* Effect.die(
      `the transcript never got there: ${linesOf(yield* Transcript.read(session)).join(" | ")}`,
    );
  });

export const runEnds =
  (count: number) =>
  (entries: ReadonlyArray<Entry>): boolean =>
    entries.filter((entry) => entry.kind === "run-end").length >= count;
