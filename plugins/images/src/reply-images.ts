import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type { LoopApi } from "@usepico/loop/api";
import type { SessionId } from "@usepico/transcript/api";
import type { ImageRef, ImagesApi } from "./api.ts";
import { destinations } from "./destinations.ts";

type Reply = typeof LoopApi.hooks.reply.value.Type;

type ReadFile<E, R> = (
  path: string,
  session: SessionId,
) => Effect.Effect<(typeof ImagesApi.actions)["read-file"]["output"]["Type"], E, R>;

const budget = Duration.seconds(5);

const hasScheme = (destination: string) => /^[a-z][a-z\d+.-]*:/iu.test(destination);

const percentDecoded = (destination: string) => {
  try {
    return decodeURIComponent(destination);
  } catch {
    return destination;
  }
};

// Adds to a reply's images a copy of each local image its text shows. One that is no image file, or
// is not copied when the budget ends, is left out.
export const copyReplyImages =
  <E, R>(homedir: string, readFile: ReadFile<E, R>) =>
  (reply: Reply) =>
    Effect.gen(function* () {
      const paths = new Set(
        reply.content.flatMap((part) => (part.type === "text" ? destinations(part.text) : [])),
      );
      const copies = new Map<string, ImageRef>();
      const located = (path: string) => {
        if (path.startsWith("~/")) return `${homedir}/${path.slice(2)}`;
        return path.startsWith("/") ? path : `${reply.cwd}/${path}`;
      };
      const copy = Effect.fnUntraced(function* (path: string) {
        for (const file of new Set([located(path), located(percentDecoded(path))])) {
          const [image] = (yield* readFile(file, reply.session))?.images ?? [];
          if (image === undefined) continue;
          copies.set(path, image);
          return;
        }
      });
      const copying = Effect.forEach(
        [...paths].filter((path) => !hasScheme(path)),
        (path) =>
          Effect.catchCause(copy(path), (cause) =>
            Effect.logWarning(`the image ${path} of a reply stays a link`, cause),
          ),
        { concurrency: 4, discard: true },
      );
      // Opening a file on a hung mount cannot be interrupted, so nothing waits for the copying to end.
      yield* Effect.acquireUseRelease(
        Effect.forkDetach(copying),
        (fiber) => Effect.timeoutOption(Fiber.join(fiber), budget),
        (fiber) => Effect.sync(() => fiber.interruptUnsafe()),
      );
      const images = [...paths].flatMap((path) => {
        const image = copies.get(path);
        return image === undefined ? [] : [{ path, ...image }];
      });
      return { ...reply, images: [...reply.images, ...images] };
    });
