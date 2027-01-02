// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";
import { tempDir } from "@usepico/kernel/testing";
import { SessionId } from "@usepico/transcript/api";
import {
  deviceStore,
  item,
  registerStackHooks,
  showOver,
  stackKey,
  stored,
} from "../../../test/stack.ts";

registerStackHooks();

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

type Phone = Effect.Success<ReturnType<typeof showOver>>;

// What the page in view of the phone holds of its place: the place it found when it mounted.
const found = (phone: Phone) =>
  phone.inView().map((page) => page.querySelector("article")?.getAttribute("data-kept") ?? null);

// The reader scrolls the page in view to a place.
const scrollTo = (phone: Phone, place: { readonly top: number }) =>
  phone
    .inView()[0]
    ?.querySelector("article")
    ?.dispatchEvent(new CustomEvent("acme-keep", { detail: place }));

const idsOf = (phone: Phone) => phone.shown().map((page) => page.dataset["tab"]);

const file = Effect.map(tempDir, (dir) => `${dir}/device.db`);

describe("the places of the phone's pages", () => {
  it.effect("come back after the app is ended and started again, each page at its own place", () =>
    Effect.gen(function* () {
      const device = yield* file;
      const first = yield* showOver(device);
      yield* first.open(item("a"));
      scrollTo(first, { top: 900 });
      yield* first.open(item("b"));
      first.button("Back")?.click();
      first.endSlides();
      yield* first.open(item("c"));
      scrollTo(first, { top: 300 });
      yield* stored((json) => json.includes('"c"'));
      yield* first.close;

      const second = yield* showOver(device);
      yield* second.open(item("c"));
      expect(idsOf(second)).toStrictEqual(["home", "page-1", "page-3"]);
      expect(found(second)).toStrictEqual([encode({ top: 300 })]);
      second.button("Back")?.click();
      second.endSlides();
      expect(found(second)).toStrictEqual([encode({ top: 900 })]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "start again when a closed page's content is opened again, also after the app was ended in between",
    () =>
      Effect.gen(function* () {
        const device = yield* file;
        const first = yield* showOver(device);
        yield* first.open(item("a"));
        scrollTo(first, { top: 900 });
        yield* first.places.written;
        first.button("Back")?.click();
        first.endSlides();
        yield* first.open(item("a"));
        expect(idsOf(first)).toStrictEqual(["home", "page-2"]);
        expect(found(first)).toStrictEqual([null]);
        scrollTo(first, { top: 120 });
        yield* stored((json) => json.includes("page-2"));
        yield* first.close;

        const second = yield* showOver(device);
        yield* second.open(item("a"));
        expect(idsOf(second)).toStrictEqual(["home", "page-2"]);
        expect(found(second)).toStrictEqual([encode({ top: 120 })]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "are gone for a page that was closed when the app ended, whose id the next page takes",
    () =>
      Effect.gen(function* () {
        const device = yield* file;
        const first = yield* showOver(device);
        yield* first.open(item("a"));
        yield* first.open(item("b"));
        scrollTo(first, { top: 500 });
        yield* first.places.written;
        first.button("Back")?.click();
        first.endSlides();
        yield* first.close;

        const second = yield* showOver(device);
        yield* second.open(item("b"));
        expect(idsOf(second)).toStrictEqual(["home", "page-1", "page-2"]);
        expect(found(second)).toStrictEqual([null]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "are gone for the pages above the session list when the stored stack cannot be read",
    () =>
      Effect.gen(function* () {
        const device = yield* file;
        const store = yield* KeyValueStore.KeyValueStore;
        const first = yield* showOver(device);
        yield* first.open(item("a"));
        scrollTo(first, { top: 900 });
        yield* first.places.written;
        yield* first.close;

        yield* store.set(stackKey, "[{");
        const second = yield* showOver(device);
        expect(idsOf(second)).toStrictEqual(["home"]);
        yield* second.open(item("a"));
        expect(found(second)).toStrictEqual([null]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("the page of a draft that moved keeps its id, and the next page does not take it", () =>
    Effect.gen(function* () {
      const [old, fresh] = ["01KDVDNA006WS0A7AS7VS1T4T1", "01KDVDNA006WS0A7AS7VS1T4T2"];
      const device = yield* file;
      const first = yield* showOver(device);
      yield* first.open(item(old));
      scrollTo(first, { top: 900 });
      yield* first.drafts.update(SessionId.make(old), (draft) => ({ ...draft, text: "hello" }));
      yield* first.drafts.move(SessionId.make(old), SessionId.make(fresh));
      yield* stored((json) => json.includes(fresh) && !json.includes(old));
      yield* first.open(item("b"));
      expect(idsOf(first)).toStrictEqual(["home", "page-1", "page-2"]);
      expect(found(first)).toStrictEqual([null]);
      yield* stored((json) => json.includes('"b"'));
      yield* first.close;

      const second = yield* showOver(device);
      yield* second.open(item("c"));
      expect(idsOf(second)).toStrictEqual(["home", "page-1", "page-2", "page-3"]);
      expect(found(second)).toStrictEqual([null]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});
