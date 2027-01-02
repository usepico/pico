import { UiPlugin } from "@usepico/ui/client";
import { RestrictedBar, RestrictedUi } from "./api.ts";
import { RestrictedBarView, restrictedServices } from "./ui/bar.ts";
import * as Layer from "effect/Layer";

export default UiPlugin.define(RestrictedUi, {
  features: RestrictedBar.toLayer(RestrictedBarView).pipe(Layer.provide(restrictedServices)),
  bar: [RestrictedBar],
  titles: [UiPlugin.title(RestrictedBar, "Restricted")],
});
