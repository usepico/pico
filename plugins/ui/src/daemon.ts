import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";
import type { AnyAction } from "@usepico/kernel-api";

type InputOf<A extends AnyAction> = A["input"]["Type"];
type OutputOf<A extends AnyAction> = A["output"]["Type"];

// invalid is on a Failed that pico answered with the reason Invalid, such as for an action no plugin that is on
// defines. mayHaveRun is on the failure of a call that reached for pico and got no answer the window can read. A
// command that is not safe to repeat then waits for the user, who can look whether it ran.
export type DaemonFailed = (
  | { readonly _tag: "Failed"; readonly message: string; readonly invalid?: true }
  | { readonly _tag: "Offline"; readonly reason: string }
) & { readonly mayHaveRun?: true };

export class Daemon extends Context.Service<
  Daemon,
  {
    readonly call: <A extends AnyAction & { readonly stream: false }>(
      action: A,
      input: InputOf<A>,
    ) => Effect.Effect<OutputOf<A>, DaemonFailed>;
    readonly subscribe: <A extends AnyAction & { readonly stream: true }>(
      action: A,
      input: InputOf<A>,
    ) => Stream.Stream<OutputOf<A>, DaemonFailed>;
  }
>()("pico/ui/Daemon") {}
