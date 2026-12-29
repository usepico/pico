# @usepico/images

Keeps the images of a session as files, small enough for a model request, hands them to other plugins by reference, reads image files for `pico/files-tools`, and copies the local images a reply shows in its markdown before the reply is written.

Owns: the term image reference.

Rules for other plugins:

- An entry, a hook value or an action's answer carries an image's reference, never its bytes; the plugin that sends or draws the image reads them with the reference.
