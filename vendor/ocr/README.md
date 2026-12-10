# On-device OCR assets

Running Lab loads these files from its own origin only, when OCR is requested. The single-threaded LSTM WASM bundle contains its binary.

| Files | Pinned npm package |
| --- | --- |
| tesseract.min.js, worker.min.js, distribution notices | tesseract.js@6.0.1 |
| tesseract-core-lstm.wasm.js | tesseract.js-core@6.0.0 |
| chi_sim.traineddata.gz | @tesseract.js-data/chi_sim@1.0.0, 4.0.0_best_int |
| eng.traineddata.gz | @tesseract.js-data/eng@1.0.0, 4.0.0_best_int |

Tesseract.js, the Tesseract core, and the [tessdata_best language data](https://github.com/tesseract-ocr/tessdata_best) are available under Apache-2.0. The Apache license accompanies these files. The bundled distribution notices identify additional dependencies.
