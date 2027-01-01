# @usepico/images-ui

Shows the images of a reply, and any image that pico holds, in the desktop window.

![A reply with an image](docs/reply.png)

## How it behaves

- An image keeps its own size, and shrinks to the width of the space it is in.
- While pico is not connected it says "Image available when connected to pico" and tries again every second.
- An image that cannot be read says "The image could not be loaded" and the reason.
- In a reply, `![alt](address)` shows the image in place when the address is a file or a web address of a PNG, JPEG, GIF or WebP picture that pico can read.

## Watch out

- Code that shows an image renders `Image` with the image's reference: [Show an image](docs/show-an-image.md).
