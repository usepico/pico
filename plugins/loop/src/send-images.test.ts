import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ImageHash } from "@usepico/images/api";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import {
  answer,
  asUi,
  fable,
  I1,
  I2,
  readAll,
  runEnds,
  S1,
  S2,
  scriptedModels,
  shown,
  text,
  until,
} from "../test/loop.ts";

const { create, render, send } = LoopApi.actions;

const imageOf = (hash: string, session = S1) =>
  ({
    session,
    hash: ImageHash.make(hash.repeat(64)),
    mime: "image/png",
    width: 40,
    height: 30,
  }) as const;
const [first, second] = [imageOf("b"), imageOf("a")];
const part = (image: ReturnType<typeof imageOf>) => ({ type: "image", ...image });

const inputs = (entries: ReadonlyArray<{ readonly kind: string; readonly data: unknown }>) =>
  entries.filter(({ kind }) => kind === "input").map(({ data }) => data);

describe("send with images", () => {
  it.effect(
    "writes the references on the input, and the request and a render hold one user message with the text and then the images in their order; a resend answers Duplicate and writes nothing",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const message = {
          session: S1,
          id: I1,
          text: "why is it crooked?",
          images: [first, second],
        };
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            const sent = yield* Actions.call(send, message);
            yield* answer(models, text("The shelf leans."));
            const entries = yield* until(S1, runEnds(1));
            const rendered = yield* Actions.call(render, { session: S1 });
            const again = yield* Actions.call(send, message);
            return { sent, entries, rendered, again, after: yield* readAll(S1) };
          }),
        );
        const input = seen.entries.find(({ kind }) => kind === "input");
        expect(shown(seen.entries)[1]).toStrictEqual({
          kind: "input",
          key: I1,
          data: { from: "test/ui", text: "why is it crooked?", images: [first, second] },
        });
        const user = {
          role: "user",
          parts: [{ type: "text", text: "why is it crooked?" }, part(first), part(second)],
        };
        expect(models.seen.map(({ messages }) => messages)).toStrictEqual([[user]]);
        expect(seen.rendered).toMatchObject({ messages: [user, {}] });
        expect(seen.sent).toStrictEqual({ _tag: "Sent", seq: input?.seq });
        expect(seen.again).toStrictEqual({ _tag: "Duplicate", seq: input?.seq });
        expect(seen.after).toStrictEqual(seen.entries);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves an empty text out of the message beside an image, and keeps it without one, where an empty list of images writes the same entry as none",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const entries = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "", images: [first] });
            yield* answer(models, text("A shelf."));
            yield* until(S1, runEnds(1));
            yield* Actions.call(send, { session: S1, id: I2, text: "", images: [] });
            yield* answer(models, text("Yes?"));
            return yield* until(S1, runEnds(2));
          }),
        );
        expect(inputs(entries)).toStrictEqual([
          { from: "test/ui", text: "", images: [first] },
          { from: "test/ui", text: "" },
        ]);
        const users = models.seen.at(-1)?.messages.filter(({ role }) => role === "user");
        expect(users).toStrictEqual([
          { role: "user", parts: [part(first)] },
          { role: "user", parts: [{ type: "text", text: "" }] },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails for an image of another session, also beside one of its own, and writes nothing",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const other = imageOf("c", S2);
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            const before = yield* readAll(S1);
            const failed = yield* Effect.flip(
              Effect.andThen(
                Actions.call(send, { session: S1, id: I1, text: "Hi.", images: [first, other] }),
                Effect.die("it answered"),
              ),
            );
            return { before, failed, after: yield* readAll(S1) };
          }),
        );
        expect(seen.failed.reason._tag).toBe("Failed");
        expect(seen.failed.message).toContain(S2);
        expect(seen.after).toStrictEqual(seen.before);
      }).pipe(Effect.scoped),
  );
});
