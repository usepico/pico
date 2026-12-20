import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import { launchIn } from "../launch.ts";
import { DeviceDb } from "./service/device-db.ts";
import { FrontEnd } from "./service/front-end.ts";
import { Shell } from "./view/shell.ts";

const root = document.getElementById("root");
if (root === null) throw new Error("index.html has no #root element");

Layer.launch(
  BrowserHost.mount(Shell, {}, root).pipe(
    Layer.provide(
      FrontEnd({
        launch: launchIn(location.search),
        origin: location.origin,
        store: DeviceDb(new URL("worker.js", location.href).href),
      }),
    ),
  ),
).pipe(
  Effect.catchCause((cause) =>
    Effect.sync(() => {
      root.textContent = `pico could not start: ${Cause.pretty(cause)}`;
    }),
  ),
  Effect.runFork,
);
