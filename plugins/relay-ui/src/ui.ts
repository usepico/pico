import * as Layer from "effect/Layer";
import { UiPlugin } from "@usepico/ui/client";
import { Phones, RelayUi } from "./api.ts";
import { commands } from "./ui/commands.ts";
import { PhonesView } from "./ui/phones.ts";

export default UiPlugin.define(RelayUi, {
  features: Phones.toLayer(PhonesView).pipe(Layer.provide(commands)),
  tabs: [Phones],
  titles: [UiPlugin.title(Phones, "Phones")],
});
