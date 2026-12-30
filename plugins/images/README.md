# @usepico/images

Keeps the images of a session as files, small enough for a model request, hands them to other plugins by reference, reads image files for `pico/files-tools`, and, in the loop's reply hook, copies the local images a reply shows in its markdown into the reply's embeds.

Owns: the term image reference. The embeds it writes into replies have the type `pico/images-ui/image`, whose data is an image reference.

Rules for other plugins:

- An entry, a hook value or an action's answer carries an image's reference, never its bytes; the plugin that sends or draws the image reads them with the reference.
