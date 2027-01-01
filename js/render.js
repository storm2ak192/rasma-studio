// render.js — deterministic frame renderer (pencil pass + colour pass)
import { makeCanvas } from './engine.js';

const MOVE_WEIGHT = 0.3;
const BASE_AXIS = Math.atan2(49, 245); // pencil axis inside the hand sprite

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function hash2(x, y, s) {
  const h = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453;
  return h - Math.floor(h);
}

function buildRegions(lineMap, w, h) {
  const n = w * h;
  const labels = new Int32Array(n).fill(-1);
  const regions = [];
  const stack = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    if (lineMap[i] || labels[i] !== -1) continue;
    const id = regions.length;
    let sp = 0;
    stack[sp++] = i;
    labels[i] = id;
    let area = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
    while (sp) {
      const p = stack[--sp];
      const x = p % w, y = (p - x) / w;
      area++;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && !lineMap[p - 1] && labels[p - 1] === -1) { labels[p - 1] = id; stack[sp++] = p - 1; }
      if (x < w - 1 && !lineMap[p + 1] && labels[p + 1] === -1) { labels[p + 1] = id; stack[sp++] = p + 1; }
      if (y > 0 && !lineMap[p - w] && labels[p - w] === -1) { labels[p - w] = id; stack[sp++] = p - w; }
      if (y < h - 1 && !lineMap[p + w] && labels[p + w] === -1) { labels[p + w] = id; stack[sp++] = p + w; }
    }
    regions.push({ id, area, x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1 });
  }
  return { labels, regions };
}

export class PathPlayer {
  constructor(segs) {
    this.segs = segs;
    this.cum = new Float64Array(segs.length + 1);
    let acc = 0;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      const len = Math.hypot(s.x1 - s.x0, s.y1 - s.y0);
      s.len = len;
      s.wlen = s.kind === 'move' ? len * MOVE_WEIGHT : len;
      this.cum[i + 1] = acc + s.wlen;
      acc += s.wlen;
    }
    this.total = acc;
    this.i = 0;
    this.d = 0;
    const f = segs[0];
    this.pos = { x: f ? f.x0 : 0, y: f ? f.y0 : 0, angle: 0, moving: true };
  }

  reset() {
    this.i = 0; this.d = 0;
    const f = this.segs[0];
    if (f) { this.pos.x = f.x0; this.pos.y = f.y0; }
  }

  seekTo(target, onDraw) {
    target = Math.max(0, Math.min(this.total, target));
    if (target <= this.d) return;
    const segs = this.segs;
    while (this.i < segs.length) {
      const s = segs[this.i];
      const segStart = this.cum[this.i], segEnd = this.cum[this.i + 1];
      if (segEnd <= this.d) { this.i++; continue; }
      if (segStart >= target) break;
      const w0 = Math.max(segStart, this.d) - segStart;
      const w1 = Math.min(segEnd, target) - segStart;
      const t0 = s.wlen > 0 ? w0 / s.wlen : 0;
      const t1 = s.wlen > 0 ? w1 / s.wlen : 1;
      const ax = s.x0 + (s.x1 - s.x0) * t0, ay = s.y0 + (s.y1 - s.y0) * t0;
      const bx = s.x0 + (s.x1 - s.x0) * t1, by = s.y0 + (s.y1 - s.y0) * t1;
      if (s.kind === 'draw' && onDraw) onDraw(ax, ay, bx, by, s);
      this.pos.x = bx; this.pos.y = by;
      this.pos.angle = Math.atan2(s.y1 - s.y0, s.x1 - s.x0);
      this.pos.moving = s.kind === 'move';
      if (target >= segEnd) { this.i++; this.d = segEnd; }
      else { this.d = target; break; }
    }
    this.d = target;
  }
}

export class SketchRenderer {
  /**
   * cfg: { analysis, strokes, width, opts, hand }
   */
  constructor(cfg) {
    const a = cfg.analysis;
    this.analysis = a;
    this.strokes = cfg.strokes;
    this.opts = cfg.opts;
    this.W = Math.max(2, Math.round(cfg.width));
    this.scale = this.W / a.workW;
    this.H = Math.max(2, Math.round(a.workH * this.scale));
    this.hand = cfg.hand || null;
    this.pencil = this.hand ? this.hand.pencil : null;
    this.brushTool = this.hand ? this.hand.brush : null;

    this.out = makeCanvas(this.W, this.H);
    this.ctx = this.out.getContext('2d');
    this.ink = makeCanvas(this.W, this.H);
    this.inkCtx = this.ink.getContext('2d');
    this.colored = makeCanvas(this.W, this.H);
    this.colCtx = this.colored.getContext('2d');
    this.colCtx.imageSmoothingEnabled = true;
    this.colCtx.imageSmoothingQuality = 'high';

    this.sketchDur = Math.max(0.5, this.opts.sketchDur);
    this.colorDur = Math.max(0, this.opts.colorDur);
    this.tail = 0.8;
    this.fade = this.opts.fadeOut ? 0.9 : 0;
    this.totalDur = this.sketchDur + this.colorDur + this.tail;

    this.inkColor = this.opts.ink || '#26262b';
    this.lineW = Math.max(1.5, this.W / 420);

    // ---- pencil path
    const sk = [];
    let px = null, py = null;
    for (const st of this.strokes) {
      const p = st.pts;
      if (!p || p.length < 4) continue;
      if (px !== null) sk.push({ kind: 'move', x0: px, y0: py, x1: p[0], y1: p[1] });
      for (let i = 2; i < p.length; i += 2) {
        sk.push({ kind: 'draw', x0: p[i - 2], y0: p[i - 1], x1: p[i], y1: p[i + 1] });
      }
      px = p[p.length - 2]; py = p[p.length - 1];
    }
    this.sketch = new PathPlayer(sk);
    this.sketchSpeed = this.sketch.total / this.sketchDur;

    // ---- colour layers
    this.brush = Math.max(18, Math.round(a.workW / 12));
    // full-resolution colour source so the painted result stays sharp
    this.colorLow = makeCanvas(this.W, this.H);
    {
      const c = this.colorLow.getContext('2d');
      c.imageSmoothingQuality = 'high';
      if (this.opts.mode === 'gray' && 'filter' in c) c.filter = 'grayscale(1)';
      if (a.source) c.drawImage(a.source, 0, 0, this.W, this.H);
      else if (this.analysis.imageData) {
        const t = makeCanvas(a.workW, a.workH);
        t.getContext('2d').putImageData(this.analysis.imageData, 0, 0);
        c.drawImage(t, 0, 0, this.W, this.H);
      }
    }
    this.maskLow = makeCanvas(a.workW, a.workH);
    this.maskCtx = this.maskLow.getContext('2d');
    this.maskCtx.lineCap = 'round';
    this.maskCtx.lineJoin = 'round';
    this.maskCtx.strokeStyle = '#fff';
    this.patch = makeCanvas(1, 1);

    // ---- colour path: fill the closed areas the lines made, biggest first
    const wide = Math.max(24, Math.round(a.workW / 9));
    this.wideBrush = wide;
    this.regionData = buildRegions(a.lineMap, a.workW, a.workH);
    const labels = this.regionData.labels;
    const bandH = Math.max(24, Math.round(a.workH / 7));
    const regions = this.regionData.regions.slice().sort((p, q) => {
      const by = Math.floor((p.y0 + p.y1) / 2 / bandH), bq = Math.floor((q.y0 + q.y1) / 2 / bandH);
      if (by !== bq) return by - bq;
      return p.x0 - q.x0;
    });
    const cl = [];
    let cx = null, cy = null;
    const minArea = 12;
    for (const r of regions) {
      if (r.area < minArea) continue;
      const bw = Math.max(5, Math.min(wide, Math.min(r.w, r.h) + 2));
      const rowStep = Math.max(2, Math.min(r.h, Math.round(bw * 0.65)));
      const runs = [];
      for (let y = r.y0; y <= r.y1; y += rowStep) {
        const row = [];
        let st = -1;
        for (let x = r.x0; x <= r.x1 + 1; x++) {
          const inside = x <= r.x1 && labels[y * a.workW + x] === r.id;
          if (inside && st < 0) st = x;
          else if (!inside && st >= 0) { row.push([st, x - 1, y]); st = -1; }
        }
        if (runs.length % 2 === 1) row.reverse();
        for (const seg of row) runs.push(seg);
      }
      for (const [x0, x1, y] of runs) {
        if (cx !== null) cl.push({ kind: 'move', x0: cx, y0: cy, x1: x0, y1: y });
        cl.push({ kind: 'draw', x0, y0: y, x1, y1: y, wide: true, w: bw, region: r.id });
        cx = x1; cy = y;
      }
    }
    // final sweep: make sure every area gets painted (nothing left white)
    {
      const sw = Math.round(wide * 1.5);
      const rowStep = Math.max(3, Math.round(sw * 0.75));
      let dir = 1, sx = null, sy = null;
      for (let y = rowStep * 0.5; y <= a.workH + sw * 0.5; y += rowStep) {
        const x0 = dir > 0 ? -sw * 0.5 : a.workW + sw * 0.5;
        const x1 = dir > 0 ? a.workW + sw * 0.5 : -sw * 0.5;
        if (sx !== null) cl.push({ kind: 'move', x0: sx, y0: sy, x1: x0, y1: y });
        cl.push({ kind: 'draw', x0, y0: y, x1, y1: y, wide: true, w: sw, region: -2 });
        sx = x1; sy = y;
        dir = -dir;
      }
    }
    this.regionsById = new Map(regions.map((r) => [r.id, r]));
    this.color = new PathPlayer(cl);
    this.colorSpeed = this.colorDur > 0 && this.color.total > 0 ? this.color.total / this.colorDur : 0;

    this.handAngle = 0;
    this.reset();
  }

  reset() {
    this.sketch.reset();
    this.color.reset();
    this.inkCtx.clearRect(0, 0, this.W, this.H);
    this.colCtx.clearRect(0, 0, this.W, this.H);
    this.maskCtx.clearRect(0, 0, this.analysis.workW, this.analysis.workH);
    this.handAngle = 0;
    this.lastT = 0;
    this.drawFrame(0);
  }

  get duration() { return this.totalDur; }

  paintPieces(pieces) {
    if (!pieces.length) return;
    const groups = new Map();
    for (const p of pieces) {
      const k = p[5];
      let list = groups.get(k);
      if (!list) groups.set(k, list = []);
      list.push(p);
    }
    for (const [rid, list] of groups) this.paintGroup(rid, list);
  }

  regionMaskFor(r) {
    const key = r ? r.id : -2;
    if (this._maskRegionId === key && this._maskCanvas) return this._maskCanvas;
    const a = this.analysis;
    if (!r) {
      const cv = makeCanvas(a.workW, a.workH);
      const cx = cv.getContext('2d');
      const id = cx.createImageData(a.workW, a.workH);
      for (let i = 0; i < a.workW * a.workH; i++) {
        const j = i * 4;
        id.data[j] = 255; id.data[j + 1] = 255; id.data[j + 2] = 255; id.data[j + 3] = 255;
      }
      cx.putImageData(id, 0, 0);
      this._maskRegionId = key; this._maskCanvas = cv;
      return cv;
    }
    const bw = r.x1 - r.x0 + 1, bh = r.y1 - r.y0 + 1;
    const cv = makeCanvas(bw, bh);
    const cx = cv.getContext('2d');
    const id = cx.createImageData(bw, bh);
    const labels = this.regionData.labels;
    for (let y = r.y0; y <= r.y1; y++) {
      for (let x = r.x0; x <= r.x1; x++) {
        if (labels[y * a.workW + x] === r.id) {
          const i = ((y - r.y0) * bw + (x - r.x0)) * 4;
          id.data[i] = 255; id.data[i + 1] = 255; id.data[i + 2] = 255; id.data[i + 3] = 255;
        }
      }
    }
    cx.putImageData(id, 0, 0);
    this._maskRegionId = key;
    this._maskCanvas = cv;
    return cv;
  }

  paintGroup(rid, pieces) {
    if (!pieces.length) return;
    const a = this.analysis;
    const defB = this.brush;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    let maxBrush = defB;
    const buckets = new Map();
    for (const p of pieces) {
      const [ax, ay, bx, by, bb] = p;
      const w = bb || defB;
      if (w > maxBrush) maxBrush = w;
      if (ax < x0) x0 = ax; if (bx < x0) x0 = bx;
      if (ay < y0) y0 = ay; if (by < y0) y0 = by;
      if (ax > x1) x1 = ax; if (bx > x1) x1 = bx;
      if (ay > y1) y1 = ay; if (by > y1) y1 = by;
      let list = buckets.get(w);
      if (!list) buckets.set(w, list = []);
      list.push(ax, ay, bx, by);
    }

    // 1. grow the mask, feathered with three passes
    const mctx = this.maskCtx;
    const passes = [[1.0, 1.0], [0.72, 1.0]];
    if ('shadowBlur' in mctx) { mctx.shadowColor = '#fff'; mctx.shadowBlur = Math.max(2, defB * 0.22); }
    for (const [k, alpha] of passes) {
      mctx.globalAlpha = alpha;
      for (const [w, list] of buckets) {
        mctx.lineWidth = w * k;
        mctx.beginPath();
        for (let i = 0; i < list.length; i += 4) {
          mctx.moveTo(list[i], list[i + 1]);
          mctx.lineTo(list[i + 2], list[i + 3]);
        }
        mctx.stroke();
      }
    }
    mctx.globalAlpha = 1;

    // 2. composite the freshly painted patch
    const pad = Math.ceil(maxBrush * 0.6) + 1;
    const bx0 = Math.floor(Math.max(0, x0 - pad)), by0 = Math.floor(Math.max(0, y0 - pad));
    const bx1 = Math.ceil(Math.min(a.workW, x1 + pad)), by1 = Math.ceil(Math.min(a.workH, y1 + pad));
    if (bx1 <= bx0 || by1 <= by0) return;
    const bw = bx1 - bx0, bh = by1 - by0;
    const s = this.scale;
    const pbw = Math.max(1, Math.round(bw * s)), pbh = Math.max(1, Math.round(bh * s));
    const p = this.patch;
    if (p.width < pbw || p.height < pbh) {
      p.width = Math.max(p.width, pbw);
      p.height = Math.max(p.height, pbh);
    }
    const pctx = p.getContext('2d');
    pctx.setTransform(1, 0, 0, 1, 0, 0);
    pctx.globalCompositeOperation = 'source-over';
    pctx.clearRect(0, 0, p.width, p.height);
    pctx.imageSmoothingQuality = 'high';
    pctx.drawImage(this.colorLow, bx0 * s, by0 * s, bw * s, bh * s, 0, 0, pbw, pbh);
    pctx.globalCompositeOperation = 'destination-in';
    pctx.drawImage(this.maskLow, bx0, by0, bw, bh, 0, 0, pbw, pbh);
    if (rid === -2) {
      const rm = this.regionMaskFor(null);
      pctx.drawImage(rm, 0, 0, a.workW, a.workH, -bx0 * s, -by0 * s, a.workW * s, a.workH * s);
    } else if (rid >= 0) {
      const region = this.regionsById.get(rid);
      if (region) {
        const rm = this.regionMaskFor(region);
        const rw = region.x1 - region.x0 + 1, rh = region.y1 - region.y0 + 1;
        pctx.drawImage(rm, 0, 0, rw, rh, (region.x0 - bx0) * s, (region.y0 - by0) * s, rw * s, rh * s);
      }
    }
    pctx.globalCompositeOperation = 'source-over';
    this.colCtx.drawImage(p, 0, 0, pbw, pbh, bx0 * s, by0 * s, pbw, pbh);
  }

  drawFrame(t) {
    const ctx = this.ctx;
    const { W, H } = this;

    const sT = Math.min(t, this.sketchDur);
    const inkPieces = [];
    this.sketch.seekTo(sT * this.sketchSpeed, (ax, ay, bx, by) => {
      inkPieces.push([ax, ay, bx, by]);
    });
    if (inkPieces.length) {
      const s = this.scale;
      const amp = 0.5;
      const ic = this.inkCtx;
      ic.lineCap = 'round';
      ic.lineJoin = 'round';
      ic.strokeStyle = this.inkColor;
      ic.globalAlpha = 0.9;
      ic.lineWidth = this.lineW;
      ic.beginPath();
      for (const [ax, ay, bx, by] of inkPieces) {
        const j1x = (hash2(ax, ay, 1) - 0.5) * amp, j1y = (hash2(ax, ay, 2) - 0.5) * amp;
        const j2x = (hash2(bx, by, 1) - 0.5) * amp, j2y = (hash2(bx, by, 2) - 0.5) * amp;
        ic.moveTo((ax + j1x) * s, (ay + j1y) * s);
        ic.lineTo((bx + j2x) * s, (by + j2y) * s);
      }
      ic.stroke();
      ic.globalAlpha = 0.2;
      ic.lineWidth = this.lineW * 0.6;
      ic.beginPath();
      for (const [ax, ay, bx, by] of inkPieces) {
        ic.moveTo((ax + 0.6) * s, (ay - 0.45) * s);
        ic.lineTo((bx + 0.6) * s, (by - 0.45) * s);
      }
      ic.stroke();
      ic.globalAlpha = 1;
    }

    let colorMoving = false;
    if (this.colorDur > 0 && t > this.sketchDur) {
      const cT = Math.min(t - this.sketchDur, this.colorDur);
      const pieces = [];
      this.color.seekTo(cT * this.colorSpeed, (ax, ay, bx, by, seg) => {
        const w = seg && seg.wide ? (seg.w || this.wideBrush) : this.brush;
        pieces.push([ax, ay, bx, by, w, seg && seg.region != null ? seg.region : -1]);
      });
      this.paintPieces(pieces);
      colorMoving = this.color.d < this.color.total;
    }

    // ---- compose
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.fillStyle = this.opts.bg || '#ffffff';
    ctx.fillRect(0, 0, W, H);
    if (this.colorDur > 0) ctx.drawImage(this.colored, 0, 0);
    const inkEnd = this.sketchDur + this.colorDur;
    let inkAlpha = 1;
    if (this.colorDur > 0 && t > inkEnd - 0.6) inkAlpha = Math.max(0, 1 - (t - (inkEnd - 0.6)) / 0.6);
    if (inkAlpha > 0) {
      ctx.globalAlpha = inkAlpha;
      ctx.drawImage(this.ink, 0, 0);
      ctx.globalAlpha = 1;
    }

    const handEnd = this.sketchDur + this.colorDur;
    const inSketch = t <= this.sketchDur;
    const tool = inSketch ? this.pencil : this.brushTool;
    if (tool && this.opts.showHand !== false && t < handEnd + 0.2) {
      const player = inSketch ? this.sketch : this.color;
      const pos = player.pos;
      const moving = inSketch ? this.sketch.d < this.sketch.total : colorMoving;
      if (pos) {
        let target = 0;
        if (moving) target = Math.max(-0.34, Math.min(0.34, wrapAngle(pos.angle - tool.axis)));
        this.handAngle += (target - this.handAngle) * 0.35;
        const sprite = tool.canvas;
        const handW = (tool.scale || this.opts.handScale || 0.44) * W;
        const s = handW / sprite.width;
        const tipX = tool.tipX * s, tipY = tool.tipY * s;
        const alpha = t > handEnd ? Math.max(0, 1 - (t - handEnd) / 0.2) : 1;
        ctx.globalAlpha = alpha;
        ctx.save();
        const hx = Math.max(0.04 * this.analysis.workW, Math.min(this.analysis.workW * 0.96, pos.x));
        const hy = Math.max(0.04 * this.analysis.workH, Math.min(this.analysis.workH * 0.96, pos.y));
        ctx.translate(hx * this.scale, hy * this.scale);
        ctx.rotate(this.handAngle);
        ctx.drawImage(sprite, -tipX, -tipY, sprite.width * s, sprite.height * s);
        ctx.restore();
        ctx.globalAlpha = 1;
      }
    }

    if (this.fade > 0 && t > this.totalDur - this.fade) {
      const k = Math.min(1, Math.max(0, (t - (this.totalDur - this.fade)) / this.fade));
      ctx.globalAlpha = k;
      ctx.fillStyle = this.opts.bg || '#ffffff';
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    this.lastT = t;
  }
}
