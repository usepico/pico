import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { SessionId } from "@usepico/transcript/api";

export class SessionTree extends Feature.Service<SessionTree>()("pico/sessions/tree", {
  props: Schema.Struct({}),
}) {}

export class SessionChat extends Feature.Service<SessionChat>()("pico/sessions/chat", {
  props: Schema.Struct({ session: SessionId }),
}) {}
