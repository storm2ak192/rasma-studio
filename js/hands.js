// hands.js — hand + tool sprites (cartoon group and realistic engraving group)
import { makeCanvas } from './engine.js';

const SIZE = 768;

// tip / axis are fractions of the square sprite and the tool's handle direction (radians)
export const HAND_OPTIONS = [
  {
    id: 'cartoon-light', group: 'إيد كرتونية', name: 'فاتحة', filter: 'none', skin: ['#f7d5b5', '#8a5a3b'],
    pencil: { src: 'assets/hands/hand.svg', tip: [0.0333, 0.1867], axis: 0.197 },
    brush: { src: 'assets/hands/hand-cartoon-brush.svg', tip: [0.787, 0.995], axis: -1.94 },
  },
  {
    id: 'cartoon-tan', group: 'إيد كرتونية', name: 'سمراء', filter: 'brightness(0.78) saturate(1.25) sepia(0.22)', skin: ['#d9a071', '#6b3f28'],
    pencil: { src: 'assets/hands/hand.svg', tip: [0.0333, 0.1867], axis: 0.197 },
    brush: { src: 'assets/hands/hand-cartoon-brush.svg', tip: [0.787, 0.995], axis: -1.94 },
  },
  {
    id: 'cartoon-gray', group: 'إيد كرتونية', name: 'رمادية', filter: 'grayscale(1) brightness(0.95) contrast(1.05)', skin: null,
    pencil: { src: 'assets/hands/hand.svg', tip: [0.0333, 0.1867], axis: 0.197 },
    brush: { src: 'assets/hands/hand-cartoon-brush.svg', tip: [0.787, 0.995], axis: -1.94 },
  },
  {
    id: 'real-ink', group: 'رسم واقعي', name: 'جلد طبيعي', filter: 'none', skin: ['#f2cba8', '#4a3226'],
    pencil: { src: 'assets/hands/hand-real-pencil.svg', tip: [0.010, 0.750], axis: -0.619 },
    brush: { src: 'assets/hands/hand-real-brush.svg', tip: [0.000, 0.165], axis: 0.602 },
  },
  {
    id: 'real-sepia', group: 'رسم واقعي', name: 'سيبيا دافي', filter: 'sepia(0.5) saturate(1.15) brightness(1.02)', skin: ['#e8c49a', '#5a3a22'],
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

function hexRGB(h) {
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
}

// engraving-style art is black on white: fill the shape with skin, keep the lines as shading
function colourise(cv, lightHex, darkHex) {
  const ctx = cv.getContext('2d');
  const w = cv.width, h = cv.height;
  const probe = ctx.getImageData(0, 0, w, h).data;
  let sat = 0, n = 0;
  for (let i = 0; i < probe.length; i += 4 * 17) {
    if (probe[i + 3] < 40) continue;
    const mx = Math.max(probe[i], probe[i + 1], probe[i + 2]), mn = Math.min(probe[i], probe[i + 1], probe[i + 2]);
    sat += mx ? (mx - mn) / mx : 0;
    n++;
  }
  if (n && sat / n > 0.16) return cv; // already coloured art

  const art = makeCanvas(w, h);
  {
    const actx = art.getContext('2d');
    if ('filter' in actx) actx.filter = 'contrast(1.7) brightness(1.18)';
    actx.drawImage(cv, 0, 0);
  }

  ctx.clearRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(art, 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = lightHex;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'multiply';
  ctx.globalAlpha = 0.45;
  ctx.drawImage(art, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  // warm shadow tint so it does not read as flat colour
  ctx.globalCompositeOperation = 'source-atop';
  ctx.globalAlpha = 0.05;
  ctx.fillStyle = darkHex;
  ctx.fillRect(0, 0, w, h);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  return cv;
}

function bake(img, filter, skin) {
  const s = Math.min(SIZE / img.width, SIZE / img.height);
  const w = img.width * s, h = img.height * s;
  const dx = (SIZE - w) / 2, dy = (SIZE - h) / 2;

  const tmp = makeCanvas(SIZE, SIZE);
  const tctx = tmp.getContext('2d');
  if (filter && filter !== 'none') tctx.filter = filter;
  tctx.drawImage(img, dx, dy, w, h);
  if (skin) colourise(tmp, skin[0], skin[1]);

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

function makeTool(img, filter, tip, axis, scale, skin) {
  return {
    canvas: bake(img, filter, skin),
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
    pencil: makeTool(pImg, opt.filter, opt.pencil.tip, opt.pencil.axis, opt.pencil.scale || 0.44, opt.skin),
    brush: makeTool(bImg, opt.filter, opt.brush.tip, opt.brush.axis, opt.brush.scale || 0.36, opt.skin),
  };
  setCache.set(opt.id, set);
  return set;
}

export async function preloadHands() {
  await getHandSet(HAND_OPTIONS[0].id);
}
