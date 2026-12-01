import * as Schema from "effect/Schema";

export const kebab = "[a-z0-9]+(?:-[a-z0-9]+)*";

export const Kebab = Schema.String.check(
  Schema.isPattern(new RegExp(`^${kebab}$`), { expected: "a name in lowercase kebab" }),
);

type Alnum =
  | "a"
  | "b"
  | "c"
  | "d"
  | "e"
  | "f"
  | "g"
  | "h"
  | "i"
  | "j"
  | "k"
  | "l"
  | "m"
  | "n"
  | "o"
  | "p"
  | "q"
  | "r"
  | "s"
  | "t"
  | "u"
  | "v"
  | "w"
  | "x"
  | "y"
  | "z"
  | "0"
  | "1"
  | "2"
  | "3"
  | "4"
  | "5"
  | "6"
  | "7"
  | "8"
  | "9";

type KebabRest<S extends string> = S extends `${infer C}${infer Rest}`
  ? C extends Alnum
    ? KebabRest<Rest>
    : C extends "-"
      ? Rest extends `${infer D}${infer After}`
        ? D extends Alnum
          ? KebabRest<After>
          : false
        : false
      : false
  : true;

export type IsKebab<S extends string> = S extends `${infer C}${infer Rest}`
  ? C extends Alnum
    ? KebabRest<Rest>
    : false
  : false;

export type IsPluginId<S extends string> = S extends `${infer Scope}/${infer Name}`
  ? [IsKebab<Scope>, IsKebab<Name>] extends [true, true]
    ? true
    : false
  : false;

export type IsActionName<S extends string> = S extends `${infer Name}_${infer Verb}`
  ? [IsKebab<Name>, IsKebab<Verb>] extends [true, true]
    ? true
    : false
  : IsKebab<S>;

export interface Invalid<Expected extends string> {
  readonly "~expected": Expected;
}

export type Checked<
  S extends string,
  Ok extends boolean,
  Expected extends string,
> = string extends S ? unknown : [Ok] extends [true] ? unknown : Invalid<Expected>;
