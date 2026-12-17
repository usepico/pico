import * as Schema from "effect/Schema";
import { Call } from "@usepico/ui-api";

export const View = Schema.Struct({ title: Schema.String, call: Call });
export type View = typeof View.Type;
