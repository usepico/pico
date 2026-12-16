import * as Schema from "effect/Schema";
import { Rules } from "./api.ts";

const badName = (name: string) => name === "" || name.includes("/");

export const Settings = Schema.Struct({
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
