// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { property } from "@usepico/kernel/testing";
import { type BytesShown, FileView, FileViewer, FilesUi } from "@usepico/files-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { disk, found, nth, quiet, settled, sha256Of, show } from "../test/page.ts";

const type = "acme/grow-ui/grow";

// A plugin as another author writes it: it keeps every byte array FileViewer.bytes gives it, and may change it.
const growUi = (meddle?: (data: Uint8Array) => void) => {
  const calls: Array<BytesShown> = [];
  const plugin = UiPlugin.define(UiPlugin.api("acme/grow-ui", { features: [FileView(type)] }), {
    features: FileView(type).toLayer(
      FileViewer.bytes((h, shown) => {
        calls.push(shown);
        meddle?.(shown.data);
        return h.p(`${shown.file.version}`);
      }),
    ),
    hooks: [FilesUi.offer(type, () => true, { order: -1 })],
  });
  return { plugin, calls };
};

const encode = (text: string) => new TextEncoder().encode(text);
const concat = (...parts: ReadonlyArray<Uint8Array>) =>
  Uint8Array.from(parts.flatMap((part) => [...part]));
const path = "/w/app.log";

describe("a page over a file that grew", () => {
  it.effect("asks for what follows the bytes it holds, and shows the whole file", () =>
    Effect.gen(function* () {
      const { plugin, calls } = growUi();
      const world = yield* disk;
      const first = encode("one\n");
      yield* world.file(path, first);
      yield* world.state(path, found(path, first.length, 1, "v1"));
      yield* show({ path }, world, [plugin]);
      yield* settled(() => calls.at(-1)?.hash === sha256Of(first));

      const second = concat(first, encode("two\n"));
      yield* world.file(path, second);
      yield* world.state(path, found(path, second.length, 2, "v2"));
      yield* settled(() => calls.at(-1)?.hash === sha256Of(second));
      expect(world.reads.map(({ known }) => known)).toStrictEqual([
        undefined,
        { hash: sha256Of(first), length: first.length },
      ]);
      expect(calls.at(-1)?.data).toStrictEqual(second);
      expect(calls.at(-1)?.hash).toBe(sha256Of(second));
    }),
  );

  it.effect("keeps the whole part on the device when it joined what was added", () =>
    Effect.gen(function* () {
      const { plugin, calls } = growUi();
      const world = yield* disk;
      const first = encode("one\n");
      yield* world.file(path, first);
      yield* world.state(path, found(path, first.length, 1, "v1"));
      yield* show({ path }, world, [plugin]);
      yield* settled(() => calls.at(-1)?.hash === sha256Of(first));
      const second = concat(first, encode("two\n"));
      yield* world.file(path, second);
      yield* world.state(path, found(path, second.length, 2, "v2"));
      yield* settled(() => calls.at(-1)?.hash === sha256Of(second));
      yield* settled(() => world.kept.get(path)?.get("bytes")?.meta === sha256Of(second));
      expect(world.reads.map(({ known }) => known?.length)).toStrictEqual([
        undefined,
        first.length,
      ]);
      expect(world.kept.get(path)?.get("bytes")?.data).toStrictEqual(second);
    }),
  );

  it.effect("reads the file again in full when a view changed the bytes it was given", () =>
    Effect.gen(function* () {
      const { plugin, calls } = growUi((data) => {
        if (data.length === 4) data.fill(0);
      });
      const world = yield* disk;
      const first = encode("one\n");
      yield* world.file(path, first);
      yield* world.state(path, found(path, 4, 1, "v1"));
      yield* show({ path }, world, [plugin]);
      yield* settled(() => calls.at(-1)?.hash === sha256Of(first));

      const second = concat(first, encode("two\n"));
      yield* world.file(path, second);
      yield* world.state(path, found(path, 8, 2, "v2"));
      yield* settled(() => calls.at(-1)?.hash === sha256Of(second));
      expect(world.reads.map(({ known }) => known?.length)).toStrictEqual([
        undefined,
        4,
        undefined,
      ]);
      expect(calls.at(-1)?.data).toStrictEqual(second);
    }),
  );

  it.effect(
    "never holds bytes that were joined for a version that was replaced before they were shown",
    () =>
      Effect.gen(function* () {
        const { plugin, calls } = growUi();
        const world = yield* disk;
        const first = encode("one\n");
        yield* world.file(path, first);
        yield* world.state(path, found(path, 4, 1, "v1"));
        yield* show({ path }, world, [plugin]);
        yield* settled(() => calls.at(-1)?.hash === sha256Of(first));

        world.hold(true);
        const second = concat(first, encode("two\n"));
        yield* world.file(path, second);
        yield* world.state(path, found(path, 8, 2, "v2"));
        yield* settled(() => world.held.length === 1);
        const third = concat(second, encode("three\n"));
        yield* world.file(path, third);
        yield* world.state(path, found(path, 14, 3, "v3"));
        yield* settled(() => world.held.length === 2);
        yield* nth(world.held, 0).answer(second);
        yield* quiet;
        yield* nth(world.held, 1).answer(third);
        yield* settled(() => calls.at(-1)?.hash === sha256Of(third));
        expect(nth(world.held, 1).input.known).toStrictEqual({
          hash: sha256Of(first),
          length: first.length,
        });
        expect(calls.at(-1)?.data).toStrictEqual(third);
      }),
  );

  it.effect("shows a character whose bytes came in two writes once it is whole", () =>
    Effect.gen(function* () {
      const { plugin, calls } = growUi();
      const world = yield* disk;
      const all = encode("日志\n");
      const cut = all.slice(0, 4);
      yield* world.file(path, cut);
      yield* world.state(path, found(path, cut.length, 1, "v1"));
      yield* show({ path }, world, [plugin]);
      yield* settled(() => calls.at(-1)?.hash === sha256Of(cut));
      yield* world.file(path, all);
      yield* world.state(path, found(path, all.length, 2, "v2"));
      yield* settled(() => calls.at(-1)?.hash === sha256Of(all));
      expect(new TextDecoder().decode(calls.at(-1)?.data)).toBe("日志\n");
    }),
  );
});

const Op = Schema.Union([
  Schema.TaggedStruct("append", {
    bytes: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }))).check(
      Schema.isMaxLength(5),
    ),
  }),
  Schema.TaggedStruct("cut", {
    keep: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 })),
  }),
  Schema.TaggedStruct("rewrite", {
    bytes: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }))).check(
      Schema.isMaxLength(20),
    ),
  }),
  Schema.TaggedStruct("replace", {
    byte: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 })),
    tail: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
  }),
  Schema.TaggedStruct("sameLength", {
    byte: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 })),
  }),
]);

const next = (file: Uint8Array, op: typeof Op.Type): Uint8Array<ArrayBuffer> => {
  switch (op._tag) {
    case "append":
      return concat(file, Uint8Array.from(op.bytes));
    case "cut":
      return file.slice(0, Math.floor((file.length * op.keep) / 9));
    case "rewrite":
      return Uint8Array.from(op.bytes);
    case "replace":
      return concat(Uint8Array.of(op.byte), file.slice(1), new Uint8Array(op.tail).fill(op.byte));
    case "sameLength":
      return file.map((byte) => (byte + op.byte + 1) % 256);
  }
};

describe("the bytes of a page", () => {
  it.effect.prop(
    "equal the file once it rests after any sequence of appends, cuts, rewrites, replacements and same-length rewrites, some of them following the last without a rest, and were each a version of it",
    [Schema.Array(Op).check(Schema.isMaxLength(10)), Schema.Array(Schema.Boolean)],
    ([ops, rests]) =>
      Effect.gen(function* () {
        const { plugin, calls } = growUi();
        const world = yield* disk;
        let file = encode("start");
        const versions = new Set([sha256Of(file)]);
        yield* world.file(path, file);
        yield* world.state(path, found(path, file.length, 1, "v1"));
        yield* show({ path }, world, [plugin]);
        yield* settled(() => calls.at(-1)?.hash === sha256Of(file));
        let version = 1;
        for (const [at, op] of ops.entries()) {
          file = next(file, op);
          version += 1;
          versions.add(sha256Of(file));
          yield* world.file(path, file);
          yield* world.state(path, found(path, file.length, version, `v${version}`));
          if (rests[at] !== false) {
            yield* settled(() => calls.at(-1)?.hash === sha256Of(file));
            expect(calls.at(-1)?.data).toStrictEqual(file);
          }
        }
        yield* settled(() => calls.at(-1)?.hash === sha256Of(file));
        expect(calls.at(-1)?.data).toStrictEqual(file);
        expect(calls.every(({ data }) => versions.has(sha256Of(data)))).toBe(true);
      }),
    property({ runs: 100, dailyRuns: 2_000, size: 30 }),
  );
});
