// Demo only. Load the model on demand and keep the cropped image on this device.
window.DemoOCR = {
  async read(image, progress = () => {}) {
    const base = new URL('/ocr/', location.href).href;
    let worker, timer, expired = false;
    const stages = {
      'loading tesseract core': [0, 10], 'initializing tesseract': [10, 10],
      'loading language traineddata': [20, 30], 'initializing api': [50, 10],
      'recognizing text': [60, 40]
    };
    let last = 0;
    async function run() {
      worker = await Tesseract.createWorker(['eng', 'chi_sim'], Tesseract.OEM.LSTM_ONLY, {
        workerPath: base + 'worker.min.js', workerBlobURL: false,
        corePath: base + 'tesseract-core-lstm.wasm.js', langPath: base,
        errorHandler() {}, // The worker also rejects its job promise.
        logger({status, progress: fraction}) {
          if (expired || !Object.hasOwn(stages, status)) return;
          const [start, span] = stages[status];
          last = Math.max(last, Math.round(start + span * fraction));
          progress(last);
        }
      });
      if (expired) return worker.terminate();
      await worker.setParameters({tessedit_pageseg_mode: Tesseract.PSM.SINGLE_BLOCK});
      const {data} = await worker.recognize(image);
      return data.text.trim();
    }
    try {
      return await Promise.race([run(), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('OCR timeout')), 90000);
      })]);
    } finally {
      expired = true;
      clearTimeout(timer);
      await worker?.terminate();
    }
  }
};
