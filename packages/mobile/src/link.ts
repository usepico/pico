import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import { Endpoint } from "@usepico/server/protocol";

export type Link =
  | { readonly _tag: "Connect"; readonly endpoint: Endpoint }
  | { readonly _tag: "Refused"; readonly problem: string };

export const connectLink = "pico-next://connect?port=<port>&token=<token>";

const prefix = "pico-next://connect?";

const Query = Schema.Struct({
  port: Schema.FiniteFromString.pipe(Schema.decodeTo(Endpoint.fields.port)),
  token: Endpoint.fields.token,
});

const issues = SchemaIssue.makeFormatterStandardSchemaV1();

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

const keyOf = (segment: PropertyKey | { readonly key: PropertyKey }) =>
  String(typeof segment === "object" ? segment.key : segment);

const refused = (problem: string): Link => ({ _tag: "Refused", problem });

// Reads a link the app was opened with. Only pico-next://connect links name an endpoint.
export const readLink = (url: string): Link => {
  if (!url.startsWith(prefix)) return refused(`it is not a link of the form ${connectLink}`);
  const query: Record<string, string> = {};
  for (const pair of url.slice(prefix.length).split("&")) {
    const at = pair.indexOf("=");
    const name = at === -1 ? pair : pair.slice(0, at);
    if (Object.hasOwn(query, name)) return refused(`it names ${name} more than once`);
    try {
      query[name] = decodeURIComponent(at === -1 ? "" : pair.slice(at + 1));
    } catch {
      return refused(`its ${name} is not percent-encoded correctly`);
    }
  }
  return Result.match(Schema.decodeUnknownResult(Query)(query), {
    onSuccess: (endpoint): Link => ({ _tag: "Connect", endpoint }),
    onFailure: (error) =>
      refused(
        issues(error.issue)
          .issues.map(({ path = [], message }) =>
            [...path.map(keyOf), lowerFirst(message)].join(": "),
          )
          .join("; "),
      ),
  });
};
