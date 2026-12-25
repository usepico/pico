import * as Schema from "effect/Schema";

// What scripts/start.ts keeps in the app's data container at homeFilePath: where the home's pico/server
// keeps server.json, and that file as it is now, or the code reading it failed with.
export const HomeFile = Schema.fromJsonString(
  Schema.Struct({
    serverDir: Schema.String,
    serverJson: Schema.Union([
      Schema.TaggedStruct("Read", { text: Schema.String }),
      Schema.TaggedStruct("Failed", { code: Schema.String }),
    ]),
  }),
);

// ios/App/App/ShellPlugin.swift reads the same path.
export const homeFilePath = "Library/pico-home.json";
