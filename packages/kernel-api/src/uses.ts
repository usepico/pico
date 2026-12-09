declare const UsesName: unique symbol;

export interface Uses<Name extends string> {
  readonly [UsesName]: Name;
}
