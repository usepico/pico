# @usepico/theme-ui

Lets you pick the window's colors by a theme name in Settings, and recolors every open window when you save.

![Settings with the theme Dracula saved: the window is dark](docs/theme.png)

## How it behaves

- One name covers the light and the dark appearance, and the system still picks between them.
- A theme with one appearance, such as Dracula or Monokai, is the exception: the window follows that appearance, not the system's.
- The themes are Default, Arctic, Catppuccin, Catppuccin Frappé, Catppuccin Macchiato, Dracula, GitHub, Gruvbox, Monokai, One, Rosé Pine, Solarized, Synthwave and Tokyo Night.

## Watch out

- A plugin that sets colors at the stage `extend`, `filter` or `final` of the hook `pico/ui/theme` goes over the chosen theme, so with one installed the chosen theme may change no color. This plugin sets its colors at `init`.
