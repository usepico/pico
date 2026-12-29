import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import type * as Queue from "effect/Queue";
import type { OpenRequest } from "../layout.ts";

export class OpenRequests extends Context.Service<OpenRequests, Queue.Enqueue<OpenRequest>>()(
  "pico/ui-page/OpenRequests",
) {}

export const OpenRequestsLive = (requests: Queue.Enqueue<OpenRequest>) =>
  Layer.succeed(OpenRequests, requests);
