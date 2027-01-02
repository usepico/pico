// What the app's own page, which holds the name of the host and the menu of hosts, and the main process say to each
// other. Imports nothing, as the preload script loads it whole.
export const layerBridge = "picoLayer";

export const layerChannels = {
  // The page asks for the state, once it is listening, and gets it as the answer.
  state: "pico:layer:state",
  // The main process tells the page a new state.
  changed: "pico:layer:changed",
  // The main process tells the page to open its menu, close it or switch it.
  menu: "pico:layer:menu",
  // The page says that it opens or closes its menu, and waits until the view has the room for it.
  opening: "pico:layer:opening",
  // The page says how far its name reaches.
  size: "pico:layer:size",
  // The page says which host the person chose.
  choose: "pico:layer:choose",
  // The page says which id a host answered.
  hostId: "pico:layer:host-id",
} as const;

// The colors of the shown page that the app's page wears: a name for each, and the red, green and blue of it.
export const colorTokens = [
  "sidebar",
  "foreground",
  "muted-foreground",
  "accent",
  "popover",
  "popover-foreground",
  "border",
  "ring",
  "destructive",
] as const;
export type ColorToken = (typeof colorTokens)[number];
export type Colors = Readonly<Record<ColorToken, readonly [number, number, number]>>;

export interface HostRow {
  readonly key: string;
  readonly name: string;
  // Null until the app knows it: the icon is then the blank one.
  readonly hostId: string | null;
}

// Where the pico of a host listens, once its page has reached it.
export interface HostEndpoint {
  readonly key: string;
  readonly port: number;
  readonly token: string;
}

export interface LayerState {
  readonly hosts: ReadonlyArray<HostRow>;
  // The hosts whose page has reached their pico. The page asks each of them who it is, once.
  readonly endpoints: ReadonlyArray<HostEndpoint>;
  readonly current: string | null;
  // Set when hosts.json could not be read: the whole line, and the hosts are then none.
  readonly problem: string | null;
  // Set when the last save of hosts.json failed: the line for the foot of the menu.
  readonly saveFailure: string | null;
  // The colors of the shown page, or null for the default theme.
  readonly colors: Colors | null;
  // The width of the window in CSS pixels at the page's zoom.
  readonly windowWidth: number;
  // Whether the shown page leaves no room, so that the page draws a strip of its own.
  readonly strip: boolean;
  readonly platform: string;
}

export type MenuCommand = "open" | "close" | "toggle";

export interface LayerBridge {
  readonly state: () => Promise<LayerState>;
  readonly onChange: (listener: (state: LayerState) => void) => void;
  readonly onMenu: (listener: (command: MenuCommand) => void) => void;
  readonly opening: (open: boolean) => Promise<void>;
  readonly size: (size: { readonly right: number; readonly room: number }) => Promise<void>;
  readonly choose: (key: string) => Promise<void>;
  readonly hostId: (key: string, hostId: string) => Promise<void>;
}
