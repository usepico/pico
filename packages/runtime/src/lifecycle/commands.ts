import * as Effect from "effect/Effect";
import { start } from "./start.ts";
import { status } from "./status.ts";
import { stop } from "./stop.ts";
import { type Target, targetOf } from "./target.ts";

export const lifecycle = {
  start: {
    description: "Start pico for the home and wait until its daemon is ready",
    run: start,
  },
  stop: { description: "Stop pico for the home", run: stop },
  restart: {
    description: "Stop pico for the home if it runs, then start it",
    run: (target: Target) => Effect.andThen(stop(target), start(target)),
  },
  status: {
    description: "Show whether pico runs for the home; exit 3 when it does not",
    run: status,
  },
} as const;

export type Lifecycle = keyof typeof lifecycle;

export const lifecycleCommands = Object.keys(lifecycle) as ReadonlyArray<Lifecycle>;

export const runLifecycle = (command: Lifecycle, home: string) =>
  Effect.flatMap(targetOf(home, command), lifecycle[command].run);
