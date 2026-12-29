import { isBuiltinApi } from "@oh-my-pi/pi-ai/api-registry";
import type { Api, Model } from "@oh-my-pi/pi-catalog/types";

const unwatched = (service: string, transport: string) =>
  `pi-ai reaches ${service} over its own ${transport}, which pico/pi-providers cannot watch, so one call could send more than one request`;

const byApi: Readonly<Record<string, string>> = {
  "cursor-agent": unwatched("Cursor", "HTTP/2 connection"),
  "gitlab-duo-agent": unwatched("GitLab Duo", "WebSocket"),
  "antigravity-acp":
    "pi-ai downloads and runs the Antigravity CLI, which writes into its own directory",
};

const ambientGoogle =
  "pi-ai signs its requests with Google application default credentials, not with a login from omp's agent.db";

export const unsupportedBecause = ({ api, provider }: Model<Api>): string | undefined => {
  if (Object.hasOwn(byApi, api)) return byApi[api];
  if (!isBuiltinApi(api)) return `pi-ai has no chat request for api ${api}`;
  if (provider === "google-vertex" && api !== "google-vertex") return ambientGoogle;
  return undefined;
};
