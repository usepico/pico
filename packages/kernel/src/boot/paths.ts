import * as Context from "effect/Context";
import { Paths } from "@usepico/kernel-api";

export const pathsOf = (given: Context.Service.Shape<typeof Paths>): Context.Context<Paths> =>
  Context.make(Paths, Paths.of(given));
