import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import * as SchemaTransformation from "effect/SchemaTransformation";

type Empty = { readonly [key: string]: never };

const fieldsOf = (value: unknown): ReadonlyArray<string> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.keys(value)
    : undefined;

const isEmpty = (value: unknown): value is Empty => fieldsOf(value)?.length === 0;

const rejection = (value: unknown): string => {
  const fields = fieldsOf(value);
  return fields === undefined
    ? `it takes {}, and it got ${Formatter.format(value)}`
    : `it takes no fields, and it got ${fields.join(", ")}`;
};

export const EmptyObject = Schema.declareConstructor<Empty>()(
  [],
  () => (value) =>
    isEmpty(value)
      ? Effect.succeed(value)
      : Effect.fail(new SchemaIssue.InvalidValue({ message: rejection(value) }, value)),
  {
    toCodecJson: () =>
      Schema.link<Empty>()(
        Schema.Record(Schema.String, Schema.Never),
        SchemaTransformation.passthrough(),
      ),
  },
);
