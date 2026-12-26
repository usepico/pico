import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import type { SessionId } from "@usepico/transcript/api";
import { type Draft, DraftImageId, Drafts } from "@usepico/ui/client";

// The drafts of a window without a device: they start with those given and end with the layer.
export const memoryDrafts = (given: ReadonlyArray<Draft> = []) =>
  Layer.effect(
    Drafts,
    Effect.gen(function* () {
      const drafts = new Map(given.map((draft) => [draft.session, draft]));
      const files = new Map<DraftImageId, File>();
      const shown = yield* PubSub.unbounded<ReadonlyArray<Draft>>({ replay: 1 });
      const draftOf = (session: SessionId): Draft =>
        drafts.get(session) ?? { session, text: "", images: [], messages: [] };
      const show = () =>
        PubSub.publishUnsafe(
          shown,
          [...drafts.values()].filter(
            ({ text, images, messages }) => text !== "" || images.length > 0 || messages.length > 0,
          ),
        );
      show();
      const update = (session: SessionId, change: (draft: Draft) => Draft) => {
        const draft = { ...change(draftOf(session)), session };
        drafts.set(session, draft);
        show();
        return draft;
      };
      return Drafts.of({
        all: Stream.fromPubSub(shown),
        of: (session) => Effect.sync(() => draftOf(session)),
        update: (session, change) => Effect.sync(() => update(session, change)),
        attach: (session, attached) =>
          Effect.sync(() => {
            const images = attached.map((file) => {
              const id = DraftImageId.make(SecureRandom.uuidV4Unsafe());
              files.set(id, file);
              return { id, name: file.name };
            });
            update(session, (draft) => ({ ...draft, images: [...draft.images, ...images] }));
            return images;
          }),
        image: (session, id) =>
          Effect.sync(() => {
            const { images, messages } = draftOf(session);
            const held = [images, ...messages.map((message) => message.images)].flat();
            return held.some((image) => image.id === id) ? (files.get(id) ?? null) : null;
          }),
      });
    }),
  );
