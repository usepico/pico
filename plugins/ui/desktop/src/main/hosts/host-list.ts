import * as Schema from "effect/Schema";
import { HostId } from "@usepico/devices/api";

// A way to reach a host. Only this computer's homes exist so far.
export const Route = Schema.TaggedStruct("Local", { home: Schema.String });
export type Route = typeof Route.Type;

export const SavedHost = Schema.Struct({
  // Names the host's partition, so that what its page stores stays when its hostId becomes known.
  key: Schema.NonEmptyString,
  // Null until the app has connected to the host once.
  hostId: Schema.NullOr(HostId),
  name: Schema.NonEmptyString,
  routes: Schema.NonEmptyArray(Route),
});
export type SavedHost = typeof SavedHost.Type;
export type HostIdText = NonNullable<SavedHost["hostId"]>;

// A list that names each key once and whose current host is in it.
export const HostList = Schema.Struct({
  current: Schema.NullOr(Schema.String),
  hosts: Schema.Array(SavedHost),
}).check(
  Schema.makeFilter(
    ({ current, hosts }) =>
      new Set(hosts.map(({ key }) => key)).size === hosts.length &&
      (current === null || hosts.some(({ key }) => key === current)),
  ),
);
export type HostList = typeof HostList.Type;

export const emptyList: HostList = { current: null, hosts: [] };

export const hostOfHome = (list: HostList, home: string) =>
  list.hosts.find(({ routes }) => routes.some((route) => route.home === home));

const nameKey = (name: string) => name.trim().toLowerCase();

// The name as it is, or numbered when another host has it: the later host of a name is "Harbor 2".
const available = (list: HostList, wanted: string) => {
  const taken = new Set(list.hosts.map(({ name }) => nameKey(name)));
  if (!taken.has(nameKey(wanted))) return wanted;
  let number = 2;
  while (taken.has(nameKey(`${wanted} ${number}`))) number += 1;
  return `${wanted} ${number}`;
};

export interface HomeOfThisComputer {
  readonly key: string;
  readonly home: string;
  // The name pico/devices gives the home, before it is made different from the other hosts'.
  readonly name: string;
}

// The list with a home of this computer in it, at the end. A home that is there keeps its name and place.
export const withHome = (list: HostList, { key, home, name }: HomeOfThisComputer): HostList =>
  hostOfHome(list, home) !== undefined || list.hosts.some((host) => host.key === key)
    ? list
    : {
        ...list,
        hosts: [
          ...list.hosts,
          { key, hostId: null, name: available(list, name), routes: [{ _tag: "Local", home }] },
        ],
      };

export const shown = (list: HostList, key: string): HostList =>
  list.current === key || !list.hosts.some((host) => host.key === key)
    ? list
    : { ...list, current: key };

export const withHostId = (list: HostList, key: string, hostId: typeof HostId.Type): HostList => ({
  ...list,
  hosts: list.hosts.map((host) => (host.key === key ? { ...host, hostId } : host)),
});
