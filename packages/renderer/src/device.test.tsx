// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import type * as Schema from "effect/Schema";
import { DeviceView, TreeView } from "@usepico/renderer/testing";
import { Faulty, fakeDaemon, inRenderer, sha256, shown, snapshot } from "../test/daemon.tsx";

const root = { action: "acme/app/root", input: {} };
const fetchAction = "acme/app/device";

// A daemon that answers each device source by its SHA-256, the way pico/layout/device does.
const withSources = async (
  sources: ReadonlyArray<string>,
  actions: Parameters<typeof fakeDaemon>[0] = {},
) => {
  const bySha = new Map(
    await Promise.all(sources.map(async (source) => [await sha256(source), source] as const)),
  );
  const daemon = fakeDaemon({
    ...actions,
    [fetchAction]: (input) => {
      const sha =
        typeof input === "object" && input !== null && "sha256" in input ? input.sha256 : undefined;
      const source = typeof sha === "string" ? bySha.get(sha) : undefined;
      return source === undefined
        ? {
            _tag: "Failure",
            error: { code: "failed", message: `no device code has sha256 ${JSON.stringify(sha)}` },
          }
        : { _tag: "Success", output: source };
    },
  });
  const screen = shown([root], daemon.client);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  return { daemon, screen };
};

// fetched names the code the daemon answers, which a test may set apart from the sha256 it claims.
const device = (sha: string, name: string, props: Schema.Json, fetched = sha) => ({
  t: "Device",
  p: {
    module: { sha256: sha, fetch: { action: fetchAction, input: { sha256: fetched } } },
    export: name,
    props,
  },
});

const counter = `let mounts = 0;
module.exports.Counter = function (props, host) {
  mounts++;
  let updates = 0;
  let disposed = false;
  const draw = (p) => host.render({ t: "Text", c: [p.label + " mounts=" + mounts + " updates=" + updates] });
  draw(props);
  return {
    update: (p) => { updates++; draw(p); },
    result: () => {},
    dispatch: () => {},
    resize: () => {},
    dispose: () => { disposed = true; globalThis.counterDisposed = true; },
  };
};`;

it("calls update on the mounted instance when a Put changes the Device's props, without mounting it again", async () => {
  const { daemon, screen } = await withSources([counter]);
  const sha = await sha256(counter);
  daemon.send(root.action, snapshot(device(sha, "Counter", { label: "first" })));
  await vi.waitFor(() => expect(screen.text()).toBe("first mounts=1 updates=0"));
  daemon.send(root.action, {
    _tag: "Put",
    row: { key: "row0", order: "0", node: device(sha, "Counter", { label: "second" }) },
  });
  await vi.waitFor(() => expect(screen.text()).toBe("second mounts=1 updates=1"));
});

it("fetches device code once per SHA-256 and runs it only after checking it", async () => {
  const { daemon, screen } = await withSources([counter]);
  const sha = await sha256(counter);
  daemon.send(
    root.action,
    snapshot(device(sha, "Counter", { label: "a" }), device(sha, "Counter", { label: "b" })),
  );
  await vi.waitFor(() => expect(screen.text()).toBe("a mounts=1 updates=0b mounts=2 updates=0"));
  expect(daemon.calls.filter((call) => call.action === fetchAction)).toHaveLength(1);
});

it("disposes the instance when its Device goes away", async () => {
  const { daemon, screen } = await withSources([counter]);
  const sha = await sha256(counter);
  daemon.send(root.action, snapshot(device(sha, "Counter", { label: "a" })));
  await vi.waitFor(() => expect(screen.text()).toBe("a mounts=1 updates=0"));
  daemon.send(root.action, snapshot("gone"));
  await vi.waitFor(() => expect(Reflect.get(globalThis, "counterDisposed")).toBe(true));
});

it("renders a placeholder for a Device whose code's SHA-256 differs from its node's, and never runs that code", async () => {
  const evil = `globalThis.evilRan = true;
module.exports.Evil = function (props, host) { host.call("1", { action: "acme/app/evil", input: {} }); host.render("evil"); return {}; };`;
  const { daemon, screen } = await withSources([evil]);
  daemon.send(
    root.action,
    snapshot(device(await sha256("other code"), "Evil", {}, await sha256(evil)), "sibling"),
  );
  await vi.waitFor(() => expect(screen.text()).toContain("not run"));
  expect(screen.text()).toContain("sibling");
  expect(Reflect.get(globalThis, "evilRan")).toBeUndefined();
  expect(daemon.calls.map((call) => call.action)).not.toContain("acme/app/evil");
});

it.each([
  [
    "whose fetch fails",
    "module.exports.X = function () { return {}; };",
    "unserved",
    "fetching its code failed",
  ],
  [
    "whose code throws while loading",
    'throw new Error("broken bundle");',
    "served",
    "broken bundle",
  ],
  [
    "whose code has no such export",
    "module.exports.Y = function () { return {}; };",
    "served",
    "no component named X",
  ],
  [
    "whose component throws",
    'module.exports.X = function () { throw new Error("component exploded"); };',
    "served",
    "component exploded",
  ],
])(
  "renders a placeholder for a Device %s, which takes only its own height, and its siblings",
  async (_, source, name, problem) => {
    const { daemon, screen } = await withSources([source]);
    const sha = await sha256(name === "unserved" ? "code the daemon does not have" : source);
    daemon.send(root.action, snapshot(device(sha, "X", {}), "sibling"));
    await vi.waitFor(() => expect(screen.text()).toContain(problem));
    expect(screen.text()).toContain("sibling");
    const placeholder = screen.container.querySelector<HTMLElement>('[role="alert"]');
    expect(placeholder?.parentElement?.style.flexGrow).toBe("0");
  },
);

const echo = `module.exports.Echo = function (props, host) {
  const seen = [];
  const draw = () =>
    host.render({
      t: "View",
      c: [
        { t: "Pressable", p: { onPress: { event: "press" }, label: "Press" }, c: ["Press"] },
        { t: "TextInput", p: { value: "", onChangeText: { event: "typed" } } },
        { t: "Switch", p: { value: false, onChange: { event: "toggled" } } },
        { t: "Text", c: [seen.join(",")] },
      ],
    });
  draw();
  host.call("c1", { action: "acme/app/answer", input: { n: 1 } });
  return {
    update: () => {},
    result: (id, outcome) => { seen.push(id + ":" + outcome._tag + ":" + outcome.output); draw(); },
    dispatch: (event, value) => { globalThis.echoDispatched = true; seen.push(event + "=" + (typeof value === "object" ? JSON.stringify(value) : value)); draw(); },
    resize: () => {},
    dispose: () => {},
  };
};`;

it("sends a press, a text change and a switch change to the instance as events, after the press returns, and the outcome of its call as a result", async () => {
  const { daemon, screen } = await withSources([echo], {
    "acme/app/answer": () => ({ _tag: "Success", output: 42 }),
  });
  daemon.send(root.action, snapshot(device(await sha256(echo), "Echo", {})));
  await vi.waitFor(() => expect(screen.text()).toContain("c1:Success:42"));
  expect(daemon.calls).toContainEqual({ action: "acme/app/answer", input: { n: 1 } });
  screen.buttons()[0]?.click();
  expect(Reflect.get(globalThis, "echoDispatched")).toBeUndefined();
  await vi.waitFor(() =>
    expect(screen.text()).toContain('press={"meta":false,"shift":false,"alt":false,"ctrl":false}'),
  );
  const input =
    screen.container.querySelector("input:not([type])") ??
    screen.container.querySelector("input[type='text']");
  if (!(input instanceof HTMLInputElement)) throw new Error("the Echo device shows no text input");
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "hi");
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await vi.waitFor(() => expect(screen.text()).toContain("typed=hi"));
  screen.container.querySelector<HTMLElement>("input[type='checkbox']")?.click();
  await vi.waitFor(() => expect(screen.text()).toContain("toggled=true"));
});

const life = `globalThis.lifeLoads = (globalThis.lifeLoads ?? 0) + 1;
module.exports.Life = function (props, host) {
  globalThis.lifeMounts = (globalThis.lifeMounts ?? 0) + 1;
  host.render({ t: "Text", c: ["mounted for " + props.by] });
  return {
    update: () => {},
    result: () => {},
    dispatch: () => {},
    resize: () => {},
    dispose: () => { globalThis.lifeDisposed = (globalThis.lifeDisposed ?? 0) + 1; },
  };
};`;

// A daemon whose device code arrives only once the test opens its gate.
const gated = () => {
  let open = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const daemon = fakeDaemon({
    [fetchAction]: async () => {
      await gate;
      return { _tag: "Success", output: life };
    },
  });
  return { daemon, open };
};

it("mounts only the Device code loaded for the current client when the client changes while the previous client's load is pending", async () => {
  const sha = await sha256(life);
  const first = gated();
  const screen = shown([root], first.daemon.client);
  await vi.waitFor(() => expect(first.daemon.open(root.action)).toHaveLength(1));
  first.daemon.send(root.action, snapshot(device(sha, "Life", { by: "first" })));
  await vi.waitFor(() =>
    expect(first.daemon.calls.map((call) => call.action)).toContain(fetchAction),
  );
  const second = gated();
  screen.rerender(second.daemon.client);
  await vi.waitFor(() => expect(second.daemon.open(root.action)).toHaveLength(1));
  second.daemon.send(root.action, snapshot(device(sha, "Life", { by: "second" })));
  await vi.waitFor(() =>
    expect(second.daemon.calls.map((call) => call.action)).toContain(fetchAction),
  );
  first.open();
  await vi.waitFor(() => expect(Reflect.get(globalThis, "lifeLoads")).toBe(1));
  second.open();
  await vi.waitFor(() => expect(Reflect.get(globalThis, "lifeLoads")).toBe(2));
  await vi.waitFor(() => expect(screen.text()).toBe("mounted for second"));
  expect(Reflect.get(globalThis, "lifeMounts")).toBe(1);
  expect(Reflect.get(globalThis, "lifeDisposed")).toBeUndefined();
});

const faulted = `module.exports.Faulted = function (props, host) {
  host.render("fault");
  return {
    update: () => {},
    result: () => {},
    dispatch: () => {},
    resize: () => {},
    dispose: () => { globalThis.faultedDisposes = (globalThis.faultedDisposes ?? 0) + 1; },
  };
};`;

it("renders a placeholder for a Device whose tree throws while it renders, disposes its instance once, and renders its siblings", async () => {
  const sha = await sha256(faulted);
  const daemon = fakeDaemon({ [fetchAction]: () => ({ _tag: "Success", output: faulted }) });
  const node = device(sha, "Faulted", {});
  const screen = inRenderer(
    daemon.client,
    <>
      <DeviceView node={{ t: "Device", p: node.p }} Tree={Faulty} />
      <TreeView tree="sibling" />
    </>,
  );
  await vi.waitFor(() =>
    expect(screen.text()).toBe('Cannot show Faulted: showing it threw "injected fault"sibling'),
  );
  await vi.waitFor(() => expect(Reflect.get(globalThis, "faultedDisposes")).toBe(1));
  screen.unmount();
  // React unmounts a root synchronously, effect cleanups included, so a dispose the cleanup
  // schedules is queued ahead of this microtask.
  await new Promise<void>((resolve) => queueMicrotask(resolve));
  expect(Reflect.get(globalThis, "faultedDisposes")).toBe(1);
});

const picky = `let mounts = 0;
module.exports.Picky = function (props, host) {
  mounts++;
  if (!props.ok) throw new Error("not ok");
  host.render({ t: "Text", c: ["ok mounts=" + mounts] });
  return { update: () => {}, result: () => {}, dispatch: () => {}, resize: () => {}, dispose: () => {} };
};`;

it("tries a failed Device again when a Put of its row changes its props", async () => {
  const { daemon, screen } = await withSources([picky]);
  const sha = await sha256(picky);
  daemon.send(root.action, snapshot(device(sha, "Picky", { ok: false })));
  await vi.waitFor(() => expect(screen.text()).toBe('Cannot show Picky: it threw "not ok"'));
  daemon.send(root.action, {
    _tag: "Put",
    row: { key: "row0", order: "0", node: device(sha, "Picky", { ok: true }) },
  });
  await vi.waitFor(() => expect(screen.text()).toBe("ok mounts=2"));
  screen.unmount();
});

const brittle = `module.exports.Brittle = function (props, host) {
  host.render({ t: "Text", c: ["brittle"] });
  return {
    update: () => {},
    result: () => {},
    dispatch: () => {},
    resize: () => {},
    dispose: () => { globalThis.brittleDisposes = (globalThis.brittleDisposes ?? 0) + 1; throw new Error("dispose failed"); },
  };
};`;

it("keeps a throw from a Device's dispose inside the renderer", async () => {
  const uncaught: Array<unknown> = [];
  const record = (error: unknown) => void uncaught.push(error);
  process.on("uncaughtException", record);
  try {
    const { daemon, screen } = await withSources([brittle]);
    const sha = await sha256(brittle);
    daemon.send(root.action, snapshot(device(sha, "Brittle", {}), "beside"));
    await vi.waitFor(() => expect(screen.text()).toBe("brittlebeside"));
    daemon.send(root.action, snapshot("beside"));
    await vi.waitFor(() => expect(Reflect.get(globalThis, "brittleDisposes")).toBe(1));
    // React renders the next Snapshot in a later task, after an uncaught throw has been reported.
    daemon.send(root.action, snapshot("after"));
    await vi.waitFor(() => expect(screen.text()).toBe("after"));
    expect(uncaught).toEqual([]);
    screen.unmount();
  } finally {
    process.off("uncaughtException", record);
  }
});

const submitter = `module.exports.Submitter = function (props, host) {
  const seen = [];
  const draw = () =>
    host.render({
      t: "View",
      c: [
        { t: "TextInput", p: { value: "", onChangeText: { event: "typed" }, onSubmit: { event: "submitted" } } },
        { t: "Text", c: [seen.join(",")] },
      ],
    });
  draw();
  return {
    update: () => {},
    result: () => {},
    dispatch: (event, value) => { seen.push(event + "=" + value); draw(); },
    resize: () => {},
    dispose: () => {},
  };
};`;

it("submits the text in the input, even before the Device renders it as the input's value", async () => {
  const { daemon, screen } = await withSources([submitter]);
  daemon.send(root.action, snapshot(device(await sha256(submitter), "Submitter", {})));
  const input = await vi.waitFor(() => {
    const found = screen.container.querySelector("input");
    if (!(found instanceof HTMLInputElement)) throw new Error("the Submitter shows no input");
    return found;
  });
  // The text is in the input while the Device still renders the value "".
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "hi");
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await vi.waitFor(() => expect(screen.text()).toBe("submitted=hi"));
  screen.unmount();
});
