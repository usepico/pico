# @usepico/images-ui

Draws an image from its reference in the desktop window, at its own size or as wide as the space it is in.

Owns: the Features `pico/images-ui/image` and `pico/images-ui/image/embed-view`, which draws the reply embeds of `pico/images`.

Rules for other plugins:

- Front-end code that shows an image of `pico/images` renders `Image` with the image's reference and never reads the bytes itself.
- `Image` is phrasing content, so it may stand inside a paragraph. It reads the image when it is mounted, so code that hides an image leaves it out of the view.
- Code that shows an image gives `Image.render` a `fallback` that says the image is missing, for when `pico/images-ui` is off.
- With `pico/images-ui` off, the images a reply shows stay links with their alt text.
- A daemon plugin whose UI plugin replaces `Image` requires `ImagesUiApi`.
