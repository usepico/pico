import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Drafts } from "@usepico/ui/client";
import { DraftsLive, DraftStore, Leaving } from "@usepico/ui-page/front-end";
import { deviceDbAt } from "@usepico/ui-page/testing";
import { deviceFile, s1, s2, typed } from "../../../test/drafts.ts";

const open = (file: string) =>
  Effect.gen(function* () {
    const db = yield* Layer.build(Layer.orDie(deviceDbAt(file)));
    const context = yield* Layer.build(
      DraftsLive.pipe(Layer.provideMerge(DraftStore.layer("a/"))),
    ).pipe(Effect.provideContext(Context.add(db, Leaving, Leaving.of({ run: () => Effect.void }))));
    return { drafts: Context.get(context, Drafts), store: Context.get(context, DraftStore) };
  });

for (const sent of [false, true])
  it.effect(`forgetting the session a draft moved away from keeps the draft, sent=${sent}`, () =>
    Effect.gen(function* () {
      const file = yield* deviceFile;
      const { drafts, store } = yield* open(file);
      yield* drafts.begin(s1, null);
      yield* drafts.update(s1, typed("first"));
      expect(yield* drafts.move(s1, s2)).toBe(s2);
      if (sent) {
        yield* drafts.update(s2, (d) => ({ ...d, start: null, text: "", messages: [] }));
        yield* store.written;
      }
      yield* drafts.update(s2, typed("unsent words"));
      yield* store.written;
      yield* store.forget([s1]);
      expect((yield* drafts.of(s2)).text).toBe("unsent words");
      const next = yield* open(file);
      yield* next.store.forget([s1]);
      expect((yield* next.drafts.of(s2)).text).toBe("unsent words");
      yield* next.store.written;
      expect((yield* (yield* open(file)).drafts.of(s2)).text).toBe("unsent words");
    }).pipe(Effect.scoped),
  );

it.effect("forgetting the session a draft is at removes it, here and on the device", () =>
  Effect.gen(function* () {
    const file = yield* deviceFile;
    const { drafts, store } = yield* open(file);
    yield* drafts.begin(s1, null);
    yield* drafts.update(s1, typed("first"));
    expect(yield* drafts.move(s1, s2)).toBe(s2);
    yield* store.written;
    yield* store.forget([s2]);
    expect((yield* drafts.of(s2)).text).toBe("");
    yield* store.written;
    expect((yield* (yield* open(file)).drafts.of(s2)).text).toBe("");
  }).pipe(Effect.scoped),
);
