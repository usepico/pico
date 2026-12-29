import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { type Script, tempDir, withKernel } from "@usepico/kernel/testing";
import { Actions } from "@usepico/kernel-api";
import { filesUi } from "@usepico/files-ui";
import { FilesUiApi } from "@usepico/files-ui/api";
import ui from "@usepico/ui";

export interface Place {
  readonly dir: string;
  readonly home: string;
}

// A kernel with pico/files-ui, whose home folder is dir/home, and a script that gets both folders.
export const withFilesUi = <A>(script: (place: Place) => Script<A>) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const home = `${dir}/home`;
    yield* Effect.promise(() => Bun.write(`${home}/.keep`, ""));
    return yield* withKernel(
      [
        ["ui", ui],
        ["files-ui", filesUi],
      ],
      script({ dir, home }),
      {
        dir,
        homedir: home,
      },
    );
  });

// The items of a stream as they arrive, and a wait until one of them holds, in real time.
const collected = <A, E>(stream: Stream.Stream<A, E>) =>
  Effect.gen(function* () {
    const items: Array<A> = [];
    const failures: Array<E> = [];
    const fiber = yield* Effect.forkScoped(
      Stream.runForEach(stream, (item) => Effect.sync(() => void items.push(item))).pipe(
        Effect.catch((failed) => Effect.sync(() => void failures.push(failed))),
      ),
    );
    yield* Effect.addFinalizer(() => Fiber.interrupt(fiber));
    const next = (from: number, within: Duration.Input, holds: (item: A) => boolean) =>
      Effect.gen(function* () {
        const until = Date.now() + Duration.toMillis(Duration.fromInputUnsafe(within));
        for (;;) {
          const found = items.slice(from).find(holds);
          if (found !== undefined) return found;
          if (Date.now() > until)
            return yield* Effect.die(
              new Error(
                `no item held within ${Duration.format(Duration.fromInputUnsafe(within))}; got ${Formatter.format(items.slice(from))}`,
              ),
            );
          yield* Effect.sleep("10 millis");
        }
      });
    return { items, failures, next };
  });

export const watched = (path: string) =>
  Effect.flatMap(Actions.subscribe(FilesUiApi.actions.watch, { path }), collected);

export const listed = (path: string) =>
  Effect.flatMap(Actions.subscribe(FilesUiApi.actions.list, { path }), collected);
