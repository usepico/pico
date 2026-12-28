import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { SessionModel } from "@usepico/loop/api";
import { ModelRef } from "@usepico/models/api";
import { SessionId } from "@usepico/transcript/api";
import { Drafts, Entries, headOf } from "@usepico/ui/client";
import { ModelName } from "../ready-models.ts";

// model is null for a draft whose model the user has not chosen yet.
const Current = Schema.Union([
  Schema.Struct({ model: ModelRef, name: Schema.String }),
  Schema.Struct({ model: Schema.Null }),
]);
export type Current = typeof Current.Type;

export class CurrentModel extends Query.StreamService<CurrentModel>()(
  "pico/models-ui/CurrentModel",
  {
    args: { session: SessionId },
    success: Schema.NullOr(Current),
  },
) {}

const decode = Schema.decodeUnknownOption(SessionModel);

const named = (model: ModelRef) =>
  ModelName.changes({ provider: model.provider, model: model.model }).pipe(
    Stream.map((name) => ({
      model,
      name: Option.getOrElse(AsyncResult.value(name), () => model.model),
    })),
  );

// A session pico does not have yet keeps its model in the start of its draft.
export const currentModel = CurrentModel.toLayer(
  Effect.gen(function* () {
    const entries = yield* Entries;
    const drafts = yield* Drafts;
    return ({ session }: { readonly session: SessionId }) =>
      drafts.all.pipe(
        Stream.map(
          (all) => all.find((draft) => draft.session === headOf(all, session))?.start ?? null,
        ),
        Stream.map((start) => (start === null ? null : { model: start.model })),
        Stream.changesWith((a, b) => Equal.equals(a, b)),
        Stream.switchMap((chosen): Stream.Stream<Current | null, never, ModelName | Query.Cache> =>
          chosen === null
            ? Stream.switchMap(entries.latest(session, "model"), (entry) =>
                Option.match(decode(entry?.data), {
                  onNone: () => Stream.succeed(null),
                  onSome: ({ model }) => named(model),
                }),
              )
            : chosen.model === null
              ? Stream.succeed({ model: null })
              : named(chosen.model),
        ),
      );
  }),
);
