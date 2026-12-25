import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import * as SchemaParser from "effect/SchemaParser";
import { type Profile, Rules } from "./api.ts";

export const Settings = Schema.Record(Schema.String, Schema.Unknown);
type Settings = typeof Settings.Type;

const badName = (name: string) => name === "" || name.includes("/");

const Known = Schema.Struct({
  profiles: Schema.optionalKey(
    Schema.Record(Schema.String, Rules).check(
      Schema.makeFilter((profiles) =>
        Object.keys(profiles)
          .filter(badName)
          .map((name) => ({
            path: [name],
            issue: "Expected a profile name that is not empty and has no /",
          })),
      ),
    ),
  ),
});

const decoded = SchemaParser.decodeUnknownResult(Known, {
  onExcessProperty: "error",
  errors: "all",
});

const formatter = SchemaIssue.makeFormatterStandardSchemaV1();

const reasonOf = (issue: SchemaIssue.Issue) =>
  formatter(issue)
    .issues.map(({ path = [], message }) => `${path.map(String).join(".")}: ${message}`)
    .join("; ");

// An offset date-time in pico.toml arrives as a Date, which a Struct decodes as a table with no keys.
const undated = (value: unknown) => (Predicate.isDate(value) ? String(value) : value);

interface Part {
  readonly profile?: string;
  readonly settings: Settings;
}

const partsOf = (settings: Settings): ReadonlyArray<Part> =>
  Object.entries(settings).flatMap(([key, given]): ReadonlyArray<Part> => {
    const value = undated(given);
    return key === "profiles" && Predicate.isObject(value)
      ? Object.entries(value).map(([profile, rules]) => ({
          profile,
          settings: { profiles: { [profile]: undated(rules) } },
        }))
      : [{ settings: { [key]: value } }];
  });

export interface Read {
  readonly profiles: ReadonlyArray<Profile>;
  readonly invalid: ReadonlyMap<string, string>;
  readonly ignored: ReadonlyArray<string>;
}

export const readSettings = (settings: Settings): Read => {
  const profiles: Array<Profile> = [];
  const invalid = new Map<string, string>();
  const ignored: Array<string> = [];
  for (const part of partsOf(settings)) {
    const read = decoded(part.settings);
    if (Result.isSuccess(read))
      for (const [name, rules] of Object.entries(read.success.profiles ?? {}))
        profiles.push({ name, ...rules });
    else if (part.profile === undefined) ignored.push(reasonOf(read.failure));
    else invalid.set(part.profile, reasonOf(read.failure));
  }
  return { profiles, invalid, ignored };
};
