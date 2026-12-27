import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ModelRef, Usage } from "@usepico/models/api";
import { recordsFromEntries } from "@usepico/usage/api";

const Counted = Schema.Struct({ model: ModelRef, usage: Usage });
const decode = Schema.decodeUnknownOption(Counted);

export const usageOf = (after: string | null) =>
  recordsFromEntries("model-result", after, (data) => {
    const counted = decode(data);
    return Option.isSome(counted) ? { purpose: "chat", ...counted.value } : undefined;
  });
