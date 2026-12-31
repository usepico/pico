# @usepico/theme-ui

Lets the person pick the window's colors by a theme name in Settings, and recolors every open window when they save.

Owns: the setting `pico/theme-ui/theme`, one name for the light and the dark appearance, among Default, Arctic, Catppuccin, Catppuccin Frappé, Catppuccin Macchiato, Dracula, GitHub, Gruvbox, Monokai, One, Rosé Pine, Solarized, Synthwave and Tokyo Night, and the colors of those themes, which set every color token of `pico/ui/theme`.

Rules for other plugins:

- The themes' handlers of `pico/ui/theme` run at stage `init`, so a plugin that sets colors at `extend`, `filter` or `final` goes over the chosen theme, whatever name is chosen.
- A theme that has one value for `background` in both appearances is one-sided, such as Dracula or Monokai, and the window then follows that appearance and not the system's.
