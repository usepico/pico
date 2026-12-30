import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { black, colours, drawn, plain, quarters } from "@usepico/images/testing";
import { LoopApi } from "@usepico/loop/api";
import {
  kept,
  link,
  makeFolder,
  read,
  remove,
  removeFile,
  replied,
  S1,
  tempDir,
  withReplies,
  writeBytes,
} from "../test/images.ts";

const pathsOf = ({ embeds }: { readonly embeds?: ReadonlyArray<{ readonly path: string }> }) =>
  embeds?.map(({ path }) => path);

describe("the local images of a reply", () => {
  it.effect(
    "are copied as the reply is written, once per path in the reply's order, so its references read the picture after the file is overwritten or gone, until the session is deleted",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const [shot, dot] = [`${dir}/shot.png`, `${dir}/dot.png`];
        yield* writeBytes(shot, yield* drawn(quarters(40, 20)));
        yield* writeBytes(dot, yield* drawn(plain(4, 4)));
        const said = `Here: ![shot](${shot}) and ![dot](${dot}) and ![shot](${shot})`;
        yield* withReplies(dir, (models) =>
          Effect.gen(function* () {
            const result = yield* replied(models, dir, said);
            expect(result.content).toStrictEqual([{ type: "text", text: said }]);
            const [first, second] = (result.embeds ?? []).map(
              ({ data }) => data as { hash: string },
            );
            expect(result.embeds).toStrictEqual([
              {
                path: shot,
                type: "pico/images-ui/image",
                data: { session: S1, hash: first?.hash, mime: "image/png", width: 40, height: 20 },
              },
              {
                path: dot,
                type: "pico/images-ui/image",
                data: { session: S1, hash: second?.hash, mime: "image/png", width: 4, height: 4 },
              },
            ]);
            yield* writeBytes(shot, yield* drawn(plain(40, 20)));
            yield* removeFile(dot);
            const ref = { session: S1, hash: first?.hash ?? "" } as Parameters<typeof read>[0];
            const { data } = yield* read(ref);
            expect(yield* colours(new Uint8Array(data))).toStrictEqual([
              [255, 0, 0, 255],
              [0, 255, 0, 255],
              [0, 0, 255, 255],
              [255, 255, 255, 255],
            ]);
            yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
            yield* remove(S1);
            expect(yield* kept(dir)).toStrictEqual([]);
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leave out what is no image file, a file over 20 MiB, a device and every destination with a scheme, and keep the ones beside them",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeBytes(`${dir}/good.png`, yield* drawn(plain(4, 4)));
        yield* writeBytes(`${dir}/text.png`, new TextEncoder().encode("no picture"));
        const large = new Uint8Array(20 * 1024 * 1024 + 1);
        large.set(yield* drawn(plain(4, 4)));
        yield* writeBytes(`${dir}/large.png`, large);
        yield* makeFolder(`${dir}/folder.png`);
        yield* makeFolder(`${dir}/https:`);
        yield* writeBytes(`${dir}/https:/a.png`, yield* drawn(plain(4, 4)));
        yield* link(`${dir}/good.png`, `${dir}/link.png`);
        const said = [
          "text.png",
          "missing.png",
          "folder.png",
          "large.png",
          "/dev/zero",
          "",
          "https:/a.png",
          `file://${dir}/good.png`,
          "link.png",
          "good.png",
        ]
          .map((path) => `![x](${path})`)
          .join(" ");
        const result = yield* withReplies(dir, (models) => replied(models, dir, said));
        expect(pathsOf(result)).toStrictEqual(["link.png", "good.png"]);
        expect(result.content).toStrictEqual([{ type: "text", text: said }]);
      }).pipe(Effect.scoped),
  );

  it.effect("find a path that starts with ~/ in the home folder of pico, not of the cwd", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* makeFolder(`${dir}/home`);
      yield* writeBytes(`${dir}/home/h.png`, yield* drawn(plain(4, 4)));
      yield* makeFolder(`${dir}/cwd`);
      const result = yield* withReplies(dir, (models) =>
        replied(models, `${dir}/cwd`, "![](~/h.png) ![](~/none.png)"),
      );
      expect(pathsOf(result)).toStrictEqual(["~/h.png"]);
    }).pipe(Effect.scoped),
  );

  it.effect("copy nothing for a path in code or a reply without images", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* writeBytes(`${dir}/a.png`, yield* drawn(plain(4, 4)));
      const said = "`![x](a.png)`\n\n```\n![x](a.png)\n```\n\nSee a.png";
      const result = yield* withReplies(dir, (models) => replied(models, dir, said));
      expect(result).not.toHaveProperty("embeds");
      expect(yield* kept(dir)).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("that are copied within 5 seconds stay when another one is not", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* writeBytes(`${dir}/small.png`, yield* drawn(plain(4, 4)));
      yield* writeBytes(`${dir}/huge.png`, black(8192));
      const result = yield* withReplies(dir, (models) =>
        Effect.gen(function* () {
          const replying = yield* Effect.forkChild(
            replied(models, dir, "![](huge.png) ![](small.png)"),
          );
          const copied = Effect.map(kept(dir), (names) =>
            names.some((name) => /\/[0-9a-f]{64}$/u.test(name)),
          );
          yield* Effect.repeat(copied, { until: (done) => done });
          yield* TestClock.adjust("4999 millis");
          expect(replying.pollUnsafe()).toBeUndefined();
          yield* TestClock.adjust("1 millis");
          return yield* Fiber.join(replying);
        }),
      );
      expect(pathsOf(result)).toStrictEqual(["small.png"]);
    }).pipe(Effect.scoped),
  );
});
