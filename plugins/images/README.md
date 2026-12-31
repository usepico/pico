# @usepico/images

Lets the model see images, and shows the images in its replies. It keeps each image a session uses as a file small enough for a model request.

The model reads a picture with `read` of [files-tools](../files-tools/README.md). The tool result carries a reference, not the bytes:

```
read  logo.png
-> PNG image, 3x2

stored with the tool result, in place of the bytes:
[{"session":"01KDVDNA006WS0A7AS7VS1T4TR","hash":"…","mime":"image/png","width":3,"height":2}]
```

## How it behaves

- `pico/images/add` keeps a PNG, JPEG, GIF or WebP as an upright PNG or JPEG of at most 1568 pixels a side and about 500 KB. The same image added again gives the same reference.
- The images of a reply's `![alt](path)`, local or from the web, become embeds of type `pico/images-ui/image`, drawn by [images-ui](../images-ui/README.md).
- Images are deleted with their session.

## Watch out

- Put the reference in an entry, a hook value or an action's answer, never the bytes. The plugin that sends or draws the image reads them with `pico/images/read`.
