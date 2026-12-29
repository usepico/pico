const paths = {
  "panel-left": ['<rect width="18" height="18" x="3" y="3" rx="2"/>', '<path d="M9 3v18"/>'],
  plus: ['<path d="M5 12h14"/>', '<path d="M12 5v14"/>'],
  x: ['<path d="M18 6 6 18"/>', '<path d="m6 6 12 12"/>'],
  "chevron-down": ['<path d="m6 9 6 6 6-6"/>'],
  check: ['<path d="M20 6 9 17l-5-5"/>'],
  "square-pen": [
    '<path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>',
    '<path d="M18.4 2.6a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4Z"/>',
  ],
  "rotate-ccw": [
    '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>',
    '<path d="M3 3v5h5"/>',
  ],
} as const;

export type IconName = keyof typeof paths;

// Lucide's icons (ISC license), drawn in currentColor so that the text color of the button they sit in
// colors them, and hidden from assistive technology since each button has a name of its own.
export const icon = (name: IconName): SVGSVGElement => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "pico-icon");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = paths[name].join("");
  return svg;
};
