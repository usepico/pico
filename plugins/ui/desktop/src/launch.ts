import * as Schema from "effect/Schema";

export const Launch = Schema.Union([
  Schema.TaggedStruct("Home", { serverDir: Schema.String }),
  Schema.TaggedStruct("NoHome", { problem: Schema.String }),
]);
export type Launch = typeof Launch.Type;

export const homeKeys = (launch: Launch) => `${launch._tag === "Home" ? launch.serverDir : ""}/`;

const LaunchJson = Schema.fromJsonString(Launch);

const launchParam = "launch";

export const scheme = "app";

export const serverJsonRoute = "/server.json";

export const layoutWritten = "picoLayoutWritten";

export const pageUrl = (launch: Launch) =>
  `${scheme}://pico/index.html?${launchParam}=${encodeURIComponent(Schema.encodeSync(LaunchJson)(launch))}`;

export const launchIn = (search: string) =>
  Schema.decodeUnknownSync(LaunchJson)(new URLSearchParams(search).get(launchParam));
