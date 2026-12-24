import * as Schema from "effect/Schema";
import { Launch } from "@usepico/ui-page/launch";

const LaunchJson = Schema.fromJsonString(Launch);

const launchParam = "launch";

export const scheme = "app";

export const serverJsonRoute = "/server.json";

export const layoutWritten = "picoLayoutWritten";

export const pageUrl = (launch: Launch) =>
  `${scheme}://pico/index.html?${launchParam}=${encodeURIComponent(Schema.encodeSync(LaunchJson)(launch))}`;

export const launchIn = (search: string) =>
  Schema.decodeUnknownSync(LaunchJson)(new URLSearchParams(search).get(launchParam));
