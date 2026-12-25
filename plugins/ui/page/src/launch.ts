import * as Schema from "effect/Schema";

// The pico home an app was launched for, by the directory pico/server keeps server.json in, or why there
// is none.
export const Launch = Schema.Union([
  Schema.TaggedStruct("Home", { serverDir: Schema.String }),
  Schema.TaggedStruct("NoHome", { problem: Schema.String }),
]);
export type Launch = typeof Launch.Type;

// The key prefix of what a shell keeps for the home.
export const homeKeys = (launch: Launch) => `${launch._tag === "Home" ? launch.serverDir : ""}/`;
