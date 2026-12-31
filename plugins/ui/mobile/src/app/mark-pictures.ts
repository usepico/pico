import { markElement } from "@usepico/host-mark";

const POINTS = 64;
const SCALE = 3;

const picture = (hostId: string, scheme: "light" | "dark") =>
  new Promise<string>((resolve, reject) => {
    const svg = markElement(document, hostId, `${POINTS}px`);
    svg.setAttribute("style", `${svg.getAttribute("style") ?? ""};color-scheme:${scheme}`);
    const url = URL.createObjectURL(
      new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }),
    );
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = POINTS * SCALE;
      canvas.height = POINTS * SCALE;
      canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/png").split(",")[1] ?? "");
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`the icon of ${hostId} did not draw`));
    };
    image.src = url;
  });

// The icon of each host as a light and a dark PNG, base64, drawn by the same code as every other icon.
export const picturesOf = (hostIds: ReadonlyArray<string>) =>
  Promise.all(
    hostIds.map(async (hostId) => ({
      hostId,
      light: await picture(hostId, "light"),
      dark: await picture(hostId, "dark"),
    })),
  );
