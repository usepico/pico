import type * as Schema from "effect/Schema";
import type { Call } from "./call.ts";
import type { DeviceTree } from "./nodes.ts";

export type Outcome =
  | { readonly _tag: "Success"; readonly output: Schema.Json }
  | { readonly _tag: "Failure"; readonly error: Schema.Json };

export interface Host {
  render(tree: DeviceTree): void;
  call(id: string, call: Call): void;
  readonly saved: Schema.Json | undefined;
  save(value: Schema.Json): void;
}

export interface Instance {
  update(props: Schema.Json): void;
  result(id: string, outcome: Outcome): void;
  dispatch(event: string, value?: Schema.Json): void;
  resize(size: { readonly width: number; readonly height: number }): void;
  dispose(): void;
}

export type Component = (props: Schema.Json, host: Host) => Instance;
