# Show an image

Front-end code that shows an image of `pico/images` renders `Image` with the image's reference and never reads the bytes itself.

- `Image` is phrasing content, so it may stand inside a paragraph.
- It reads the image when it is mounted, so code that hides an image leaves it out of the view.
- Give `Image.render` a `fallback` that says the image is missing, for when `pico/images-ui` is off.
- A daemon plugin whose UI plugin replaces `Image` requires `ImagesUiApi`.
