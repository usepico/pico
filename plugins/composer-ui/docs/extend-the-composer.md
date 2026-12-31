# Extend the composer

## Show it

Code that shows the composer gives `Composer.render` a `fallback` that says the message field is missing, for when `pico/composer-ui` is off. A daemon plugin whose UI plugin replaces the composer requires `ComposerUiApi`.

## Panels, the row and popups

A panel that takes the message field's place, and the row and popup rules, are in the descriptions of the hooks `panels`, `row` and `popups` in [src/api.ts](../src/api.ts).

## Chips

The draft keeps a chip as its marker, and the composer names no mention type. A popup's row makes a chip, and so does a pasted marker. A chip in a sent or unsent message runs `pico/ui/links` with its marker's href, and is a link that opens the target with `reveal` once a plugin claims it. The chip in the message field is never one. `MessageText` draws a message's text that way.
