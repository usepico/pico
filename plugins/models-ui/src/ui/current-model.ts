import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { SessionModel } from "@usepico/loop/api";
import { ModelRef } from "@usepico/models/api";
import { SessionId } from "@usepico/transcript/api";
import { Entries } from "@usepico/ui/client";
import { ModelName } from "../ready-models.ts";

const Current = Schema.Struct({ model: ModelRef, name: Schema.String });

export class CurrentModel extends Query.StreamService<CurrentModel>()(
  "pico/models-ui/CurrentModel",
  {
    args: { session: SessionId },
    success: Schema.NullOr(Current),
  },
) {}

const decode = Schema.decodeUnknownOption(SessionModel);

export const currentModel = CurrentModel.toLayer(
  Entries.useSync(
    (entries) =>
      ({ session }: { readonly session: SessionId }) =>
        Stream.switchMap(entries.latest(session, "model"), (entry) =>
          Option.match(decode(entry?.data), {
            onNone: () => Stream.succeed(null),
            onSome: ({ model }) =>
              ModelName.changes({ provider: model.provider, model: model.model }).pipe(
                Stream.map((name) => ({
                  model,
                  name: Option.getOrElse(AsyncResult.value(name), () => model.model),
                })),
              ),
          }),
        ),
  ),
);
