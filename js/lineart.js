// lineart.js — photo -> clean line art with an ONNX model, fully in the browser
const MODEL_URL = 'assets/model/model.onnx';
let sessionPromise = null;

export function ortAvailable() {
  return typeof window !== 'undefined' && typeof window.ort !== 'undefined';
}

export function getSession(onProgress) {
  if (sessionPromise) return sessionPromise;
  sessionPromise = (async () => {
    if (!ortAvailable()) throw new Error('onnxruntime غير محمّل');
    const res = await fetch(MODEL_URL, { cache: 'force-cache' });
    if (!res.ok) throw new Error('تعذّر تحميل الموديل (' + res.status + ')');
    const total = Number(res.headers.get('content-length') || 0);
    let buf;
    if (res.body && res.body.getReader && total > 0) {
      const reader = res.body.getReader();
      const chunks = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.length;
        if (onProgress) onProgress(Math.min(0.99, got / total));
      }
      const all = new Uint8Array(got);
      let off = 0;
      for (const c of chunks) { all.set(c, off); off += c.length; }
      buf = all.buffer;
    } else {
      buf = await res.arrayBuffer();
    }
    if (onProgress) onProgress(1);
    return window.ort.InferenceSession.create(buf, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });
  })();
  sessionPromise.catch(() => { sessionPromise = null; });
  return sessionPromise;
}

// returns { gray: Uint8ClampedArray (0..255), w, h } — dark pixels are lines
export async function lineArt(source, maxSide = 384, onProgress) {
  const sess = await getSession(onProgress);
  const ar = source.width / source.height;
  let W, H;
  if (ar >= 1) { W = maxSide; H = Math.round(maxSide / ar / 32) * 32; }
  else { H = maxSide; W = Math.round(maxSide * ar / 32) * 32; }
  W = Math.max(64, W); H = Math.max(64, H);

  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(source, 0, 0, W, H);
  const d = cx.getImageData(0, 0, W, H).data;
  const n = W * H;
  const data = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    data[i] = d[i * 4] / 255;
    data[n + i] = d[i * 4 + 1] / 255;
    data[2 * n + i] = d[i * 4 + 2] / 255;
  }
  const out = await sess.run({ input: new window.ort.Tensor('float32', data, [1, 3, H, W]) });
  const o = out[Object.keys(out)[0]];
  const gray = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) gray[i] = Math.max(0, Math.min(1, o.data[i])) * 255;
  return { gray, w: W, h: H };
}
