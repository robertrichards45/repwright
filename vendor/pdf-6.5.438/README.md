# PDF.js browser assets

Unmodified legacy browser assets (which include the upstream compatibility polyfills) and Apache-2.0 license from Mozilla's pinned
[pdfjs-dist 6.5.438 release](https://github.com/mozilla/pdf.js/releases/tag/v6.5.438).
SHA256SUMS records the exact shipped assets. Only the reader and text worker are
served. No viewer, renderer, sandbox, OCR service or Node canvas dependency is
installed in production. The import screen downloads these assets on demand,
not at app startup. When updating the version, refresh the license and hashes,
update the versioned paths in the server and reader, and repeat the offline
browser acceptance checks.
