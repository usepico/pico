import type { InputId } from "@usepico/loop/api";
import type { Attachment } from "./held-images.ts";

interface Content {
  readonly text: string;
  readonly images: ReadonlyArray<Attachment>;
}

export interface Message extends Content {
  readonly id: InputId;
}

export interface FailedSend {
  readonly reason: string;
  readonly refusedUrls: ReadonlyArray<string>;
}

export interface Draft extends Content {
  readonly refusals: ReadonlyArray<string>;
  readonly unsent: ReadonlyArray<Message & { readonly reason: string }>;
}

export const empty: Draft = { text: "", images: [], refusals: [], unsent: [] };

export const isEmpty = ({ text, images, refusals, unsent }: Draft) =>
  text === "" && images.length === 0 && refusals.length === 0 && unsent.length === 0;

export const attach = (
  draft: Draft,
  images: ReadonlyArray<Attachment>,
  refusals: ReadonlyArray<string>,
): Draft => ({ ...draft, images: [...draft.images, ...images], refusals });

const refuse = (draft: Draft, refusal: string): Draft => ({
  ...draft,
  refusals: [...draft.refusals, refusal],
});

export const takeImage = (
  draft: Draft,
  url: string,
): readonly [ReadonlyArray<Attachment>, Draft] => [
  draft.images.filter((image) => image.url === url),
  { ...draft, images: draft.images.filter((image) => image.url !== url) },
];

export const refuseImage = (
  draft: Draft,
  url: string,
  refusal: string,
): readonly [ReadonlyArray<Attachment>, Draft] => {
  const [refused, left] = takeImage(draft, url);
  return [refused, refused.length === 0 ? draft : refuse(left, refusal)];
};

export const takeContent = (draft: Draft): readonly [Content | undefined, Draft] => {
  const text = draft.text.trim() === "" ? "" : draft.text;
  if (text === "" && draft.images.length === 0) return [undefined, { ...draft, refusals: [] }];
  return [
    { text, images: draft.images },
    { ...draft, text: "", images: [], refusals: [] },
  ];
};

export const takeUnsent = (draft: Draft, id: InputId): readonly [Message | undefined, Draft] => [
  draft.unsent.find((each) => each.id === id),
  { ...draft, unsent: draft.unsent.filter((each) => each.id !== id) },
];

export const keepUnsent = (
  draft: Draft,
  { id, text, images }: Message,
  { reason, refusedUrls }: FailedSend,
): Draft => {
  const left = images.filter(({ url }) => !refusedUrls.includes(url));
  return text === "" && left.length === 0
    ? refuse(draft, reason)
    : { ...draft, unsent: [...draft.unsent, { id, text, images: left, reason }] };
};
