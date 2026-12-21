import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Hook, Plugin } from "@usepico/kernel-api";
import { JobId } from "@usepico/jobs/api";
import { SessionId } from "@usepico/transcript/api";
import { cancelDescription, sendText, spawnedDescription, spawnText } from "./model-text.ts";

const sendTimeout = Duration.minutes(2);

const Spawned = Schema.TaggedStruct("Spawned", { session: SessionId, text: Schema.String });
const CwdNotFound = Schema.TaggedStruct("CwdNotFound", { cwd: Schema.String, text: Schema.String });
const ProfilesOff = Schema.TaggedStruct("ProfilesOff", { text: Schema.String });
const ProfileNotFound = Schema.TaggedStruct("ProfileNotFound", {
  profile: Schema.String,
  known: Schema.Array(Schema.String),
  text: Schema.String,
});
const Sent = Schema.TaggedStruct("Sent", { text: Schema.String });
const NotYourChild = Schema.TaggedStruct("NotYourChild", {
  child: Schema.String,
  text: Schema.String,
});
const Deleted = Schema.TaggedStruct("Deleted", { child: SessionId, text: Schema.String });

export const SessionsApi = Plugin.api("pico/sessions", {
  actions: {
    spawn: Action.command({
      description: spawnText.description,
      input: Schema.Struct({
        prompt: Schema.String,
        cwd: Schema.String,
        profile: Schema.optionalKey(Schema.String),
        session: SessionId.annotate({ description: spawnText.session }),
      }),
      output: Schema.Union([Spawned, CwdNotFound, ProfilesOff, ProfileNotFound]),
    }),
    send: Action.command({
      description: sendText.description,
      timeout: sendTimeout,
      input: Schema.Struct({
        child: Schema.String.annotate({ description: sendText.child }),
        prompt: Schema.String,
        session: SessionId.annotate({ description: sendText.session }),
      }),
      output: Schema.Union([Sent, NotYourChild, Deleted]),
    }),
    cancel: Action.command({
      description: cancelDescription,
      input: Schema.Struct({ job: JobId }),
      output: Schema.Null,
    }),
    children: Action.query({
      description:
        "Stream the parent and child of every child session that still exists, ordered by child. The first item is the current list; after a spawn or a child's delete, the next item is the whole new list. A reader that falls behind gets the newest list, not each list in between, and no item equals the one before it.",
      stream: true,
      output: Schema.Array(Schema.Struct({ parent: SessionId, child: SessionId })),
    }),
  },
  hooks: {
    spawned: Hook.define({
      description: spawnedDescription,
      value: Schema.Struct({ parent: SessionId, child: SessionId }),
      onFailure: "skip",
    }),
  },
});
