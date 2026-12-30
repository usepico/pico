import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { warningsInto } from "@usepico/kernel/testing";
import { Links, UiPlugin } from "@usepico/ui/client";

type Link = Parameters<Parameters<typeof Links.on>[1]>[0];

const placed = (plugin: string, handler: (link: Link) => Link) => ({
  ...Links.on("final", handler),
  plugin,
});

const unclaimed: Link = { href: "src/app.ts:12", base: "/tmp/w", target: null };

const ran = (handlers: ReadonlyArray<ReturnType<typeof placed>>) =>
  Effect.gen(function* () {
    const warnings: Array<string> = [];
    const runner = yield* Links.runner.pipe(
      Effect.provideService(UiPlugin.Loaded, {
        changes: Stream.make({ handlers, commands: [], sidebars: [], tabs: [] }),
        openers: Stream.never,
      }),
    );
    const [link] = yield* runner(Stream.make(unclaimed)).pipe(
      Stream.take(1),
      Stream.runCollect,
      Effect.provide(warningsInto(warnings)),
    );
    return { link, warnings };
  });

const claims = (plugin: string, feature: string) =>
  placed(plugin, (link) =>
    link.target === null
      ? { ...link, target: { feature, props: { path: "/tmp/w/src/app.ts" } } }
      : link,
  );

describe("the links hook", () => {
  it.effect(
    "is pico/ui/links, and lets a plugin claim a link for a Feature under its own name",
    () =>
      Effect.gen(function* () {
        expect(Links.name).toBe("pico/ui/links");
        expect(yield* ran([claims("acme/notes-ui", "acme/notes-ui/note-page")])).toStrictEqual({
          link: {
            ...unclaimed,
            target: { feature: "acme/notes-ui/note-page", props: { path: "/tmp/w/src/app.ts" } },
          },
          warnings: [],
        });
      }),
  );

  it.effect(
    "gives the link to the first claim and skips a handler that overwrites it, with a warning",
    () =>
      Effect.gen(function* () {
        const overwriter = placed("acme/zz-ui", (link) => ({
          ...link,
          target: { feature: "acme/zz-ui/page", props: {} },
        }));
        const { link, warnings } = yield* ran([
          claims("acme/notes-ui", "acme/notes-ui/note-page"),
          overwriter,
        ]);
        expect(link?.target?.feature).toBe("acme/notes-ui/note-page");
        expect(warnings).toStrictEqual([
          "the pico/ui/links handler of acme/zz-ui failed; the hook goes on without it: it changed a target another handler had set",
        ]);
      }),
  );

  it.effect(
    "skips a handler that targets another plugin's Feature, and leaves the link unclaimed",
    () =>
      Effect.gen(function* () {
        const { link, warnings } = yield* ran([claims("acme/thief-ui", "pico/files-ui/file-page")]);
        expect(link).toStrictEqual(unclaimed);
        expect(warnings).toStrictEqual([
          "the pico/ui/links handler of acme/thief-ui failed; the hook goes on without it: it set the target pico/files-ui/file-page, which is outside acme/thief-ui/",
        ]);
      }),
  );

  it.effect("skips a handler that changes the href or the base", () =>
    Effect.gen(function* () {
      const { link, warnings } = yield* ran([
        placed("acme/rewrite-ui", (link) => ({ ...link, href: "other.ts", base: null })),
      ]);
      expect(link).toStrictEqual(unclaimed);
      expect(warnings).toStrictEqual([
        "the pico/ui/links handler of acme/rewrite-ui failed; the hook goes on without it: it changed the href or the base",
      ]);
    }),
  );

  it.effect("skips a handler that returns props the schema rejects", () =>
    Effect.gen(function* () {
      const { link, warnings } = yield* ran([
        placed("acme/fn-ui", (link) => ({
          ...link,
          target: { feature: "acme/fn-ui/page", props: () => 1 } as never,
        })),
      ]);
      expect(link).toStrictEqual(unclaimed);
      expect(warnings).toHaveLength(1);
    }),
  );
});
