import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import { InputId, LoopApi } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";
import { notAttached } from "./attaching.ts";
import { Attachment, HeldImages } from "./held-images.ts";

export const Files = Schema.Array(Schema.instanceOf(File));

const failedText = (failed: DaemonFailed) =>
  failed._tag === "Failed" ? failed.message : failed.reason;

export class Hold extends Command.Service<Hold>()("pico/composer-ui/Hold", {
  args: { files: Files },
  success: Schema.Array(Attachment),
}) {}

const hold = Hold.toLayer(
  HeldImages.useSync(
    (held) =>
      ({ files }) =>
        held.hold(files),
  ),
);

// Fails with the text that says why pico/images refused the image. One attached while pico is
// offline stays, for Send to add.
export class Add extends Command.Service<Add>()("pico/composer-ui/Add", {
  args: { session: SessionId, image: Attachment },
  success: Schema.Void,
  error: Schema.String,
}) {}

const add = Add.toLayer(
  HeldImages.useSync(
    (held) =>
      ({ session, image }) =>
        held.reference(session, image.url).pipe(
          Effect.asVoid,
          Effect.catchTag("Offline", () => Effect.void),
          Effect.mapError(({ message }) => notAttached(image.name, message)),
        ),
  ),
);

export class Release extends Command.Service<Release>()("pico/composer-ui/Release", {
  args: { urls: Schema.Array(Schema.String) },
}) {}

const release = Release.toLayer(
  HeldImages.useSync(
    (held) =>
      ({ urls }) =>
        held.release(urls),
  ),
);

// A message on its way still reaches pico when its composer goes away, as when the user closes the
// tab.
// refused holds the URLs of the images pico/images refused, so that a retry goes without them.
export class Send extends Command.Service<Send>()("pico/composer-ui/Send", {
  args: {
    session: SessionId,
    id: InputId,
    text: Schema.String,
    images: Schema.Array(Attachment),
  },
  success: Schema.Void,
  error: Schema.Struct({ reason: Schema.String, refused: Schema.Array(Schema.String) }),
}) {}

const failedSend = (failed: DaemonFailed) => ({ reason: failedText(failed), refused: [] });

const send = Send.toLayer(
  Effect.gen(function* () {
    const daemon = yield* Daemon;
    const held = yield* HeldImages;
    const referencesOf = (session: SessionId, images: ReadonlyArray<Attachment>) =>
      Effect.gen(function* () {
        const [references, failures] = yield* Effect.partition(
          images,
          ({ name, url }) =>
            Effect.mapError(held.reference(session, url), (failed) => ({ name, url, failed })),
          { concurrency: "unbounded" },
        );
        const [failure] = failures;
        if (failure === undefined) return references;
        const refused = failures.filter(({ failed }) => failed._tag === "Failed");
        return yield* Effect.fail(
          refused.length === 0
            ? failedSend(failure.failed)
            : {
                reason: refused
                  .map(({ name, failed }) => notAttached(name, failedText(failed)))
                  .join("; "),
                refused: refused.map(({ url }) => url),
              },
        );
      });
    return ({ session, id, text, images }) =>
      Effect.gen(function* () {
        const references = yield* referencesOf(session, images);
        const sent = yield* daemon
          .call(LoopApi.actions.send, {
            session,
            id,
            text,
            ...(references.length > 0 && { images: references }),
          })
          .pipe(Effect.mapError(failedSend));
        if (sent._tag === "NoSession")
          return yield* Effect.fail({ reason: `no session ${session}`, refused: [] });
      }).pipe(Effect.forkDetach({ startImmediately: true }), Effect.flatMap(Fiber.join));
  }),
);

export const commands = Layer.mergeAll(hold, add, release, send).pipe(
  Layer.provide(HeldImages.layer),
);
