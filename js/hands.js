// hands.js — hand sprites, baked once per variant
import { makeCanvas } from './engine.js';

export const HAND_VARIANTS = [
  { id: 'light', name: 'إيد فاتحة', filter: 'none' },
  { id: 'tan', name: 'إيد سمراء', filter: 'brightness(0.78) saturate(1.25) sepia(0.22)' },
  { id: 'gray', name: 'إيد رمادية', filter: 'grayscale(1) brightness(0.95) contrast(1.05)' },
];

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('failed to load ' + src));
    img.src = src;
  });
}

let cache = null;

export async function loadHands(src = 'assets/hands/hand.svg') {
  if (cache) return cache;
  const img = await loadImage(src);
  const vb = 300; // svg viewBox
  const size = 1024;
  const tipX = 10 / vb * size;
  const tipY = 56 / vb * size;
  const hands = {};
  for (const v of HAND_VARIANTS) {
    const c = makeCanvas(size, size);
    const ctx = c.getContext('2d');
    if (v.filter && v.filter !== 'none') ctx.filter = v.filter;
    ctx.drawImage(img, 0, 0, size, size);
    hands[v.id] = { canvas: c, tipX, tipY, width: size, height: size };
  }
  cache = hands;
  return hands;
}
