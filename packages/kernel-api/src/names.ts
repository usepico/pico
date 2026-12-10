import * as Schema from "effect/Schema";

export const kebab = "[a-z0-9]+(?:-[a-z0-9]+)*";

export const Kebab = Schema.String.check(
  Schema.isPattern(new RegExp(`^${kebab}$`), { expected: "a name in lowercase kebab" }),
);

export const ActionName = Schema.String.check(
  Schema.isPattern(new RegExp(`^${kebab}/${kebab}/${kebab}$`), {
    expected: "an action name, <scope>/<name>/<key> in lowercase kebab",
  }),
).pipe(Schema.brand("ActionName"));
export type ActionName = typeof ActionName.Type;

export const HookName = Schema.String.check(
  Schema.isPattern(new RegExp(`^${kebab}/${kebab}/${kebab}$`), {
    expected: "a hook name, <scope>/<name>/<key> in lowercase kebab",
  }),
).pipe(Schema.brand("HookName"));
export type HookName = typeof HookName.Type;

export const PluginName = Schema.String.check(
  Schema.isPattern(new RegExp(`^${kebab}/${kebab}$`), {
    expected: "a plugin name, <scope>/<name> in lowercase kebab",
  }),
).pipe(Schema.brand("PluginName"));
export type PluginName = typeof PluginName.Type;

export const kernelName = "pico/kernel";
export type KernelName = typeof kernelName & PluginName;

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

export type IsPluginName<S extends string> = S extends `${infer Scope}/${infer Name}`
  ? [IsKebab<Scope>, IsKebab<Name>] extends [true, true]
    ? true
    : false
  : false;

export interface Invalid<Expected extends string> {
  readonly "~expected": Expected;
}

export type Checked<
  S extends string,
  Ok extends boolean,
  Expected extends string,
> = string extends S ? unknown : [Ok] extends [true] ? unknown : Invalid<Expected>;
