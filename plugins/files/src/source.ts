import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { ImageRef } from "@usepico/images/api";
import {
  ActionFailed,
  type ActionName,
  Hooks,
  Kernel,
  type KernelApi,
  type Uses,
} from "@usepico/kernel-api";
import { FilesApi } from "./api.ts";
import { answerLimit, copyLimit } from "./limits.ts";
import { localOf, type Place, resolve } from "./paths.ts";
import { type Reader, ReaderAnswer, type ReaderInput } from "./reader.ts";
import { kindOf } from "./unreadable.ts";

export interface Copy {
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
  session: string | undefined,
  { path: given, raw }: Request,
): Effect.fn.Return<Source, ActionFailed, Hooks | Kernel | Uses<typeof KernelApi.name>> {
  const readers = yield* Hooks.run(FilesApi.hooks.readers, []);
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

export const sourceOf = Effect.fnUntraced(function* (
  place: Place,
  copies: Map<string, Copy>,
  session: string | undefined,
  request: Request,
) {
  const key = keyOf(place, request);
  const last = copies.get(key);
  if ((request.offset ?? 1) > 1 && last !== undefined && (yield* kindOf(last.copy)) === "file")
    return last;
  copies.delete(key);
  const source = yield* askedOf(place, session, request);
  if (source._tag !== "Copy") return source;
  copies.set(key, source);
  const [oldest] = copies.keys();
  if (copies.size > copyLimit && oldest !== undefined) copies.delete(oldest);
  return source;
});
