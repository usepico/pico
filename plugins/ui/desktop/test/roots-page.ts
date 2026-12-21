// The window's page with roots beside those the plugins list in their tabs: a second TodoList, a
// TodoItem with props of the wrong shape, and a Feature no plugin provides.
import { launchWindow } from "@usepico/ui-desktop/window";

launchWindow([
  { feature: "acme/todo/list", props: {} },
  { feature: "acme/todo/item", props: { sesion: 1 } },
  { feature: "pico/nobody/x", props: {} },
]);
