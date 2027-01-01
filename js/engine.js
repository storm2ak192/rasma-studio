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


function gaussBlur(src, w, h, r) {
  let out = src;
  for (let i = 0; i < 3; i++) out = boxBlur(out, w, h, r);
  return out;
}

// Canny-style hysteresis: keep weak pixels only where they connect to strong ones
function hysteresis(dog, w, h, hi, lo) {
  const n = w * h;
  const bin = new Uint8Array(n);
  const stack = new Int32Array(n);
  let sp = 0;
  for (let i = 0; i < n; i++) {
    if (dog[i] >= hi) { bin[i] = 1; stack[sp++] = i; }
  }
  while (sp > 0) {
    const i = stack[--sp];
    const y = (i / w) | 0, x = i - y * w;
    for (let dy = -1; dy <= 1; dy++) {
      const yy = y + dy; if (yy < 0 || yy >= h) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx; if (xx < 0 || xx >= w) continue;
        const j = yy * w + xx;
        if (!bin[j] && dog[j] >= lo) { bin[j] = 1; stack[sp++] = j; }
      }
    }
  }
  return bin;
}

function strokeLen(pts) {
  let len = 0;
  for (let i = 2; i < pts.length; i += 2) len += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
  return len;
}

// join stroke ends that sit close together and point the same way
function linkStrokes(strokes, maxGap) {
  const list = strokes.map((pts) => ({ pts: pts.slice() }));
  const endInfo = (pts) => ({
    s: [pts[0], pts[1]],
    e: [pts[pts.length - 2], pts[pts.length - 1]],
  });
  const dirOf = (pts, atEnd) => {
    const n = pts.length;
    const k = Math.min(6, n - 2);
    if (atEnd) return [pts[n - 2] - pts[n - 2 - k], pts[n - 1] - pts[n - 1 - k]];
    return [pts[0] - pts[k], pts[1] - pts[k + 1]];
  };
  const rev = (pts) => {
    const out = new Array(pts.length);
    for (let i = 0; i < pts.length; i += 2) {
      out[pts.length - 2 - i] = pts[i];
      out[pts.length - 1 - i] = pts[i + 1];
    }
    return out;
  };
  let changed = true, pass = 0;
  while (changed && pass++ < 5) {
    changed = false;
    for (let i = 0; i < list.length; i++) {
      if (!list[i]) continue;
      const A = list[i].pts;
      const ends = [['e', A[A.length - 2], A[A.length - 1]], ['s', A[0], A[1]]];
      let best = null, bestScore = Infinity;
      for (let j = 0; j < list.length; j++) {
        if (i === j || !list[j]) continue;
        const B = list[j].pts;
        const bends = [['s', B[0], B[1]], ['e', B[B.length - 2], B[B.length - 1]]];
        for (const [ae, ax, ay] of ends) {
          for (const [be, bx, by] of bends) {
            const d = Math.hypot(bx - ax, by - ay);
            if (d > maxGap) continue;
            // direction check: the two ends should continue into each other
            const da = dirOf(A, ae === 'e');
            const db = dirOf(B, be === 's');
            const la = Math.hypot(da[0], da[1]) || 1;
            const lb = Math.hypot(db[0], db[1]) || 1;
            const cos = (da[0] * db[0] + da[1] * db[1]) / (la * lb);
            if (cos < 0.15) continue;
            const score = d - cos * maxGap * 0.6;
            if (score < bestScore) { bestScore = score; best = { j, ae, be }; }
          }
        }
      }
      if (!best) continue;
      const B = list[best.j].pts;
      let first = A, second = B;
      if (best.ae === 's') first = rev(A);
      if (best.be === 'e') second = rev(B);
      const joined = first.concat(second);
      list[i].pts = joined;
      list[best.j] = null;
      changed = true;
    }
  }
  return list.filter(Boolean).map((o) => o.pts);
}

function chaikin(pts, iters) {
  let cur = pts;
  for (let it = 0; it < iters; it++) {
    const n = cur.length / 2;
    if (n < 3) return cur;
    const out = [cur[0], cur[1]];
    for (let i = 0; i < n - 1; i++) {
      const x0 = cur[i * 2], y0 = cur[i * 2 + 1];
      const x1 = cur[i * 2 + 2], y1 = cur[i * 2 + 3];
      out.push(x0 * 0.75 + x1 * 0.25, y0 * 0.75 + y1 * 0.25);
      out.push(x0 * 0.25 + x1 * 0.75, y0 * 0.25 + y1 * 0.75);
    }
    out.push(cur[cur.length - 2], cur[cur.length - 1]);
    cur = out;
  }
  return cur;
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

function pointsOf(flat) {
  const out = [];
  for (let i = 0; i < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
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
function otsu(hist, total) {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; thr = t; }
  }
  return thr;
}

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

  const dt = Math.max(0, Math.min(1, (detail - 1) / 9));
  const bin = new Uint8Array(n);
  let T = 0;

  if (opts.lineArt && opts.lineArt.gray) {
    // the ONNX line-art model already gives clean lines: just binarise them
    const la = opts.lineArt;
    const lc = makeCanvas(la.w, la.h);
    const lctx = lc.getContext('2d', { willReadFrequently: true });
    const id = lctx.createImageData(la.w, la.h);
    for (let i = 0, m = la.w * la.h; i < m; i++) {
      const v = la.gray[i];
      id.data[i * 4] = v; id.data[i * 4 + 1] = v; id.data[i * 4 + 2] = v; id.data[i * 4 + 3] = 255;
    }
    lctx.putImageData(id, 0, 0);
    wctx.imageSmoothingEnabled = true;
    wctx.drawImage(lc, 0, 0, ww, wh);
    const d2 = wctx.getImageData(0, 0, ww, wh).data;
    const hist = new Float64Array(256);
    for (let i = 0; i < n; i++) hist[d2[i * 4]]++;
    T = otsu(hist, n) + (detail - 6) * 5;
    T = Math.max(30, Math.min(245, T));
    for (let i = 0; i < n; i++) bin[i] = d2[i * 4] < T ? 1 : 0;
  } else {
    // grayscale
    const gray = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      gray[i] = 0.299 * px[o] + 0.587 * px[o + 1] + 0.114 * px[o + 2];
    }

    // difference of Gaussians: a pixel darker than its surroundings is a line
    const r1 = Math.max(1, Math.round(workMax / (opts.blur1 || 420)));
    const r2 = Math.max(2, Math.round(workMax / (opts.blur2 || (130 - 40 * dt))));
    const b1 = gaussBlur(gray, ww, wh, r1);
    const b2 = gaussBlur(gray, ww, wh, r2);
    const dog = new Float32Array(n);
    for (let i = 0; i < n; i++) dog[i] = b2[i] - b1[i];

    // thresholds from the distribution of positive response
    const pos = [];
    for (let i = 0; i < n; i += 5) if (dog[i] > 0) pos.push(dog[i]);
    pos.sort((a, b) => a - b);
    const pick = (q) => (pos.length ? pos[Math.min(pos.length - 1, Math.floor(pos.length * q))] : 0);
    const hiK = opts.hiK || (1.35 - 0.5 * dt);
    const hi = Math.max(2.0, pick(opts.hiQ == null ? 0.82 : opts.hiQ) * hiK);
    const lo = Math.max(1.2, hi * 0.45);
    T = hi;
    const hb = hysteresis(dog, ww, wh, hi, lo);
    for (let i = 0; i < n; i++) bin[i] = hb[i];
  }
  for (let y = 0; y < wh; y++) {
    for (let x = 0; x < ww; x++) {
      if (x < 2 || y < 2 || x >= ww - 2 || y >= wh - 2) bin[y * ww + x] = 0;
    }
  }
  let count = 0;
  for (let i = 0; i < n; i++) if (bin[i]) count++;

  thin(bin, ww, wh);

  const raw = traceSkeleton(bin, ww, wh, 4);
  const eps = Math.max(0.7, workMax / 700);
  // join broken pieces before filtering: fewer, longer, connected lines
  const isLine = !!(opts.lineArt && opts.lineArt.gray);
  const gap = opts.gapPx || (isLine ? (6 + 10 * dt) : (40 - 22 * dt));
  const rawFlat = raw.map((pts) => {
    const flat = [];
    for (const q of pts) flat.push(q[0], q[1]);
    return flat;
  });
  const linked = linkStrokes(rawFlat, gap);

  const minLen = opts.minLenPx || (isLine ? (26 - 16 * dt) : (100 - 80 * dt));
  let strokes = [];
  for (const pts of linked) {
    if (pts.length < 4) continue;
    // simplify, smooth, simplify again: the pen follows a clean curve
    const a = rdp(pointsOf(pts), eps);
    let flat = [];
    for (const q of a) flat.push(q[0], q[1]);
    flat = chaikin(flat, 3);
    const b = rdp(pointsOf(flat), eps * 0.5);
    const out = [];
    for (const q of b) out.push(q[0], q[1]);
    const len = polyLen(out);
    if (len < minLen) continue;
    strokes.push({ pts: out, len, strength: 0 });
  }

  // ---- density filter: drop short lines that sit in crowded areas (hatching)
  {
    const cell = Math.max(3, Math.round(workMax / 110));
    const gw = Math.ceil(ww / cell) + 1, gh = Math.ceil(wh / cell) + 1;
    const occ = new Uint16Array(gw * gh);
    const stamp = (st, delta) => {
      const q = st.pts;
      for (let i = 0; i < q.length; i += 2) {
        const gx = Math.min(gw - 1, Math.floor(q[i] / cell));
        const gy = Math.min(gh - 1, Math.floor(q[i + 1] / cell));
        occ[gy * gw + gx] += delta;
      }
    };
    for (const st of strokes) stamp(st, 1);
    const longLine = (0.46 - 0.26 * dt) * Math.max(ww, wh);
    const crowdMax = 2 + Math.round(8 * dt);
    const keep = [];
    for (const st of strokes) {
      if (st.len >= longLine) { keep.push(st); continue; }
      const q = st.pts;
      let sum = 0, cnt = 0;
      for (let i = 0; i < q.length; i += 2) {
        const gx = Math.min(gw - 1, Math.floor(q[i] / cell));
        const gy = Math.min(gh - 1, Math.floor(q[i + 1] / cell));
        sum += occ[gy * gw + gx]; cnt++;
      }
      const avg = cnt ? sum / cnt : 1;
      if (avg <= crowdMax) keep.push(st);
      else stamp(st, -1);
    }
    strokes = keep;
  }

  // longer lines first: silhouettes before detail
  strokes.sort((a, b) => b.len - a.len);

  return {
    workW: ww,
    workH: wh,
    imageData: imgData,
    source,
    lineMap: bin,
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
