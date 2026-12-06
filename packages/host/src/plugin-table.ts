import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { ActionFailed, Invalid, type PluginId } from "@pico/plugin-api";
import type { Definition } from "./definition.ts";
import { isTable } from "./api/pico-toml.ts";
import { decoded } from "./plan.ts";

type Table = Readonly<Record<string, unknown>>;

export const tableOf = (value: unknown): Table => (isTable(value) ? value : {});

export const settingsIn = (table: Table): Table =>
  Object.fromEntries(Object.entries(table).filter(([key]) => key !== "enabled"));

export const accepted = (id: PluginId, definition: Definition, settings: Table) =>
  Effect.flatMap(decoded(definition.settings, settings), (result) =>
    Result.isSuccess(result)
      ? Effect.void
      : Effect.fail(
          new ActionFailed({
            reason: new Invalid({ message: `${id} rejects these settings: ${result.failure}` }),
          }),
        ),
  );
