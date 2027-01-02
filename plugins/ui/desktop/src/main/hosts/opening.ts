import { readFile } from "node:fs/promises";
import { join } from "node:path";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type Home, homeFrom, launchOf } from "@usepico/ui-page/home";
import { partitionOf } from "../socket-rule.ts";
import { emptyList, type HostList, type SavedHost, shown, withHome } from "./host-list.ts";
import type { Loaded } from "./host-store.ts";

const decodeLaunch = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ current: Schema.optional(Schema.NullOr(Schema.String)) })),
);

// Whether a version is installed in the home. packages/launcher/src/launcher.rs, `pick`, owns this rule: state/launch.json
// exists and names a current version.
export const picoInstalledIn = async (home: string) => {
  try {
    const launch = decodeLaunch(await readFile(join(home, "state", "launch.json"), "utf8"));
    const current = Option.isSome(launch) ? launch.value.current : undefined;
    return typeof current === "string" && current !== "";
  } catch {
    return false;
  }
};

// The host whose page the window opens: a host of the list, or the home the app was started for while the list
// has no host, which shows the page that waits for a pico.
export interface ShownHost {
  readonly key: string;
  readonly home: Home;
}

export type Opening =
  | {
      readonly _tag: "Listed";
      readonly list: HostList;
      // Whether the file has to be written: it is missing or differs from the list.
      readonly changed: boolean;
      readonly shown: ShownHost;
    }
  // hosts.json could not be read. Nothing writes it until the person acts.
  | { readonly _tag: "Damaged"; readonly reason: string; readonly shown: ShownHost };

export interface OpeningInput {
  readonly argv: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly platform: NodeJS.Platform;
  // Started again by the app for new window code: --home names the host that was shown, which the list knows.
  readonly relaunched: boolean;
  readonly file: Loaded;
  readonly picoInstalled: (home: string) => Promise<boolean>;
  // What pico/devices calls the host of a home.
  readonly nameOf: (home: string) => Promise<string>;
}

export const keyOfHome = (home: Home) => partitionOf(launchOf(home));

// A host of the list as the home its page is opened for.
export const homeOfHost = (host: SavedHost, defaultHome: string): Home => {
  const [route] = host.routes;
  const dir = route?.home ?? "";
  return { _tag: "Home", dir, isDefault: dir === defaultHome };
};

// What the window opens on: the host shown last, with --home X added to the list and shown, and at the first start
// the app's own home when a pico is installed in it. A list without a host, and no pico in the app's home, leave
// no file.
export const openingOf = async (input: OpeningInput): Promise<Opening> => {
  const { argv, env, platform, relaunched, file } = input;
  const home = homeFrom(argv, env, platform);
  const appHome = homeFrom([], env, platform);
  const unlisted: ShownHost = { key: keyOfHome(home), home };
  if (file._tag === "Damaged") return { _tag: "Damaged", reason: file.reason, shown: unlisted };
  // A home that cannot be named shows its problem, as it does with no list.
  if (home._tag === "NoHome")
    return {
      _tag: "Listed",
      list: file._tag === "Read" ? file.list : emptyList,
      changed: false,
      shown: unlisted,
    };
  // With no HOME in the environment, --home is the only way to name a home, so a home is given exactly when it
  // can be read from the arguments alone.
  const given = !relaunched && home._tag === "Home" && homeFrom(argv, {}, platform)._tag === "Home";
  const homes: Array<Extract<Home, { readonly _tag: "Home" }>> = [];
  if (
    file._tag === "Missing" &&
    appHome._tag === "Home" &&
    (await input.picoInstalled(appHome.dir))
  )
    homes.push(appHome);
  if (given && home._tag === "Home" && !homes.some((each) => each.dir === home.dir))
    homes.push(home);
  const before = file._tag === "Read" ? file.list : emptyList;
  let list = before;
  for (const each of homes)
    list = withHome(list, {
      key: keyOfHome(each),
      home: each.dir,
      name: await input.nameOf(each.dir),
    });
  const wanted = given && home._tag === "Home" ? keyOfHome(home) : homes[0] && keyOfHome(homes[0]);
  list = shown(list, wanted ?? list.current ?? list.hosts[0]?.key ?? "");
  const host = list.hosts.find((each) => each.key === list.current);
  if (host === undefined) return { _tag: "Listed", list, changed: false, shown: unlisted };
  const standard = homeFrom([], { ...env, PICO_HOME: undefined }, platform);
  return {
    _tag: "Listed",
    list,
    changed: list !== before,
    shown: { key: host.key, home: homeOfHost(host, standard._tag === "Home" ? standard.dir : "") },
  };
};
