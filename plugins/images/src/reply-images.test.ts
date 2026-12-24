import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { ImageHash } from "@usepico/images/api";
import { copyReplyImages } from "@usepico/images/reply-images";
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

// The reply hook's handler on a reply that names stuck.png, whose read never ends and cannot be
// interrupted, late.png, whose read ends after that of good.png, and slow.png, whose read never
// ends. stopped is done once the read of slow.png is interrupted.
const stuckReply = Effect.gen(function* () {
  const reading = yield* Deferred.make<void>();
  const goodRead = yield* Deferred.make<void>();
  const stopped = yield* Deferred.make<void>();
  const good = {
    session: S1,
    hash: ImageHash.make("a".repeat(64)),
    mime: "image/png",
    width: 4,
    height: 4,
  } as const;
  const handler = copyReplyImages("/home", (path) => {
    if (path === "/w/stuck.png") return Effect.uninterruptible(Effect.never);
    if (path === "/w/late.png")
      return Effect.as(Effect.andThen(Deferred.await(goodRead), Effect.yieldNow), {
        text: "",
        images: [good],
      });
    if (path === "/w/good.png")
      return Effect.as(Deferred.succeed(goodRead, undefined), { text: "", images: [good] });
    return Effect.andThen(Deferred.succeed(reading, undefined), Effect.never).pipe(
      Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
    );
  });
  const text = "![](stuck.png) ![](late.png) ![](good.png) ![](slow.png)";
  const fiber = yield* Effect.forkDetach(
    handler({ session: S1, cwd: "/w", content: [{ type: "text", text }], images: [] }),
  );
  yield* Deferred.await(reading);
  return { fiber, stopped };
});

const settle = Effect.repeat(Effect.yieldNow, { times: 100 });

const pathsOf = ({ images }: { readonly images?: ReadonlyArray<{ readonly path: string }> }) =>
  images?.map(({ path }) => path);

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
            const [first] = result.images ?? [];
            expect(result.images).toStrictEqual([
              {
                path: shot,
                session: S1,
                hash: first?.hash,
                mime: "image/png",
                width: 40,
                height: 20,
              },
              {
                path: dot,
                session: S1,
                hash: result.images?.[1]?.hash,
                mime: "image/png",
                width: 4,
                height: 4,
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
    "are found from the session's cwd, the home folder, a path with a space and a percent-encoded one, and a file whose name holds a percent sign goes before its decoded name",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/project`;
        for (const folder of [`${cwd}/out`, `${dir}/home`, `${dir}/my shots`])
          yield* makeFolder(folder);
        const files = {
          [`${cwd}/out/a.png`]: 1,
          [`${dir}/home/h.png`]: 2,
          [`${dir}/my shots/s.png`]: 3,
          [`${cwd}/out/b%20c.png`]: 4,
          [`${cwd}/out/b c.png`]: 5,
          [`${cwd}/out/50%.png`]: 6,
        };
        for (const [path, width] of Object.entries(files))
          yield* writeBytes(path, yield* drawn(plain(width, 1)));
        const said = [
          "![](./out/a.png)",
          "![](out/a.png)",
          "![](~/h.png)",
          `![](<${dir}/my shots/s.png>)`,
          `![](${dir}/my%20shots/s.png)`,
          "![](out/b%20c.png)",
          "![](out/50%.png)",
        ].join("\n");
        const { images } = yield* withReplies(dir, (models) => replied(models, cwd, said));
        expect(
          images?.map((image) => [image.path, (image as unknown as { width: number }).width]),
        ).toStrictEqual([
          ["./out/a.png", 1],
          ["out/a.png", 1],
          ["~/h.png", 2],
          [`${dir}/my shots/s.png`, 3],
          [`${dir}/my%20shots/s.png`, 3],
          ["out/b%20c.png", 4],
          ["out/50%.png", 6],
        ]);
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

  it.effect("copy nothing for a path in code or a reply without images", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* writeBytes(`${dir}/a.png`, yield* drawn(plain(4, 4)));
      const said = "`![x](a.png)`\n\n```\n![x](a.png)\n```\n\nSee a.png";
      const result = yield* withReplies(dir, (models) => replied(models, dir, said));
      expect(result).not.toHaveProperty("images");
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

  it.effect(
    "that are copied within 5 seconds stay, in the reply's order, when the read of another one hangs and cannot be interrupted, and the reads still going are stopped",
    () =>
      Effect.gen(function* () {
        const { fiber, stopped } = yield* stuckReply;
        yield* TestClock.adjust("5 seconds");
        yield* settle;
        expect(yield* Deferred.isDone(stopped)).toBe(true);
        const exit = fiber.pollUnsafe();
        expect(exit).toMatchObject({
          _tag: "Success",
          value: { images: [{ path: "late.png" }, { path: "good.png" }] },
        });
      }),
  );

  it.effect("stop being copied when the handler is interrupted, though a read hangs", () =>
    Effect.gen(function* () {
      const { fiber, stopped } = yield* stuckReply;
      fiber.interruptUnsafe();
      yield* settle;
      expect(yield* Deferred.isDone(stopped)).toBe(true);
      expect(fiber.pollUnsafe()).toMatchObject({ _tag: "Failure" });
    }),
  );
});
