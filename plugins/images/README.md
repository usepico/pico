# @usepico/images

Keeps the images of a session as files, small enough for a model request, hands them to other plugins by reference, reads image files for `pico/files-tools`, and, in the loop's reply hook, copies the local images a reply shows in its markdown into the reply's embeds, and downloads the pictures at the https addresses it shows once, as the reply is written, and keeps a copy. An http address, an address with a user name or password and a redirect to either stay links and are never requested.

Owns: the term image reference. The embeds it writes into replies have the type `pico/images-ui/image`, whose data is an image reference.

Rules for other plugins:

- An entry, a hook value or an action's answer carries an image's reference, never its bytes; the plugin that sends or draws the image reads them with the reference.
