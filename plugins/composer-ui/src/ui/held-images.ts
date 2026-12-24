import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SynchronizedRef from "effect/SynchronizedRef";
import { type ImageRef, ImagesApi } from "@usepico/images/api";
import type { SessionId } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";
import { uploadable } from "./uploadable.ts";

// What a model holds of an attached image: its file name and the object URL that shows it, which
// also names it.
export const Attachment = Schema.Struct({ name: Schema.String, url: Schema.String });
export type Attachment = typeof Attachment.Type;

interface Held {
  readonly file: File;
  readonly reference: SynchronizedRef.SynchronizedRef<ImageRef | undefined>;
}

// The files of one composer's images, from when the user attaches them until they are sent or
// dropped, or the composer goes away.
export class HeldImages extends Context.Service<
  HeldImages,
  {
    readonly hold: (files: ReadonlyArray<File>) => Effect.Effect<ReadonlyArray<Attachment>>;
    // Adds the image to pico/images unless an earlier call has.
    readonly reference: (session: SessionId, url: string) => Effect.Effect<ImageRef, DaemonFailed>;
    readonly release: (urls: ReadonlyArray<string>) => Effect.Effect<void>;
  }
>()("pico/composer-ui/HeldImages") {
  static readonly layer = Layer.effect(
    HeldImages,
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      const held = new Map<string, Held>();
      const release = (urls: Iterable<string>) =>
        Effect.sync(() => {
          for (const url of urls) {
            URL.revokeObjectURL(url);
            held.delete(url);
          }
        });
      yield* Effect.addFinalizer(() => release([...held.keys()]));
      const add = (session: SessionId, file: File) =>
        uploadable(file).pipe(
          Effect.flatMap((data) => daemon.call(ImagesApi.actions.add, { session, data })),
          Effect.map(Struct.omit(["source"])),
        );
      return HeldImages.of({
        hold: (files) =>
          Effect.forEach(files, (file) =>
            Effect.map(SynchronizedRef.make<ImageRef | undefined>(undefined), (reference) => {
              const url = URL.createObjectURL(file);
              held.set(url, { file, reference });
              return { name: file.name, url };
            }),
          ),
        reference: (session, url) =>
          Effect.suspend(() => {
            const image = held.get(url);
            if (image === undefined) return Effect.die(new Error(`no image is held as ${url}`));
            return SynchronizedRef.modifyEffect(image.reference, (known) =>
              Effect.map(
                known === undefined ? add(session, image.file) : Effect.succeed(known),
                (reference) => [reference, reference],
              ),
            );
          }),
        release,
      });
    }),
  );
}
