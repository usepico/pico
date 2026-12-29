import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import type { ImageRef } from "@usepico/images/api";
import {
  ActionFailed,
  type ActionName,
  Actions,
  Hooks,
  Kernel,
  type KernelApi,
  type Uses,
} from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import type { SessionId } from "@usepico/transcript/api";
import { FilesToolsApi } from "./api.ts";
import { answerLimit, copyLimit } from "./limits.ts";
import { localOf, type Place, resolve } from "./paths.ts";
import { type Reader, ReaderAnswer, type ReaderInput } from "./reader.ts";
import { kindOf } from "./unreadable.ts";

interface Copy {
  readonly _tag: "Copy";
  readonly path: string;
  readonly copy: string;
}

type Source =
  | { readonly _tag: "Named"; readonly path: string }
  | Copy
  | {
      readonly _tag: "Images";
      readonly path: string;
      readonly text: string;
      readonly images: ReadonlyArray<ImageRef>;
    };

interface Request {
  readonly path: string;
  readonly offset?: number;
  readonly raw: boolean;
}

const decodeAnswer = Schema.decodeUnknownEffect(ReaderAnswer);

const answerOf = (reader: ActionName, input: ReaderInput, given: string) =>
  Effect.gen(function* () {
    const outcome = yield* Kernel.call(reader, input);
    if (outcome._tag === "Failure")
      return yield* ActionFailed.failed(outcome.message.replaceAll(input.path, () => given));
    return yield* Effect.mapError(decodeAnswer(outcome.output), ({ message }) =>
      ActionFailed.failed(
        `${given} cannot be read: ${reader} answered an output that does not match a reader's answer: ${message.replaceAll(/\s*\n\s*/gu, " ")}`,
      ),
    );
  });

const firstAnswer = (readers: ReadonlyArray<Reader>, input: ReaderInput, given: string) =>
  Effect.gen(function* () {
    for (const { read } of readers) {
      const answer = yield* answerOf(read, input, given);
      if (answer !== null) return { ...answer, read };
    }
    return undefined;
  });

const targetOf = (place: Place, text: string) =>
  Effect.gen(function* () {
    const local = localOf(place, text);
    const kind = local === undefined ? "missing" : yield* kindOf(local);
    const exists = kind === "file" || kind === "directory";
    return { kind, path: local !== undefined && exists ? local : text };
  });

const askedOf = Effect.fnUntraced(function* (
  place: Place,
  session: SessionId | undefined,
  { path: given, raw }: Request,
): Effect.fn.Return<
  Source,
  ActionFailed,
  Actions | Hooks | Kernel | Uses<typeof KernelApi.name | typeof LoopApi.name>
> {
  const plugins =
    session === undefined ? "all" : yield* Actions.call(LoopApi.actions["plugins-on"], { session });
  const readers = yield* Hooks.run(FilesToolsApi.hooks.readers, [], { plugins });
  const named = yield* targetOf(place, given);
  const answered: Array<ActionName> = [];
  let target = named;
  while (target.kind !== "special" && !(raw && target.kind === "file")) {
    const input = { path: target.path, raw, ...(session === undefined ? {} : { session }) };
    const answer = yield* firstAnswer(readers, input, given);
    if (answer === undefined) break;
    if ("images" in answer) {
      const { text, images } = answer;
      return { _tag: "Images", path: named.path, text, images };
    }
    answered.push(answer.read);
    if (answered.length > answerLimit)
      return yield* ActionFailed.failed(
        `${given} cannot be read: too many path answers from ${[...new Set(answered)].join(" and ")}; one read follows at most ${answerLimit}.`,
      );
    target = yield* targetOf({ home: place.home, cwd: undefined }, answer.path);
  }
  const last = answered.at(-1);
  if (last === undefined) return { _tag: "Named", path: yield* resolve(place, given) };
  if (target.kind !== "file")
    return yield* ActionFailed.failed(
      `${given} cannot be read: ${last} answered ${target.path}, which is not a readable file.`,
    );
  return { _tag: "Copy", path: named.path, copy: target.path };
});

const keyOf = ({ cwd }: Place, { path, raw }: Request) => JSON.stringify([cwd, path, raw]);

export interface Asked {
  copy?: Copy;
}

export const openedSource = Effect.fnUntraced(function* <A, E, R>(
  place: Place,
  asks: Map<string, Asked>,
  session: SessionId | undefined,
  request: Request,
  open: (path: string) => Effect.Effect<A, E, R>,
) {
  const key = keyOf(place, request);
  return yield* Effect.acquireUseRelease(
    Effect.sync(() => {
      const mine: Asked = (request.offset ?? 1) > 1 ? { ...asks.get(key) } : {};
      asks.delete(key);
      asks.set(key, mine);
      return mine;
    }),
    (mine) =>
      Effect.gen(function* () {
        const { copy } = mine;
        const last = copy !== undefined && (yield* kindOf(copy.copy)) === "file" ? copy : undefined;
        const source = last ?? (yield* askedOf(place, session, request));
        if (source._tag === "Images") return source;
        const file = source._tag === "Copy" ? source.copy : source.path;
        const opened = yield* open(file);
        if (source._tag === "Copy") {
          mine.copy = source;
          const copies = [...asks.keys()].filter((each) => asks.get(each)?.copy !== undefined);
          for (const oldest of copies.slice(0, -copyLimit)) asks.delete(oldest);
        }
        return { ...source, file, opened };
      }),
    (mine, exit) =>
      Effect.sync(() => {
        const kept = Exit.isSuccess(exit) && exit.value._tag === "Copy";
        if (!kept && asks.get(key) === mine) asks.delete(key);
      }),
  );
});
