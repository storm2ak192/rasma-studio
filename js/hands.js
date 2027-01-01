// hands.js — hand + tool sprites (cartoon group and realistic engraving group)
import { makeCanvas } from './engine.js';

const SIZE = 768;

// tip / axis are fractions of the square sprite and the tool's handle direction (radians)
export const HAND_OPTIONS = [
  {
    id: 'cartoon-light', group: 'إيد كرتونية', name: 'فاتحة', filter: 'none',
    pencil: { src: 'assets/hands/hand.svg', tip: [0.0333, 0.1867], axis: 0.197 },
    brush: { src: 'assets/hands/hand-cartoon-brush.svg', tip: [0.787, 0.995], axis: -1.94 },
  },
  {
    id: 'cartoon-tan', group: 'إيد كرتونية', name: 'سمراء', filter: 'brightness(0.78) saturate(1.25) sepia(0.22)',
    pencil: { src: 'assets/hands/hand.svg', tip: [0.0333, 0.1867], axis: 0.197 },
    brush: { src: 'assets/hands/hand-cartoon-brush.svg', tip: [0.787, 0.995], axis: -1.94 },
  },
  {
    id: 'cartoon-gray', group: 'إيد كرتونية', name: 'رمادية', filter: 'grayscale(1) brightness(0.95) contrast(1.05)',
    pencil: { src: 'assets/hands/hand.svg', tip: [0.0333, 0.1867], axis: 0.197 },
    brush: { src: 'assets/hands/hand-cartoon-brush.svg', tip: [0.787, 0.995], axis: -1.94 },
  },
  {
    id: 'real-ink', group: 'رسم واقعي', name: 'حبر أسود', filter: 'none',
    pencil: { src: 'assets/hands/hand-real-pencil.svg', tip: [0.010, 0.750], axis: -0.619 },
    brush: { src: 'assets/hands/hand-real-brush.svg', tip: [0.000, 0.165], axis: 0.602 },
  },
  {
    id: 'real-sepia', group: 'رسم واقعي', name: 'سيبيا دافي', filter: 'sepia(0.5) saturate(1.15) brightness(1.02)',
    pencil: { src: 'assets/hands/hand-real-pencil.svg', tip: [0.010, 0.750], axis: -0.619 },
    brush: { src: 'assets/hands/hand-real-brush.svg', tip: [0.000, 0.165], axis: 0.602 },
  },
];

const imgCache = new Map();
const setCache = new Map();

function loadImage(src) {
  if (imgCache.has(src)) return imgCache.get(src);
  const p = new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('failed to load ' + src));
    img.src = src;
  });
  imgCache.set(src, p);
  return p;
}

function bake(img, filter) {
  const s = Math.min(SIZE / img.width, SIZE / img.height);
  const w = img.width * s, h = img.height * s;
  const dx = (SIZE - w) / 2, dy = (SIZE - h) / 2;

  const tmp = makeCanvas(SIZE, SIZE);
  const tctx = tmp.getContext('2d');
  if (filter && filter !== 'none') tctx.filter = filter;
  tctx.drawImage(img, dx, dy, w, h);

  // white silhouette of the same art, used as a halo so the tool reads on any photo
  const halo = makeCanvas(SIZE, SIZE);
  const hctx = halo.getContext('2d');
  hctx.drawImage(tmp, 0, 0);
  hctx.globalCompositeOperation = 'source-in';
  hctx.fillStyle = '#ffffff';
  hctx.fillRect(0, 0, SIZE, SIZE);

  const c = makeCanvas(SIZE, SIZE);
  const ctx = c.getContext('2d');
  const r = Math.max(2, Math.round(SIZE / 190));
  for (let a = 0; a < 8; a++) {
    const ang = (a / 8) * Math.PI * 2;
    ctx.globalAlpha = 0.55;
    ctx.drawImage(halo, Math.cos(ang) * r, Math.sin(ang) * r);
  }
  ctx.globalAlpha = 1;
  ctx.drawImage(tmp, 0, 0);
  return c;
}

function makeTool(img, filter, tip, axis, scale) {
  return {
    canvas: bake(img, filter),
    tipX: tip[0] * SIZE,
    tipY: tip[1] * SIZE,
    axis,
    scale,
  };
}

export async function getHandSet(id) {
  const opt = HAND_OPTIONS.find((o) => o.id === id) || HAND_OPTIONS[0];
  if (setCache.has(opt.id)) return setCache.get(opt.id);
  const [pImg, bImg] = await Promise.all([loadImage(opt.pencil.src), loadImage(opt.brush.src)]);
  const set = {
    pencil: makeTool(pImg, opt.filter, opt.pencil.tip, opt.pencil.axis, opt.pencil.scale || 0.44),
    brush: makeTool(bImg, opt.filter, opt.brush.tip, opt.brush.axis, opt.brush.scale || 0.36),
  };
  setCache.set(opt.id, set);
  return set;
}

export async function preloadHands() {
  await getHandSet(HAND_OPTIONS[0].id);
}
