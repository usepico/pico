import * as Schema from "effect/Schema";
import { Call, type Component, type DeviceTree, Modifiers, Open } from "@usepico/ui-api";
import { areaOf, desktop } from "./desktop.ts";
import { type Gesture, gesturesOf } from "./gesture.ts";
import {
  closePane,
  closeSpace,
  closeTab,
  focus,
  type How,
  newSpace,
  newTab,
  open,
  setTitle,
  split,
  switchTo,
} from "./edit.ts";
import { bindings } from "./keys.ts";
import {
  currentOf,
  encode,
  focusedOf,
  keyOf,
  type Layout,
  pruned,
  restore,
  SpaceId,
} from "./layout.ts";
import { phone as phoneScreen } from "./phone.ts";
import {
  type Catalog,
  isDocument,
  type Overlay,
  type Screen,
  switchable,
  type View,
  viewOf,
  withCatalog,
} from "./screen.ts";
import { TabId } from "./tree.ts";

const ViewSchema = Schema.Struct({
  title: Schema.String,
  call: Call,
  kind: Schema.optionalKey(Schema.Literals(["document", "tool"])),
  label: Schema.optionalKey(Schema.String),
});

const decodeProps = Schema.decodeUnknownSync(
  Schema.Struct({
    views: Schema.Array(ViewSchema),
    opens: Schema.optionalKey(Schema.Array(Schema.Struct({ id: Schema.String, call: Call }))),
  }),
);
const decodeModifiers = Schema.decodeUnknownOption(Modifiers);
const decodeOpen = Schema.decodeUnknownOption(Open);

const phoneWidth = 600;
const titlePrefix = "title:";

const catalogOf = (views: ReadonlyArray<View>): Catalog => {
  const byCall = new Map<string, View>();
  const byAction = new Map<string, View>();
  for (const view of views) {
    if (!byCall.has(keyOf(view.call))) byCall.set(keyOf(view.call), view);
    if (!byAction.has(view.call.action)) byAction.set(view.call.action, view);
  }
  return { views, byCall, byAction };
};

const howOf = (value: unknown): How => {
  const pressed = decodeModifiers(value);
  if (pressed._tag === "None") return "tab";
  const { meta, shift, alt } = pressed.value;
  return meta ? "space" : shift ? "beside" : alt ? "replace" : "tab";
};

const none: Overlay = { _tag: "None" };

const render = (screen: Screen, gesture: Gesture): DeviceTree => ({
  t: "Keys",
  p: { bindings: bindings(screen.overlay) },
  c: [screen.phone ? phoneScreen(screen) : desktop(screen, gesture)],
});

export const Tabs: Component = (props, host) => {
  const first = decodeProps(props);
  let catalog = catalogOf(first.views);
  let layout = restore(host.saved);
  let overlay: Overlay = none;
  let size = { width: 0, height: 0 };
  let phone = false;
  let disposed = false;
  let handled = new Set<string>();
  const asked = new Map<string, "waiting" | "answered" | "failed">();

  const draw = () => {
    if (!disposed)
      host.render(
        render(
          { layout: gestures.preview() ?? layout, catalog, phone, overlay },
          gestures.gesture(),
        ),
      );
  };

  const askTitles = (again: boolean) => {
    const open = new Map<string, Call>();
    for (const space of layout.spaces)
      for (const tab of Object.values(space.tabs))
        if (tab._tag === "View") open.set(keyOf(tab.call), tab.call);
    for (const [key, state] of asked) if (!open.has(key) && state !== "waiting") asked.delete(key);
    for (const [key, call] of open) {
      const label = viewOf(catalog, call)?.label;
      const state = asked.get(key);
      if (label === undefined || (state !== undefined && !(again && state === "failed"))) continue;
      asked.set(key, "waiting");
      host.call(`${titlePrefix}${key}`, { action: label, input: call.input });
    }
  };

  const commit = (next: Layout) => {
    const kept = pruned(withCatalog(next, catalog));
    if (kept !== layout) {
      layout = kept;
      host.save(encode(layout));
    }
    askTitles(false);
  };

  const gestures = gesturesOf({
    layout: () => layout,
    commit,
    draw: () => draw(),
    area: () => areaOf(size),
  });

  const openCall = (call: Call, how: How, from: Layout = layout) =>
    commit(open(from, call, how, (each) => isDocument({ layout: from, catalog }, each)));

  const openRequested = (
    requests: ReadonlyArray<{ readonly id: string; readonly call: Call }> = [],
  ) => {
    for (const request of requests) if (!handled.has(request.id)) openCall(request.call, "tab");
    handled = new Set(requests.map((request) => request.id));
  };

  const cycle = (step: 1 | -1) => {
    if (overlay._tag === "Switcher") {
      const size = overlay.order.length;
      overlay = { ...overlay, at: (overlay.at + step + size) % size };
      return;
    }
    const order = switchable({ layout, catalog });
    const fromFocused = order[0] === focusedOf(currentOf(layout));
    if (order.length < (fromFocused ? 2 : 1)) return;
    overlay = { _tag: "Switcher", order, at: step === -1 ? order.length - 1 : fromFocused ? 1 : 0 };
  };

  const handle = (event: string, value: Schema.Json | undefined) => {
    const at = event.indexOf(":");
    const verb = at < 0 ? event : event.slice(0, at);
    const arg = at < 0 ? "" : event.slice(at + 1);
    const tab = TabId.make(arg);
    if (overlay._tag === "PhoneList" && ["focus", "space", "new-tab", "new-space"].includes(verb))
      overlay = none;
    switch (verb) {
      case "open": {
        const request = decodeOpen(value);
        if (request._tag === "Some") openCall(request.value.call, howOf(request.value.modifiers));
        return;
      }
      case "focus":
        return commit(focus(layout, tab));
      case "close":
        return commit(closeTab(layout, tab));
      case "split-right":
        return commit(split(layout, tab, "row"));
      case "split-down":
        return commit(split(layout, tab, "column"));
      case "close-pane":
        return commit(closePane(layout, tab));
      case "space":
        return commit(switchTo(layout, SpaceId.make(arg)));
      case "close-space":
        return commit(closeSpace(layout, SpaceId.make(arg)));
      case "new-space":
        return commit(newSpace(layout));
      case "space-at": {
        const space = layout.spaces[Number(arg) - 1];
        return space === undefined ? undefined : commit(switchTo(layout, space.id));
      }
      case "new-tab":
        return commit(newTab(layout));
      case "close-active": {
        const focused = focusedOf(currentOf(layout));
        return focused === undefined ? undefined : commit(closeTab(layout, focused));
      }
      case "launch": {
        const colon = arg.indexOf(":");
        const from = arg.slice(0, colon);
        const view = catalog.views.find((each) => keyOf(each.call) === arg.slice(colon + 1));
        if (view === undefined) return;
        return openCall(
          view.call,
          howOf(value),
          from === "" ? layout : focus(layout, TabId.make(from)),
        );
      }
      case "cycle-next":
        return cycle(1);
      case "cycle-prev":
        return cycle(-1);
      case "cycle-commit": {
        if (overlay._tag !== "Switcher") return;
        const chosen = overlay.order[overlay.at];
        overlay = none;
        return chosen === undefined ? undefined : commit(focus(layout, chosen));
      }
      case "cycle-cancel":
        overlay = none;
        return;
      case "phone-list":
        overlay = { _tag: "PhoneList" };
        return;
      case "phone-list-close":
        overlay = none;
        return;
      case "drag":
        return gestures.dragged(value);
      case "resize":
        return gestures.resized(arg, value);
    }
  };

  commit(layout);
  openRequested(first.opens);
  draw();
  return {
    update: (next) => {
      const decoded = decodeProps(next);
      catalog = catalogOf(decoded.views);
      commit(layout);
      openRequested(decoded.opens);
      askTitles(true);
      draw();
    },
    result: (id, outcome) => {
      if (!id.startsWith(titlePrefix)) return;
      const key = id.slice(titlePrefix.length);
      if (asked.get(key) !== "waiting") return;
      if (outcome._tag === "Failure" || typeof outcome.output !== "string") {
        asked.set(key, "failed");
        return;
      }
      asked.set(key, "answered");
      const before = layout;
      commit(setTitle(layout, key, outcome.output));
      if (layout !== before) draw();
    },
    dispatch: (event, value) => {
      handle(event, value);
      askTitles(true);
      draw();
    },
    resize: (next) => {
      size = next;
      const narrow = next.width < phoneWidth;
      if (narrow === phone) return;
      phone = narrow;
      overlay = none;
      gestures.end();
      draw();
    },
    dispose: () => {
      disposed = true;
      gestures.end();
    },
  };
};
