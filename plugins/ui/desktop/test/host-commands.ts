import * as Schema from "effect/Schema";
import { HostId } from "@usepico/devices/api";
import { type HostList, shown, withHome, withHostId } from "@usepico/ui-desktop/host-list";

const id = (digit: string) => HostId.make(digit.repeat(64));
const home = (name: string) => ({
  key: `persist:home-${name}`,
  home: `/Users/ada/${name}`,
  name: "Harbor",
});

// Operations on the list of hosts, as a property test plays them in any order.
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
