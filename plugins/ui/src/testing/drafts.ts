import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import type { ModelRef } from "@usepico/models/api";
import type { SessionId } from "@usepico/transcript/api";
import { type Draft, DraftImageId, Drafts, headOf, isBlank, isSending } from "@usepico/ui/client";

// The drafts of a window without a device: they start with those given and end with the layer.
export const memoryDrafts = (given: ReadonlyArray<Draft> = []) =>
  Layer.effect(
    Drafts,
    Effect.gen(function* () {
      const drafts = new Map(given.map((draft) => [draft.session, draft]));
      const discarded = new Map<SessionId, Draft>();
      const files = new Map<DraftImageId, File>();
      let last: ModelRef | null = null;
      const shown = yield* PubSub.unbounded<ReadonlyArray<Draft>>({ replay: 1 });
      const taken = yield* PubSub.unbounded<ReadonlyArray<Draft>>({ replay: 1 });
      const headId = (session: SessionId) => headOf([...drafts.values()], session);
      const draftOf = (given: SessionId): Draft => {
        const session = headId(given);
        return drafts.get(session) ?? { session, start: null, text: "", images: [], messages: [] };
      };
      const show = () => {
        PubSub.publishUnsafe(
          shown,
          [...drafts.values()].filter(
            (draft) => draft.start !== null || draft.text !== "" || !isBlank(draft),
          ),
        );
        PubSub.publishUnsafe(taken, [...discarded.values()]);
      };
      show();
      const update = (given: SessionId, change: (draft: Draft) => Draft) => {
        const session = headId(given);
        if (discarded.has(session)) return draftOf(session);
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
            if (discarded.has(session)) return [];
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
        begin: (session, workspace) =>
          Effect.sync(() =>
            update(session, (draft) => ({ ...draft, start: { workspace, model: last } })),
          ),
        move: (from, to) =>
          Effect.sync(() => {
            const head = headId(from);
            const draft = drafts.get(head);
            if (head !== from || draft === undefined) return head;
            drafts.delete(from);
            drafts.set(to, { ...draft, session: to, from });
            show();
            return to;
          }),
        chose: (model) => Effect.sync(() => void (last = model)),
        discard: (session) =>
          Effect.sync(() => {
            const draft = draftOf(session);
            if (draft.start === null || isSending(draft)) return false;
            drafts.delete(session);
            if (!isBlank(draft)) discarded.set(session, draft);
            show();
            return !isBlank(draft);
          }),
        restore: (session) =>
          Effect.sync(() => {
            const draft = discarded.get(session);
            if (draft === undefined) return;
            discarded.delete(session);
            drafts.set(session, draft);
            show();
          }),
        discarded: Stream.fromPubSub(taken),
      });
    }),
  );
