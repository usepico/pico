const paths = {
  "panel-left": ['<rect width="18" height="18" x="3" y="3" rx="2"/>', '<path d="M9 3v18"/>'],
  plus: ['<path d="M5 12h14"/>', '<path d="M12 5v14"/>'],
  x: ['<path d="M18 6 6 18"/>', '<path d="m6 6 12 12"/>'],
  "chevron-down": ['<path d="m6 9 6 6 6-6"/>'],
  check: ['<path d="M20 6 9 17l-5-5"/>'],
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
