// The engine, worker, core and both language files are built into this
// installation. Only the optional recognition button loads this module.
import Tesseract from 'tesseract.js/dist/tesseract.esm.min.js';
import workerPath from 'tesseract.js/dist/worker.min.js?url';
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
export async function readPhoto(image, signal, progress) {
  if (signal.aborted || !image.naturalWidth || !image.naturalHeight) throw new Error('Missing image');
  const scale = Math.min(1, 2000 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.naturalWidth * scale);
  canvas.height = Math.round(image.naturalHeight * scale);
  const context = canvas.getContext('2d');
  context.fillStyle = 'white';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  let worker;
  const cancel = () => worker?.terminate();
  signal.addEventListener('abort', cancel);
  try {
    const langPath = new URL(import.meta.env.BASE_URL + 'assets/ocr-v1', location.origin).href;
    if (signal.aborted) return '';
    worker = await Tesseract.createWorker('rus+eng', Tesseract.OEM.LSTM_ONLY, {
      langPath, corePath, workerPath, workerBlobURL: false, cacheMethod: 'none',
      // Job failures reject their promise. Never log receipt data.
      errorHandler: () => {},
      logger: update => {
        if (update.status === 'recognizing text' && !signal.aborted) progress(Math.round(update.progress * 100));
      },
    });
    if (signal.aborted) return '';
    const result = await worker.recognize(canvas, { tessedit_pageseg_mode: Tesseract.PSM.SINGLE_BLOCK });
    return result.data.text.trim();
  } finally {
    signal.removeEventListener('abort', cancel);
    canvas.width = canvas.height = 0;
    await worker?.terminate();
  }
}
