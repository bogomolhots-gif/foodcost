import { getDocument, GlobalWorkerOptions } from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

export function openPdf(data) {
  // We extract text only. Standard fonts such as Helvetica need no extra font files.
  return getDocument({ data: new Uint8Array(data), useWasm: false, useSystemFonts: true });
}
