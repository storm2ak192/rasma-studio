// engine.js — turn a photo into an ordered set of pencil strokes
// Pipeline: blur -> difference of Gaussians -> threshold -> thin -> trace -> simplify

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

// ---------------------------------------------------------------- blur
function boxBlur(src, w, h, r) {
  if (r <= 0) return src.slice();
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const d = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let sum = 0;
    const row = y * w;
    for (let x = -r; x <= r; x++) sum += src[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / d;
      const add = Math.min(w - 1, x + r + 1);
      const sub = Math.max(0, x - r);
      sum += src[row + add] - src[row + sub];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -r; y <= r; y++) sum += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / d;
      const add = Math.min(h - 1, y + r + 1);
      const sub = Math.max(0, y - r);
      sum += tmp[add * w + x] - tmp[sub * w + x];
    }
  }
  return out;
}

// ---------------------------------------------------------------- Zhang-Suen thinning
function thin(bin, w, h) {
  const img = bin;
  let changed = true;
  const idx = (x, y) => y * w + x;
  let guard = 0;
  while (changed && guard++ < 40) {
    changed = false;
    for (let step = 0; step < 2; step++) {
      const del = [];
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = idx(x, y);
          if (!img[i]) continue;
          const p2 = img[idx(x, y - 1)], p3 = img[idx(x + 1, y - 1)], p4 = img[idx(x + 1, y)];
          const p5 = img[idx(x + 1, y + 1)], p6 = img[idx(x, y + 1)], p7 = img[idx(x - 1, y + 1)];
          const p8 = img[idx(x - 1, y)], p9 = img[idx(x - 1, y - 1)];
          const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (B < 2 || B > 6) continue;
          const seq = [p2, p3, p4, p5, p6, p7, p8, p9, p2];
          let A = 0;
          for (let k = 0; k < 8; k++) if (seq[k] === 0 && seq[k + 1] === 1) A++;
          if (A !== 1) continue;
          if (step === 0) {
            if (p2 * p4 * p6 !== 0) continue;
            if (p4 * p6 * p8 !== 0) continue;
          } else {
            if (p2 * p4 * p8 !== 0) continue;
            if (p2 * p6 * p8 !== 0) continue;
          }
          del.push(i);
        }
      }
      if (del.length) {
        changed = true;
        for (const i of del) img[i] = 0;
      }
    }
  }
  return img;
}

// ---------------------------------------------------------------- skeleton tracing
function traceSkeleton(bin, w, h, minPts) {
  const visited = new Uint8Array(w * h);
  const NB = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
  const at = (x, y) => (x >= 0 && x < w && y >= 0 && y < h) ? bin[y * w + x] : 0;
  const degree = (x, y) => {
    let c = 0;
    for (let k = 0; k < 8; k++) if (at(x + NB[k][0], y + NB[k][1])) c++;
    return c;
  };
  const walk = (sx, sy) => {
    const pts = [];
    let x = sx, y = sy, dx = 0, dy = 0;
    let guard = 0;
    while (guard++ < 200000) {
      visited[y * w + x] = 1;
      pts.push([x, y]);
      let best = -1, bestScore = -Infinity;
      for (let k = 0; k < 8; k++) {
        const nx = x + NB[k][0], ny = y + NB[k][1];
        if (!at(nx, ny) || visited[ny * w + nx]) continue;
        const dot = dx || dy ? NB[k][0] * dx + NB[k][1] * dy : 0;
        const score = dot * 2 + (NB[k][0] === 0 || NB[k][1] === 0 ? 0.5 : 0);
        if (score > bestScore) { bestScore = score; best = k; }
      }
      if (best < 0) break;
      dx = NB[best][0]; dy = NB[best][1];
      x += dx; y += dy;
    }
    return pts;
  };
  const strokes = [];
  // start from endpoints first so lines aren't chopped at junctions
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      if (!bin[y * w + x] || visited[y * w + x]) continue;
      if (degree(x, y) === 1) {
        const pts = walk(x, y);
        if (pts.length >= minPts) strokes.push(pts);
      }
    }
  }
  // then whatever is left (closed loops)
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      if (!bin[y * w + x] || visited[y * w + x]) continue;
      const pts = walk(x, y);
      if (pts.length >= minPts) strokes.push(pts);
    }
  }
  return strokes;
}

// ---------------------------------------------------------------- RDP
function rdp(pts, eps) {
  const n = pts.length;
  if (n < 3) return pts.slice();
  const keep = new Uint8Array(n);
  keep[0] = 1; keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  const eps2 = eps * eps;
  while (stack.length) {
    const [i0, i1] = stack.pop();
    if (i1 - i0 < 2) continue;
    const x0 = pts[i0][0], y0 = pts[i0][1], x1 = pts[i1][0], y1 = pts[i1][1];
    const dx = x1 - x0, dy = y1 - y0;
    const len2 = dx * dx + dy * dy || 1e-9;
    let best = -1, bestD = -1;
    for (let i = i0 + 1; i < i1; i++) {
      const px = pts[i][0] - x0, py = pts[i][1] - y0;
      let t = (px * dx + py * dy) / len2;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      const ex = px - t * dx, ey = py - t * dy;
      const d2 = ex * ex + ey * ey;
      if (d2 > bestD) { bestD = d2; best = i; }
    }
    if (bestD > eps2) {
      keep[best] = 1;
      stack.push([i0, best], [best, i1]);
    }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i]);
  return out;
}

function polyLen(pts) {
  let len = 0;
  for (let i = 2; i < pts.length; i += 2) {
    len += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
  }
  return len;
}

// ---------------------------------------------------------------- main
/**
 * @param {ImageBitmap|HTMLImageElement|HTMLCanvasElement} source
 * @param {{mode?:'color'|'bw'|'gray', detail?:number, workMax?:number}} opts
 */
export function analyzeImage(source, opts = {}) {
  const mode = opts.mode || 'color';
  const detail = Math.max(1, Math.min(10, opts.detail == null ? 6 : opts.detail));
  const workMax = opts.workMax || 540;

  const aspect = source.width / source.height;
  let ww, wh;
  if (aspect >= 1) { ww = workMax; wh = Math.max(2, Math.round(workMax / aspect)); }
  else { wh = workMax; ww = Math.max(2, Math.round(workMax * aspect)); }

  const work = makeCanvas(ww, wh);
  const wctx = work.getContext('2d', { willReadFrequently: true });
  wctx.imageSmoothingQuality = 'high';
  wctx.drawImage(source, 0, 0, ww, wh);
  const imgData = wctx.getImageData(0, 0, ww, wh);
  const px = imgData.data;
  const n = ww * wh;

  // grayscale
  const gray = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    gray[i] = 0.299 * px[o] + 0.587 * px[o + 1] + 0.114 * px[o + 2];
  }

  // difference of Gaussians: a pixel darker than its surroundings is a line
  const r1 = Math.max(1, Math.round(workMax / 540));
  const r2 = Math.max(2, Math.round(workMax / 190));
  const b1 = boxBlur(gray, ww, wh, r1);
  const b2 = boxBlur(gray, ww, wh, r2);
  const dog = new Float32Array(n);
  for (let i = 0; i < n; i++) dog[i] = b2[i] - b1[i];

  // threshold from the distribution of positive response
  const pos = [];
  for (let i = 0; i < n; i += 5) if (dog[i] > 0) pos.push(dog[i]);
  pos.sort((a, b) => a - b);
  const pick = (q) => (pos.length ? pos[Math.min(pos.length - 1, Math.floor(pos.length * q))] : 0);
  const detailK = 1.35 - detail * 0.09; // detail 1 -> 1.26, detail 10 -> 0.45
  let T = Math.max(1.6, pick(0.72) * detailK);

  const bin = new Uint8Array(n);
  let count = 0;
  for (let y = 1; y < wh - 1; y++) {
    for (let x = 1; x < ww - 1; x++) {
      const i = y * ww + x;
      if (dog[i] > T) { bin[i] = 1; count++; }
    }
  }

  thin(bin, ww, wh);

  const raw = traceSkeleton(bin, ww, wh, 4);
  const eps = Math.max(0.7, workMax / 700);
  const minLen = Math.max(6, workMax * (0.014 + (6 - Math.min(6, detail)) * 0.002));
  const strokes = [];
  for (const pts of raw) {
    const simp = rdp(pts, eps);
    if (simp.length < 2) continue;
    const flat = [];
    for (const q of simp) flat.push(q[0], q[1]);
    const len = polyLen(flat);
    if (len < minLen) continue;
    strokes.push({ pts: flat, len, strength: 0 });
  }

  // longer lines first: silhouettes before detail
  strokes.sort((a, b) => b.len - a.len);

  return {
    workW: ww,
    workH: wh,
    imageData: imgData,
    strokes,
    lineCount: strokes.length,
    threshold: T,
    inkPixels: count,
  };
}

// ---------------------------------------------------------------- ordering
export function orderStrokes(strokes, mode = 'auto') {
  const list = strokes.slice();
  if (mode === 'top') {
    list.sort((a, b) => (a.pts[1] - b.pts[1]) || (a.pts[0] - b.pts[0]));
  } else if (mode === 'detail') {
    list.sort((a, b) => a.len - b.len);
  } else {
    list.sort((a, b) => b.len - a.len);
  }
  return list;
}
