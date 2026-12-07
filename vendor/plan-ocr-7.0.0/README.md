# Optional local OCR engine for BeyondRep plan images

Only the following original assets are served, on demand.
- `tesseract.min.js` and `worker.min.js` (and their license notices): exact npm `tesseract.js@7.0.0` distributions, Apache-2.0, [source](https://github.com/naptha/tesseract.js/tree/v7.0.0).
- `tesseract-core-lstm.js` and `tesseract-core-lstm.wasm`: exact npm `tesseract.js-core@7.0.0`, Apache-2.0, [source](https://github.com/naptha/tesseract.js-core).
- `eng.traineddata.gz`: deterministic `gzip -n` of the unmodified English model from [tessdata_fast 87416418657359cb625c412a48b6e1d6d41c29bd](https://github.com/tesseract-ocr/tessdata_fast/tree/87416418657359cb625c412a48b6e1d6d41c29bd), Apache-2.0. Raw SHA-256: `7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2`.

The main license and original third-party notices are retained. Do not fetch models from a CDN at runtime. These files are public engine code, never a customer's image or plan. Review the size, license, version, and exact hashes when updating them.
