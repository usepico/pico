import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Html from "effect/ui/html/Html";
import type { LinkState } from "./data.ts";
import styles from "./automation.module.css";

type Heard = AsyncResult.AsyncResult<LinkState, never>;

// Whether pico is there, as far as the page knows. A page that has not heard yet asks nothing of pico.
export const isConnected = (result: Heard) =>
  Option.exists(AsyncResult.value(result), ({ connected }) => connected);

// Whether pico is there and has answered with its automations, so that one missing from them is not registered.
export const isListed = (result: Heard) =>
  Option.exists(AsyncResult.value(result), ({ connected, listed }) => connected && listed);

// Whether the page has heard that pico is gone. Start and Stop cannot be pressed then.
export const isAway = (result: Heard) =>
  Option.exists(AsyncResult.value(result), ({ connected }) => !connected);

export const notConnected = "pico is not connected.";

export const away = <Msg>(h: Html.H<Msg>, result: Heard) =>
  isAway(result) &&
  h.p
    .class(styles.away)
    .attr("role", "status")
    .children(`${notConnected} This page shows what it last had, and goes on once pico is back.`);
