import * as Command from "effect/ui/Command";
import { SessionId } from "@usepico/transcript/api";
import { Drafts } from "@usepico/ui/client";

export class Restore extends Command.Service<Restore>()("pico/conversation-ui/Restore", {
  args: { session: SessionId },
}) {}

export const restore = Restore.toLayer(
  Drafts.useSync(
    (drafts) =>
      ({ session }) =>
        drafts.restore(session),
  ),
);
