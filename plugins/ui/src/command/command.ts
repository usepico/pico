import * as Data from "effect/Data";
import type * as Effect from "effect/Effect";
import type * as Query from "effect/ui/Query";
import type { Where } from "../tabs/layout.ts";
import type { PanelId } from "../tabs/panel.ts";
import type { ShownTab } from "../tabs/tabs.ts";
import type { Services } from "../ui-plugin.ts";

export class CommandFailed extends Data.TaggedError("pico/ui/CommandFailed")<{
  readonly message: string;
}> {}

export interface Opened extends ShownTab {
  readonly where: Where;
  readonly from?: ShownTab;
  readonly focus?: true;
  readonly at?: unknown;
  readonly into?: PanelId;
}

export interface Command<Id extends string = string> {
  readonly id: Id;
  readonly label: string;
  readonly run: Effect.Effect<Opened | null, CommandFailed, Services | Query.Cache>;
}

export interface Ready {
  readonly plugin: string;
  readonly id: string;
  readonly label: string;
  readonly run: Effect.Effect<void, CommandFailed>;
}
