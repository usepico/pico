import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Struct from "effect/Struct";
import * as Query from "effect/ui/Query";
import { ModelRef, ModelsApi } from "@usepico/models/api";
import { Daemon } from "@usepico/ui/client";

export type ListedModel = (typeof ModelsApi.actions.list.output.Type)[number];

const ListFailed = Schema.Union([
  Schema.TaggedStruct("Offline", { reason: Schema.String }),
  Schema.TaggedStruct("Failed", { message: Schema.String }),
]);

export class ReadyModels extends Query.Service<ReadyModels>()("pico/models-ui/ReadyModels", {
  success: ModelsApi.actions.list.output,
  error: ListFailed,
  staleTime: Duration.infinity,
  persist: true,
  refetchInterval: (result) =>
    Option.exists(AsyncResult.error(result), ({ _tag }) => _tag === "Offline")
      ? Duration.seconds(1)
      : undefined,
}) {}

export const ModelId = Schema.Struct(Struct.omit(ModelRef.fields, ["effort"]));
export type ModelId = typeof ModelId.Type;

export const sameModel = (a: ModelId, b: ModelId) =>
  a.provider === b.provider && a.model === b.model;

// The name people read for a model, or its id while no list that names it is known. A model the held
// list leaves out may be of a provider that became ready since, so the list is read once more for it.
export class ModelName extends Query.StreamService<ModelName>()("pico/models-ui/ModelName", {
  args: ModelId,
  success: Schema.String,
  idleTimeToLive: Duration.zero,
}) {}

const modelNames = ModelName.toLayer((id: ModelId) => {
  const listedIn = (models: ReadonlyArray<ListedModel>) =>
    models.find((each) => sameModel(each, id));
  const nameIn = (list: AsyncResult.AsyncResult<ReadonlyArray<ListedModel>, unknown>) =>
    listedIn(Option.getOrElse(AsyncResult.value(list), () => []))?.name ?? id.model;
  return Stream.unwrap(
    Effect.gen(function* () {
      const held = yield* ReadyModels.peek({});
      if (AsyncResult.isSuccess(held) && !held.waiting && listedIn(held.value) === undefined)
        yield* ReadyModels.invalidate({});
      return Stream.concat(
        Stream.succeed(nameIn(held)),
        Stream.map(ReadyModels.changes({}), nameIn),
      );
    }),
  );
});

export const readyModels = modelNames.pipe(
  Layer.provideMerge(
    ReadyModels.toLayer(
      Daemon.useSync((daemon) => () => daemon.call(ModelsApi.actions.list, { ready: true })),
    ),
  ),
);

const effortLabels: ReadonlyMap<string, string> = new Map([
  ["minimal", "Minimal"],
  ["low", "Low"],
  ["medium", "Medium"],
  ["high", "High"],
  ["xhigh", "Extra high"],
  ["max", "Max"],
]);

export const effortLabel = (effort: string) => effortLabels.get(effort) ?? effort;

export const modelLabel = (name: string, effort: string | undefined) =>
  effort === undefined ? name : `${name} · ${effortLabel(effort)}`;
