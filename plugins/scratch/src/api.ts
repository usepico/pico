import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";

export const ScratchApi = Plugin.api("pico/scratch", {
  actions: {
    prune: Action.define({
      description:
        "Delete the scratch directories of the sessions that have been archived for archivedForDays days or more. The session and its transcript stay. A session that is unarchived, or was never archived, or is archived for less, keeps its directory, and so does one that is unarchived before this call has decided on it. Once the call has decided on a directory it deletes that directory whole, also when the session is unarchived after that or a Stop ends the call; a Stop leaves the directories it has not begun on. Answers deleted, the directories that are gone now, and failed, those it could not delete: it goes on with the others, and what it could not delete is removed by the hourly sweep or by a call again. Calling it again is safe, also after a crash in the middle, though deleted then counts only what that call deleted. Not a tool for a model, and pico deletes nothing of this kind on its own: pico/retention calls it when its automation runs.",
      timeout: Duration.hours(2),
      input: Schema.Struct({
        archivedForDays: Schema.Int.check(Schema.isGreaterThan(0)),
      }),
      output: Schema.Struct({ deleted: Schema.Int, failed: Schema.Int }),
    }),
  },
});
