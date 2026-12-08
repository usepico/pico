declare const UsesId: unique symbol;

export interface Uses<Id extends string> {
  readonly [UsesId]: Id;
}
