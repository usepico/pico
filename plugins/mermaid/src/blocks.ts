import { Actions } from "@usepico/kernel-api";
import { MarkdownUiApi } from "@usepico/markdown-ui/api";

export const blocksOf = (text: string) => Actions.call(MarkdownUiApi.actions.parse, { text });
