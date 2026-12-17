import type * as Schema from "effect/Schema";
import type { Component, Fetch, Outcome } from "@usepico/ui-api";
import type { Client } from "./context.ts";

export class DeviceProblem extends Error {}

const failureText = (error: Schema.Json): string =>
  typeof error === "object" &&
  error !== null &&
  "message" in error &&
  typeof error.message === "string"
    ? error.message
    : JSON.stringify(error);

const sourceOf = (outcome: Outcome): string => {
  if (outcome._tag === "Failure")
    throw new DeviceProblem(`fetching its code failed: ${failureText(outcome.error)}`);
  if (typeof outcome.output !== "string")
    throw new DeviceProblem("fetching its code answered something other than text");
  return outcome.output;
};

// Runs the source with no require, so device code reaches nothing of the shell's.
const evaluate = (source: string): unknown => {
  const module: { exports: unknown } = { exports: {} };
  try {
    // oxlint-disable-next-line typescript/no-implied-eval -- running device code is this function's job, and only code whose SHA-256 matched gets here
    new Function("module", "exports", source)(module, module.exports);
  } catch (error) {
    throw new DeviceProblem(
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
    throw new DeviceProblem(`its code exports no component named ${name}`);
  return (props, host) => Reflect.apply(value, undefined, [props, host]);
};

// Device code fetched and checked once per SHA-256 while the window lives.
export interface Modules {
  readonly component: (module: Fetch, name: string) => Promise<Component>;
}

export const makeModules = (client: Client): Modules => {
  const loaded = new Map<string, Promise<unknown>>();
  const load = async (module: Fetch): Promise<unknown> => {
    const source = sourceOf(await client.call(module.fetch));
    const digest = await client.sha256(source);
    if (digest !== module.sha256)
      throw new DeviceProblem(
        `its code has SHA-256 ${digest}, not the ${module.sha256} its node names, so it was not run`,
      );
    return evaluate(source);
  };
  return {
    component: async (module, name) => {
      let exports = loaded.get(module.sha256);
      if (exports === undefined) {
        exports = load(module);
        loaded.set(module.sha256, exports);
        // A failed load is fetched again when a Device with this code mounts next.
        exports.catch(() => loaded.delete(module.sha256));
      }
      return exported(await exports, name);
    },
  };
};
