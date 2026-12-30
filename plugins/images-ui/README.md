# @usepico/images-ui

Draws an image from its reference in the desktop window, at its own size or as wide as the space it is in.

Owns: the Feature `pico/images-ui/image`, and the embed type `pico/images-ui/image` with its EmbedView `pico/images-ui/image/embed-view`, which draws the pictures in replies through `Image`.

Rules for other plugins:

- Front-end code that shows an image of `pico/images` renders `Image` with the image's reference and never reads the bytes itself.
- `Image` is phrasing content, so it may stand inside a paragraph. It reads the image when it is mounted, so code that hides an image leaves it out of the view.
- Code that shows an image gives `Image.render` a `fallback` that says the image is missing, for when `pico/images-ui` is off.
- A daemon plugin whose UI plugin replaces `Image` requires `ImagesUiApi`.
