# @usepico/fetch

Reads http and https URLs for `pico/files-tools`: a web page as markdown, JSON indented, and any other file as the server sent it.

Owns: the download folder of each session.

Rules for other plugins:

- `pico/files-tools` asks its readers again about a downloaded file, so a reader of a file format gets that format from the web too, under the file ending its Content-Type names.
