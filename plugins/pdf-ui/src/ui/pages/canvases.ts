export const onPhone = () => CSS.supports("-webkit-touch-callout", "none");

// WebKit on a phone or tablet draws nothing on a canvas of more than 4096 by 4096 pixels.
const mostPixels = () => (onPhone() ? 2 ** 24 : 2 ** 25);
const side = 16_384;

// A canvas of this many pixels, or of the same shape with the most a canvas can have.
export const canvasOf = (width: number, height: number) => {
  const fits = Math.min(
    1,
    Math.sqrt(mostPixels() / (width * height)),
    side / Math.max(width, height),
  );
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(width * fits));
  canvas.height = Math.max(1, Math.floor(height * fits));
  return canvas;
};

// WebKit keeps the memory of a canvas until it is collected, unless the canvas has no pixels.
export const dropCanvas = (canvas: HTMLCanvasElement) => {
  canvas.width = 0;
  canvas.height = 0;
  canvas.remove();
};
