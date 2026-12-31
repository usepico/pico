import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export interface Copy {
  readonly meta: string;
  readonly data: Uint8Array;
}

// Bytes this device keeps for the plugin that asks, in the pico it is connected to. A copy is addressed
// by a key and a part of it, such as a file's path and one reading of it. Copies of all picos and plugins
// share the size limit of the device's database, and the keys used longest ago go first. Every call
// answers, also when the device cannot store anything.
export class Copies extends Context.Service<
  Copies,
  {
    // The copy kept for the part, or null when there is none or it cannot be read whole. It counts as a
    // use of the key.
    readonly get: (key: string, part: string) => Effect.Effect<Copy | null>;
    // A number for a read that is about to start, to give put with what the read found. Later calls answer
    // larger numbers.
    readonly begin: Effect.Effect<number>;
    // Keeps the copy in place of the part's. Nothing is kept when a put with a later began, or a delete of
    // the key, came after began was taken: a read that started before them found older bytes. A copy larger
    // than the limit is not kept, pushes no other out, and the part's old copy goes. A put can wait for
    // an earlier put of 20 MiB to finish, so a caller does not wait for it before it shows anything.
    readonly put: (
      key: string,
      part: string,
      copy: Copy & { readonly began: number },
    ) => Effect.Effect<void>;
    // Removes the parts of the key that were put by reads that began before began, a number from begin,
    // and makes a later-running put that began before it keep nothing. A caller takes began in the step that
    // learns the key is gone, so that nothing it waits for first can remove what is put afterwards.
    readonly delete: (key: string, began: number) => Effect.Effect<void>;
  }
>()("pico/ui/Copies") {}
