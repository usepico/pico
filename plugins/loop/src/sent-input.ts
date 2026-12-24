import * as Effect from "effect/Effect";
import type { ImageRef } from "@usepico/images/api";
import { ActionFailed, type PluginName } from "@usepico/kernel-api";
import type { SessionId } from "@usepico/transcript/api";
import type { Input } from "./entry.ts";

interface Sent {
  readonly from: PluginName;
  readonly text: string;
  readonly images?: ReadonlyArray<ImageRef>;
}

// Deleting a session deletes its images, so an input holds none of another session's.
export const sentInput = (
  session: SessionId,
  { from, text, images = [] }: Sent,
): Effect.Effect<typeof Input.Type, ActionFailed> => {
  const foreign = images.find((image) => image.session !== session);
  return foreign === undefined
    ? Effect.succeed({ from, text, ...(images.length > 0 && { images }) })
    : ActionFailed.failed(
        `the image ${foreign.hash} belongs to session ${foreign.session}, not to ${session}`,
      );
};
