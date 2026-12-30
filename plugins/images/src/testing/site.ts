import * as Effect from "effect/Effect";

export const certificate = `${import.meta.dirname}/../../test/tls/cert.pem`;
const key = `${import.meta.dirname}/../../test/tls/key.pem`;

export interface Seen {
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
}

type Answer = Response | Promise<Response>;
type Routes = Readonly<Record<string, (request: Request) => Answer>>;

const serve = (routes: Routes, tls: boolean) =>
  Effect.gen(function* () {
    const seen: Array<Seen> = [];
    const server = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          idleTimeout: 0,
          ...(tls ? { tls: { cert: Bun.file(certificate), key: Bun.file(key) } } : {}),
          fetch: (request) => {
            const { pathname, search } = new URL(request.url);
            seen.push({ path: pathname + search, headers: Object.fromEntries(request.headers) });
            return routes[pathname]?.(request) ?? new Response("no such page", { status: 404 });
          },
        }),
      ),
      (running) => Effect.promise(() => running.stop(true)),
    );
    return {
      at: `${tls ? "https" : "http"}://127.0.0.1:${server.port}`,
      seen,
      stop: Effect.promise(() => server.stop(true)),
    };
  });

// A web server on this machine, https with a certificate that every test process and the test
// daemons trust, that answers each path with what routes has for it and records each request it gets.
// Its port refuses connections again after stop or once the scope closes.
export const secureSite = (routes: Routes) => serve(routes, true);

export const plainSite = (routes: Routes) => serve(routes, false);
