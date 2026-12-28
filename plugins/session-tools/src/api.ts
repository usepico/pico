import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { ModelRef } from "@usepico/models/api";
import { SessionId } from "@usepico/transcript/api";
import { sendText, spawnText } from "./model-text.ts";

// Longer than the calls spawn makes in turn: a profile assignment, pico/sessions/spawn and a title.
const spawnTimeout = Duration.seconds(45);
const sendTimeout = Duration.seconds(130);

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

export const SessionToolsApi = Plugin.api("pico/session-tools", {
  actions: {
    spawn: Action.define({
      description: spawnText.description,
      timeout: spawnTimeout,
      input: Schema.Struct({
        prompt: Schema.String,
        cwd: Schema.String,
        title: Schema.String.annotate({ description: spawnText.title }),
        profile: Schema.optionalKey(Schema.String),
        model: Schema.optionalKey(
          Schema.Struct(ModelRef.fields).annotate({ description: spawnText.model }),
        ),
        session: SessionId.annotate({ description: spawnText.session }),
      }),
      output: Schema.Union([Spawned, CwdNotFound, ProfilesOff, ProfileNotFound]),
    }),
    send: Action.define({
      description: sendText.description,
      timeout: sendTimeout,
      input: Schema.Struct({
        child: Schema.String.annotate({ description: sendText.child }),
        prompt: Schema.String,
        session: SessionId.annotate({ description: sendText.session }),
      }),
      output: Schema.Union([Sent, NotYourChild, Deleted]),
    }),
  },
});
