import type { SessionId } from "@usepico/transcript/api";
import type { Opened, PopupService, Row } from "../../key.ts";

export interface Handler {
  readonly type: string;
  readonly service: PopupService;
}

export interface Current {
  readonly handler: Handler;
  readonly opened: Opened;
  readonly session: SessionId;
  // The rows the popup answered for `opened`, or the earlier range's while `answered` is false.
  rows: ReadonlyArray<Row>;
  answered: boolean;
  // 200 ms passed without an answer: the earlier rows are gone and the list says it is loading.
  waited: boolean;
  // The index in `rows` of the row Enter takes, or -1 when no row can be chosen. Once rows are drawn it follows the
  // row by its id, whatever the popup sends, until the user moves it.
  active: number;
}

export interface Key {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  readonly repeat: boolean;
  readonly preventDefault: () => void;
}

export const sameRange = (a: Opened, b: Opened) =>
  a.from === b.from && a.to === b.to && a.query === b.query && a.next === b.next;

export const pluginOf = (type: string) => type.slice(0, Math.max(0, type.lastIndexOf("/")));
