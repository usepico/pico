import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Endpoint, NotRunningReason, readServerFile, unopened } from "@usepico/server/protocol";
import { Connection } from "./bridge.ts";
import { serverDataDir } from "./home.ts";

const encodeConnection = Schema.encodeEffect(Connection);

export const connectionTo = (home: string): Effect.Effect<typeof Connection.Encoded> =>
  readServerFile(serverDataDir(home)).pipe(
    Effect.map((endpoint): Connection => ({ _tag: "Endpoint", endpoint })),
    Effect.catchTag("NotRunning", (error) =>
      Effect.succeed<Connection>({ _tag: "Unreachable", problem: error.message }),
    ),
    Effect.flatMap(encodeConnection),
    Effect.orDie,
    Effect.provide(NodeFileSystem.layer),
  );

// A websocket that does not open tells the window nothing, so the main process asks the port.
export const explainUnopened = (
  endpoint: unknown,
): Effect.Effect<typeof NotRunningReason.Encoded> =>
  Schema.decodeUnknownEffect(Endpoint)(endpoint).pipe(
    Effect.flatMap(unopened),
    Effect.flatMap(Schema.encodeEffect(NotRunningReason)),
    Effect.orDie,
  );
