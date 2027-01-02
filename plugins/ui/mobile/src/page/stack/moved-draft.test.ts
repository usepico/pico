// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { tempDir } from "@usepico/kernel/testing";
import { SessionId } from "@usepico/transcript/api";
import { Drafts } from "@usepico/ui/client";
import { DraftsLive, DraftStore, Leaving } from "@usepico/ui-page/front-end";
import { StackStore } from "@usepico/ui-mobile/stack-store";
import { deviceDbAt } from "@usepico/ui-page/testing";
import { WorkspaceId } from "@usepico/workspaces/api";
import {
  deviceStore,
  item,
  registerStackHooks,
  settled,
  show,
  showWith,
  stackKey,
  stored,
} from "../../../test/stack.ts";

registerStackHooks();

const decodeJson = Schema.decodeSync(Schema.fromJsonString(Schema.Unknown));

describe("the phone's stack of pages and the drafts that move", () => {
  it.effect(
    "shows the page of a draft that moved at its new id when the app replaced the page before the page followed, from the id the draft remembers",
    () =>
      Effect.gen(function* () {
        const [old, fresh] = ["01KDVDNA006WS0A7AS7VS1T4T1", "01KDVDNA006WS0A7AS7VS1T4T2"];
        const dir = yield* tempDir;
        const database = yield* Layer.build(Layer.orDie(deviceDbAt(`${dir}/device.db`)));
        const real = () =>
          Layer.build(
            DraftsLive.pipe(
              Layer.provideMerge(DraftStore.layer("a/")),
              Layer.provide(
                Layer.succeedContext(
                  Context.add(database, Leaving, Leaving.of({ run: () => Effect.void })),
                ),
              ),
            ),
          );
        const first = yield* showWith<Drafts | DraftStore>(real());
        yield* first.open(item(old));
        yield* stored((json) => json.includes(old));
        yield* first.drafts.begin(
          SessionId.make(old),
          WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W1"),
        );
        yield* first.drafts.update(SessionId.make(old), (draft) => ({ ...draft, text: "hello" }));
        yield* first.drafts.move(SessionId.make(old), SessionId.make(fresh));
        yield* Context.get(first.context, DraftStore).written;
        // The stack the page saved before it followed.
        const kv = yield* KeyValueStore.KeyValueStore;
        yield* kv.set(
          stackKey,
          `[{"id":"page-1","tab":{"feature":"acme/todo/item","props":{"id":"${old}"}}}]`,
        );
        yield* first.close;

        const second = yield* showWith<Drafts | DraftStore>(real());
        yield* stored((json) => json.includes(fresh) && !json.includes(old));
        expect(second.told.at(-1)?.near.map(({ props }) => props)).toStrictEqual([
          { id: fresh },
          {},
        ]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "is replaced only once a draft that moves is stored and its page follows, as the page waits for the drafts and the stack, and a start after the page went anyway repairs the page from the draft",
    () =>
      Effect.gen(function* () {
        const [old, fresh] = ["01KDVDNA006WS0A7AS7VS1T4T1", "01KDVDNA006WS0A7AS7VS1T4T2"];
        const dir = yield* tempDir;
        const database = yield* Layer.build(Layer.orDie(deviceDbAt(`${dir}/device.db`)));
        const sql = Context.get(database, SqlClient.SqlClient);
        const real = Layer.build(
          DraftsLive.pipe(
            Layer.provideMerge(DraftStore.layer("a/")),
            Layer.provide(
              Layer.succeedContext(
                Context.add(database, Leaving, Leaving.of({ run: () => Effect.void })),
              ),
            ),
          ),
        );
        const phone = yield* showWith<Drafts | DraftStore>(real);
        const draftStore = Context.get(phone.context, DraftStore);
        const stack = yield* StackStore;
        const kv = yield* KeyValueStore.KeyValueStore;
        yield* phone.open(item(old));
        yield* stored((json) => json.includes(old));
        yield* phone.drafts.begin(
          SessionId.make(old),
          WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W1"),
        );
        yield* phone.drafts.update(SessionId.make(old), (draft) => ({ ...draft, text: "hello" }));
        yield* draftStore.written;

        const busy = yield* Deferred.make<void>();
        yield* sql.withTransaction(Deferred.await(busy)).pipe(Effect.forkScoped);
        yield* Effect.yieldNow;
        yield* Effect.forkChild(phone.drafts.move(SessionId.make(old), SessionId.make(fresh)));
        yield* settled(() => false);
        const kept = yield* Effect.forkChild(Effect.andThen(draftStore.written, stack.written));
        yield* settled(() => false);
        expect(kept.pollUnsafe()).toBeUndefined();
        yield* Deferred.succeed(busy, undefined);
        yield* Fiber.join(kept);
        const json = yield* kv.get(stackKey);
        expect([json?.includes(fresh), json?.includes(old)]).toStrictEqual([true, false]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "shows a page of a draft that moved to another id at its new id, in its place, and saves the stack so",
    () =>
      Effect.gen(function* () {
        const phone = yield* show;
        const kv = yield* KeyValueStore.KeyValueStore;
        const [old, fresh] = ["01KDVDNA006WS0A7AS7VS1T4T1", "01KDVDNA006WS0A7AS7VS1T4T2"];
        yield* phone.open(item("other"));
        yield* phone.open(item(old));
        yield* stored((json) => json.includes(old));
        yield* phone.drafts.update(SessionId.make(old), (draft) => ({ ...draft, text: "hello" }));
        const edit = () => phone.inView()[0]?.querySelector("button");
        edit()?.focus();
        const before = phone.inView()[0]?.querySelector("article");
        expect(document.activeElement === edit()).toBe(true);
        yield* phone.drafts.move(SessionId.make(old), SessionId.make(fresh));
        yield* stored((json) => json.includes(fresh) && !json.includes(old));
        expect(decodeJson((yield* kv.get(stackKey)) ?? "[]")).toStrictEqual([
          { id: "page-1", tab: { feature: "acme/todo/item", props: { id: "other" } } },
          { id: "page-2", tab: { feature: "acme/todo/item", props: { id: fresh } } },
        ]);
        expect(phone.told.at(-1)?.near.map(({ props }) => props)).toStrictEqual([
          { id: fresh },
          { id: "other" },
          {},
        ]);
        expect([
          phone.inView()[0]?.querySelector("article") === before,
          document.activeElement === edit(),
        ]).toStrictEqual([true, true]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});
