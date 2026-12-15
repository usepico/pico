import * as EffectContext from "effect/Context";

interface PathsShape {
  readonly data: string;
  readonly user: string;
  readonly homedir: string;
}

export class Paths extends EffectContext.Service<Paths, PathsShape>()("@usepico/kernel-api/Paths") {
  static readonly data = Paths.useSync((paths) => paths.data);
  static readonly user = Paths.useSync((paths) => paths.user);
  static readonly homedir = Paths.useSync((paths) => paths.homedir);
}
