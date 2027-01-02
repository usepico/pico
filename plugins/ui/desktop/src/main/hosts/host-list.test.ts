import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { property, withRerunHint } from "@usepico/kernel/testing";
import { emptyList, HostList, hostOfHome, shown, withHome, withHostId } from "./host-list.ts";

const id = (digit: string) =>
  Schema.decodeSync(HostList.fields.hosts.value.fields.hostId)(digit.repeat(64));
const home = (name: string) => ({
  key: `persist:home-${name}`,
  home: `/Users/ada/${name}`,
  name: "Harbor",
});

describe("the list of hosts", () => {
  it("adds a home at the end, and keeps the name and place of one that is there", () => {
    const one = withHome(emptyList, home(".pico-next"));
    const two = withHome(one, { ...home(".pico-dev"), name: "Harbor/pico-dev" });
    expect(two.hosts.map(({ key, name }) => [key, name])).toEqual([
      ["persist:home-.pico-next", "Harbor"],
      ["persist:home-.pico-dev", "Harbor/pico-dev"],
    ]);
    expect(withHome(two, { ...home(".pico-next"), name: "Other" })).toBe(two);
  });

  it("numbers the later host of a name, as the phone does, whatever the case", () => {
    const list = ["a", "b", "c"].reduce(
      (each, folder, at) =>
        withHome(each, { ...home(folder), name: at === 1 ? "harbor" : "Harbor" }),
      emptyList,
    );
    expect(list.hosts.map(({ name }) => name)).toEqual(["Harbor", "harbor 2", "Harbor 3"]);
  });

  it("shows a host that is there, and leaves the list alone for one that is not", () => {
    const list = withHome(withHome(emptyList, home("a")), home("b"));
    expect(shown(list, "persist:home-b").current).toBe("persist:home-b");
    expect(shown(list, "persist:home-zzz")).toBe(list);
  });

  it("saves the id of a host without moving it", () => {
    const list = withHome(withHome(emptyList, home("a")), home("b"));
    const next = withHostId(list, "persist:home-a", id("a"));
    expect(next.hosts.map(({ hostId }) => hostId)).toEqual([id("a"), null]);
  });

  it("finds the host of a home", () => {
    const list = withHome(emptyList, home("a"));
    expect(hostOfHome(list, "/Users/ada/a")?.key).toBe("persist:home-a");
    expect(hostOfHome(list, "/Users/ada/b")).toBeUndefined();
  });

  it("refuses a list that names a key twice or has a current host that is not in it", () => {
    const host = {
      key: "k",
      hostId: null,
      name: "Harbor",
      routes: [{ _tag: "Local", home: "/h" }],
    };
    const decode = Schema.decodeUnknownOption(HostList);
    expect(decode({ current: "k", hosts: [host] })._tag).toBe("Some");
    expect(decode({ current: null, hosts: [] })._tag).toBe("Some");
    expect(decode({ current: null, hosts: [host, host] })._tag).toBe("None");
    expect(decode({ current: "x", hosts: [host] })._tag).toBe("None");
    expect(decode({ current: "x", hosts: [] })._tag).toBe("None");
  });
});

const Command = Schema.Union([
  Schema.TaggedStruct("Join", {
    folder: Schema.Literals(["a", "b", "c", "d"]),
    name: Schema.Literals(["Harbor", "harbor", "Quay"]),
  }),
  Schema.TaggedStruct("Show", { folder: Schema.Literals(["a", "b", "c", "d", "e"]) }),
  Schema.TaggedStruct("Identify", {
    folder: Schema.Literals(["a", "b", "c", "d", "e"]),
    digit: Schema.Literals(["1", "2"]),
  }),
]);
export const commands = Schema.Array(Command).check(Schema.isMaxLength(24));
export type Command = typeof Command.Type;

export const apply = (list: HostList, command: Command): HostList => {
  switch (command._tag) {
    case "Join":
      return withHome(list, { ...home(command.folder), name: command.name });
    case "Show":
      return shown(list, home(command.folder).key);
    case "Identify":
      return withHostId(list, home(command.folder).key, id(command.digit));
  }
};

describe("the operations on the list", () => {
  it.prop(
    "leave a list that decodes, with each name once, whatever the order",
    [commands],
    withRerunHint(([played]) => {
      const list = played.reduce(apply, emptyList);
      expect(Schema.decodeUnknownOption(HostList)(Schema.encodeSync(HostList)(list))._tag).toBe(
        "Some",
      );
      const names = list.hosts.map(({ name }) => name.toLowerCase());
      expect(new Set(names).size).toBe(names.length);
    }),
    property({ runs: 100, dailyRuns: 2_000, size: 30 }),
  );
});
