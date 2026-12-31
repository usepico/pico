// A web server on this machine for the pages of a test to load over https, with a certificate made for the run:
// no private key is kept, and the window trusts only this certificate's public key.
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";

export interface Seen {
  readonly path: string;
  readonly referer: string | null;
  readonly origin: string | null;
}

const run = (command: string) => {
  const done = Bun.spawnSync(["sh", "-c", command]);
  if (done.exitCode !== 0) throw new Error(`${command}: ${done.stderr.toString()}`);
  return done.stdout.toString().trim();
};

const font = Bun.file(
  Bun.resolveSync(
    "@fontsource-variable/onest/files/onest-latin-wght-normal.woff2",
    import.meta.dirname,
  ),
);

export const pixel = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
  ),
  (each) => each.charCodeAt(0),
);

const open = { "access-control-allow-origin": "*" };

export const httpsServer = Effect.gen(function* () {
  const dir = yield* tempDir;
  run(
    `openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -keyout ${dir}/key.pem -out ${dir}/cert.pem -days 1 -subj /CN=localhost -addext subjectAltName=DNS:localhost,IP:127.0.0.1`,
  );
  const spki = run(
    `openssl x509 -in ${dir}/cert.pem -pubkey -noout | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64`,
  );
  const seen: Array<Seen> = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    tls: { cert: Bun.file(`${dir}/cert.pem`), key: Bun.file(`${dir}/key.pem`) },
    fetch: (request) => {
      const { pathname } = new URL(request.url);
      seen.push({
        path: pathname,
        referer: request.headers.get("referer"),
        origin: request.headers.get("origin"),
      });
      switch (pathname) {
        case "/script.js":
          return new Response("window.fromHttps = 'ran';", {
            headers: { "content-type": "text/javascript" },
          });
        case "/style.css":
          return new Response("#styled { color: rgb(1, 2, 3); }", {
            headers: { "content-type": "text/css" },
          });
        case "/font.woff2":
          return new Response(font, { headers: { "content-type": "font/woff2", ...open } });
        case "/image.png":
          return new Response(pixel, { headers: { "content-type": "image/png" } });
        case "/data.json":
          return Response.json({ tide: "high" }, { headers: open });
        case "/hang":
          return new Promise<Response>(() => undefined);
        default:
          return new Response("nothing here", { status: 404, headers: open });
      }
    },
  });
  yield* Effect.addFinalizer(() => Effect.promise(() => server.stop(true)));
  return { url: `https://localhost:${server.port}`, spki, seen };
});
