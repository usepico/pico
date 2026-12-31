import * as Schema from "effect/Schema";
import * as Query from "effect/ui/Query";
import { SessionId } from "@usepico/transcript/api";
import { Mark } from "@usepico/unread/api";

const MarkList = Schema.Array(Schema.Struct({ session: SessionId, mark: Mark }));
export type Marked = typeof MarkList.Type;

export class Marks extends Query.StreamService<Marks>()("pico/workspaces-ui/Marks", {
  success: MarkList,
  error: Schema.String,
  persist: true,
}) {}
