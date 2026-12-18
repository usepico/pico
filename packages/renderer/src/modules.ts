import type * as Schema from "effect/Schema";
import type { Call, Component, Fetch, Outcome } from "@usepico/ui-api";
import type { ClientStore } from "./client-store.ts";
import { type Client, disconnected } from "./context.ts";

export class FetchProblem extends Error {}

const failureText = (error: Schema.Json): string =>
  typeof error === "object" &&
  error !== null &&
  "message" in error &&
  typeof error.message === "string"
    ? error.message
    : JSON.stringify(error);

// What a fetched text is for: how a problem names it, and what was not done with it.
interface Use {
  readonly noun: string;
  readonly withheld: string;
}

const code: Use = { noun: "its code", withheld: "run" };
const image: Use = { noun: "its image", withheld: "shown" };

const textOf = (use: Use, outcome: Outcome): string => {
  if (outcome._tag === "Failure")
    throw new FetchProblem(`fetching ${use.noun} failed: ${failureText(outcome.error)}`);
  if (typeof outcome.output !== "string")
    throw new FetchProblem(`fetching ${use.noun} answered something other than text`);
  return outcome.output;
};

// Runs the source with no require, so device code reaches nothing of the shell's.
const evaluate = (source: string): unknown => {
  const module: { exports: unknown } = { exports: {} };
  try {
    // oxlint-disable-next-line typescript/no-implied-eval -- running device code is this function's job, and only code whose SHA-256 matched gets here
    new Function("module", "exports", source)(module, module.exports);
  } catch (error) {
    throw new FetchProblem(
      `its code threw "${error instanceof Error ? error.message : String(error)}" while loading`,
    );
  }
  return module.exports;
};

const exported = (exports: unknown, name: string): Component => {
  const value: unknown =
    typeof exports === "object" && exports !== null && Object.hasOwn(exports, name)
      ? Reflect.get(exports, name)
      : undefined;
  if (typeof value !== "function")
    throw new FetchProblem(`its code exports no component named ${name}`);
  return (props, host) => Reflect.apply(value, undefined, [props, host]);
};

// Fetched texts, checked against their SHA-256 and kept by it: in memory while the window lives,
// and in the client store, where they are checked again each time they are read.
export interface Modules {
  readonly component: (module: Fetch, name: string) => Promise<Component>;
  // The data: URI a fetched Image shows.
  readonly image: (src: Fetch) => Promise<string>;
}

const lostConnection = (outcome: Outcome) =>
  outcome._tag === "Failure" &&
  typeof outcome.error === "object" &&
  outcome.error !== null &&
  "code" in outcome.error &&
  outcome.error.code === disconnected;

export const makeModules = (client: Client, store: ClientStore): Modules => {
  const answered = async (call: Call): Promise<Outcome> => {
    const { connections } = client;
    if (connections === undefined) return client.call(call);
    for (;;) {
      const over = connections.count();
      const outcome = await client.call(call);
      if (!lostConnection(outcome)) return outcome;
      await connections.after(over);
    }
  };
  const checked = async (use: Use, src: Fetch): Promise<string> => {
    const kept = await store.text(src.sha256);
    if (kept !== undefined) {
      const digest = await client.sha256(kept);
      if (digest === src.sha256) return kept;
      store.dropText(src.sha256);
      throw new FetchProblem(
        `${use.noun} as this device kept it has SHA-256 ${digest}, not the ${src.sha256} its node names, so it was not ${use.withheld}`,
      );
    }
    const text = textOf(use, await answered(src.fetch));
    const digest = await client.sha256(text);
    if (digest !== src.sha256)
      throw new FetchProblem(
        `${use.noun} has SHA-256 ${digest}, not the ${src.sha256} its node names, so it was not ${use.withheld}`,
      );
    store.keepText(src.sha256, text);
    return text;
  };
  // A text dropped from the store while this window holds it is kept again each time a node names it.
  const byHash = <A>(use: Use, make: (text: string) => A) => {
    const loaded = new Map<string, Promise<{ readonly text: string; readonly value: A }>>();
    return async (src: Fetch): Promise<A> => {
      const held = loaded.get(src.sha256);
      if (held !== undefined) {
        const { text, value } = await held;
        store.keepText(src.sha256, text);
        return value;
      }
      const load = checked(use, src).then((text) => ({ text, value: make(text) }));
      loaded.set(src.sha256, load);
      // A failed load is fetched again when a node with this hash mounts next.
      load.catch(() => loaded.delete(src.sha256));
      return (await load).value;
    };
  };
  const exports = byHash(code, evaluate);
  return {
    component: async (module, name) => exported(await exports(module), name),
    image: byHash(image, (uri) => {
      if (!uri.startsWith("data:"))
        throw new FetchProblem(`${image.noun} is not a data: URI, so it was not shown`);
      return uri;
    }),
  };
};
