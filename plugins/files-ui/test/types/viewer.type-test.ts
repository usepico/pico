// Compiled by `bun run typecheck` and never run.
import type * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { type Content, FileView, FileViewer } from "@usepico/files-ui/api";
import type { FileViewProps } from "@usepico/files-ui/api";
import { FilePicture } from "@usepico/files-ui/api";
import type { Daemon } from "@usepico/ui/client";

class Chart extends Feature.Service<Chart>()("acme/chart-ui/chart", {
  props: Schema.Struct({ text: Schema.String }),
}) {}

const Plain = FileView("acme/chart-ui/plain");
const Drawn = FileView("acme/chart-ui/drawn");

type Needs<L> = L extends Layer.Layer<infer _A, infer _E, infer R> ? R : never;
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

const plainText = Plain.toLayer(FileViewer.text((h, { text }) => h.pre(text)));
const plainDirectory = Plain.toLayer(FileViewer.directory((h) => h.div));
const plainBytes = Plain.toLayer(
  FileViewer.bytes((h, { file, data }) => h.p(`${file.path}: ${data.length} bytes`)),
);

export const textKeepsNothingExtra: Same<Needs<typeof plainText>, Content> = true;
export const directoryKeepsNothingExtra: Same<Needs<typeof plainDirectory>, Daemon> = true;
export const bytesKeepsNothingExtra: Same<Needs<typeof plainBytes>, Content> = true;

const drawnText = Drawn.toLayer(
  FileViewer.text((h, { text }) =>
    Chart.render(h, { props: { text }, fallback: () => h.pre(text) }),
  ),
);
const drawnDirectory = Drawn.toLayer(
  FileViewer.directory((h) => Chart.render(h, { props: { text: "" }, fallback: () => h.p("…") })),
);

const drawnBytes = Drawn.toLayer(
  FileViewer.bytes((h, { data }) =>
    Chart.render(h, { props: { text: String(data.length) }, fallback: () => h.p("…") }),
  ),
);

export const textCarriesChart: Same<Needs<typeof drawnText>, Content | Chart> = true;
export const directoryCarriesChart: Same<Needs<typeof drawnDirectory>, Daemon | Chart> = true;
export const bytesCarriesChart: Same<Needs<typeof drawnBytes>, Content | Chart> = true;

type Props = typeof FileViewProps.Type;
export const viewerIsText: Same<Props["viewer"], string | undefined> = true;
export const arrivalsAreCounted: Same<Props["arrivals"], number | undefined> = true;
export const pictureSaysWhereItStands = Drawn.toLayer(
  FileViewer.text((h) =>
    FilePicture.render(h, {
      // @ts-expect-error a picture says whether it stands in a link
      props: { path: "/a.png", alt: "a" },
      fallback: () => h.span("a"),
    }),
  ),
);
