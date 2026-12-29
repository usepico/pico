// Runs pico/settings-tools on a real kernel with the real pico/transcript, pico/models, pico/pi-providers,
// whose requests a fetch double of Anthropic's endpoint answers, pico/loop, pico/tools,
// pico/profiles and pico/settings, beside acme/dial, a plugin that declares settings.
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Kernel from "@usepico/kernel";
import { type Script, tempDir, withKernel as boot } from "@usepico/kernel/testing";
import { ActionFailed, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { images } from "@usepico/images";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { models } from "@usepico/models";
import { fable } from "@usepico/models/testing";
import {
  anthropicPiProviders,
  called,
  fakeAnthropic,
  type Reply,
  said,
} from "@usepico/pi-providers/testing";
import { profiles } from "@usepico/profiles";
import { type Profile, ProfilesApi } from "@usepico/profiles/api";
import { makeSettings } from "@usepico/settings";
import { Secret, Setting, SettingsApi } from "@usepico/settings/api";
import { fakeKeychain, seedSettings } from "@usepico/settings/testing";
import { settingsTools } from "@usepico/settings-tools";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";
import { runEnds, until } from "@usepico/loop/testing";

import { toolResults } from "@usepico/loop/testing";
import type { Entry } from "@usepico/transcript/api";

export { tempDir };

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
const inputs = [
  InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK"),
  InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS"),
] as const;

export const volume = {
  key: "acme/dial/volume",
  title: "Volume",
  description: "How loud the dial plays, from 1 to 10.",
  schema: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 })),
  default: 5,
};
const groups = {
  key: "acme/dial/groups",
  title: "Groups",
  description: "How many each named group may run at once.",
  schema: Schema.Record(Schema.String, Schema.Int.check(Schema.isGreaterThan(0))),
  default: {},
};
export const tuner = {
  key: "acme/dial/tuner",
  title: "Tuner",
  description: "Whether the dial has a tuner. Read once at start.",
  schema: Schema.Boolean,
  default: false,
  restart: true,
} as const;

export const dialToken = {
  key: "acme/dial/token",
  title: "Dial API key",
  description: "Lets the dial call its service.",
};

export type Hang = "define" | "check";

const DialApi = Plugin.api("acme/dial", {});

// acme/dial declares three settings. With hang set, it stops pico's wait
// for its settings, or for the check of its volume, until pico stops, and signals reached.
const dial = (hang: Hang | undefined, reached: Deferred.Deferred<void>) =>
  Plugin.define(DialApi, {
    requires: [SettingsApi],
    setup: () =>
      Effect.gen(function* () {
        const hangs = Effect.andThen(Deferred.succeed(reached, undefined), Effect.never);
        yield* Setting.define(volume);
        yield* Setting.define(groups);
        yield* Setting.define(tuner);
        yield* Secret.define(dialToken);
        if (hang === "define")
          yield* Hooks.on(SettingsApi.hooks.define, (all) => Effect.as(hangs, all), {
            stage: "extend",
          });
        if (hang === "check") yield* Setting.check(volume, () => hangs);
        return {};
      }),
  });

type Definition = Kernel.Enabled["definition"];

// The same plugin with one action failing.
const actionDown = (definition: Definition, action: "list" | "secrets"): Definition => ({
  ...definition,
  setup: () =>
    Effect.map(definition.setup(), (handlers) => ({
      ...(handlers as Readonly<Record<string, object>>),
      [action]: { run: () => Effect.fail(ActionFailed.failed("pico/settings is down")) },
    })),
});

export interface Options {
  // Runs before the model is asked anything, such as to set a secret as the person would.
  readonly before?: Script<unknown>;
  readonly keychain?: ReturnType<typeof fakeKeychain>;
  readonly hang?: Hang;
  readonly listDown?: boolean;
  readonly secretsDown?: boolean;
  readonly profiles?: ReadonlyArray<Profile>;
  readonly seed?: Readonly<Record<string, Schema.Json>>;
}

// Starts a kernel on dir with the model endpoint answering `replies`, runs script once every plugin
// is up, and stops the kernel when the script ends. hung is resolved when hang takes hold.
export const withKernel = <A>(
  dir: string,
  replies: ReadonlyArray<Reply>,
  script: (hung: Deferred.Deferred<void>) => Script<A>,
  {
    hang,
    listDown: down = false,
    secretsDown = false,
    profiles: defined = [],
    seed = {},
    keychain = fakeKeychain(),
  }: Options = {},
) =>
  Effect.gen(function* () {
    const fake = fakeAnthropic(replies);
    const piProviders = yield* anthropicPiProviders(fake, dir);
    const hung = yield* Deferred.make<void>();
    if (Object.keys(seed).length > 0) yield* seedSettings(`${dir}/settings`, seed);
    const defining = Plugin.define(Plugin.api("acme/defining", {}), {
      requires: [ProfilesApi],
      setup: () =>
        Hooks.on(ProfilesApi.hooks.define, (all) => Effect.succeed([...all, ...defined]), {
          stage: "extend",
        }),
    });
    const mounts: ReadonlyArray<readonly [string, Definition]> = [
      ["transcript", transcript],
      ["images", images],
      ["models", models],
      ...piProviders.mounts.map(([name, definition]) => {
        if (name !== "settings") return [name, definition] as const;
        const own = makeSettings(keychain);
        const failing = down
          ? actionDown(own, "list")
          : secretsDown
            ? actionDown(own, "secrets")
            : own;
        return [name, failing] as const;
      }),
      ["loop", loop],
      ["tools", tools],
      ["profiles", profiles],
      ["defining", defining],
      ["settings-tools", settingsTools],
      ["dial", dial(hang, hung)],
    ];
    const result = yield* boot(mounts, script(hung), { dir });
    return { result, bodies: fake.bodies };
  });

export const ask = (text: string, n: 1 | 2 = 1) =>
  Effect.gen(function* () {
    yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: "/tmp/w", model: fable });
    yield* Actions.call(LoopApi.actions.send, {
      session: S1,
      id: inputs[n - 1] ?? InputId.make(""),
      text,
    });
  });

// Sends the nth input and waits for the run it starts to end.
export const turn = (text: string, n: 1 | 2 = 1) =>
  Effect.andThen(ask(text, n), until(S1, runEnds(n)));

export const assign = (profile: string) =>
  Actions.call(ProfilesApi.actions.assign, { session: S1, profile });

export const valueOf = (key: string) => Actions.call(SettingsApi.actions.get, { key });

const Answer = Schema.Struct({ call: Schema.String, failed: Schema.Boolean, text: Schema.String });

// What each tool call of a session gave the model, in order.
export const answersOf = (entries: ReadonlyArray<Entry>) =>
  toolResults(entries).map((result) => Schema.decodeUnknownSync(Answer)(result));

// The model's reply that calls a settings tool through tool_run, one tool call per reply.
export const via = (id: string, tool: string, args: Schema.Json): Reply => [
  called(id, "tool_run", { name: tool, args }),
];

export const closing: Reply = [said("ok")];

// A model that calls each of the tools in order and then answers; returns what each call gave the
// model, with the values of volume, groups and tuner read once the run has ended.
export const calling = (
  tools: ReadonlyArray<readonly [tool: string, args: Schema.Json]>,
  options: Options = {},
) =>
  Effect.gen(function* () {
    const { result } = yield* withKernel(
      yield* tempDir,
      [...tools.map(([tool, args], at) => via(`c${at}`, tool, args)), closing],
      () =>
        Effect.gen(function* () {
          yield* options.before ?? Effect.void;
          const entries = yield* turn("go");
          return {
            entries,
            volume: yield* valueOf(volume.key),
            groups: yield* valueOf(groups.key),
            tuner: yield* valueOf(tuner.key),
          };
        }),
      options,
    );
    return {
      ...result,
      answers: answersOf(result.entries).map(({ failed, text }) => ({ failed, text })),
    };
  });
