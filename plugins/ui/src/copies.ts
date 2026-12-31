import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export interface Copy {
  readonly meta: string;
  readonly data: Uint8Array;
}

// Bytes this device keeps for the plugin that asks, in the pico it is connected to. A copy is addressed
// by a key and a part of it, such as a file's path and one view's reading of it. Copies of all picos and
// plugins share one size limit, and the ones used longest ago go first. Every call answers, also when the
// device cannot store anything.
export class Copies extends Context.Service<
  Copies,
  {
    // The copy kept for the part, or null when there is none or it cannot be read whole. It counts as used.
    readonly get: (key: string, part: string) => Effect.Effect<Copy | null>;
    // Keeps the copy in place of the part's, unless the part holds one that was read later than readAt, a
    // time in milliseconds. A copy larger than the limit is not kept and pushes no other out, and the
    // part's old copy goes.
    readonly put: (
      key: string,
      part: string,
      copy: Copy & { readonly readAt: number },
    ) => Effect.Effect<void>;
    // Removes every part of the key.
    readonly delete: (key: string) => Effect.Effect<void>;
  }
>()("pico/ui/Copies") {}
