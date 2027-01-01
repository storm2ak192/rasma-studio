// app.js — UI + orchestration
import { analyzeImage, orderStrokes } from './engine.js';
import { lineArt, ortAvailable } from './lineart.js';
import { SketchRenderer } from './render.js';
import { getHandSet, HAND_OPTIONS } from './hands.js';
import { exportMp4, exportWebm, hasWebCodecs } from './encode.js';

const $ = (id) => document.getElementById(id);

const state = {
  bitmap: null,
  fileName: 'image',
  analysis: null,
  strokes: [],
  hands: null,
  handId: 'cartoon-light',
  hand: null,
  mode: 'color',
  detail: 6,
  order: 'auto',
  sketchDur: 10,
  colorDur: 6,
  quality: 'hd',
  fps: 30,
  bg: '#ffffff',
  fadeOut: true,
  preview: null,
  playing: false,
  raf: 0,
  busy: false,
  abort: false,
  lastResultUrl: null,
};

// ---------------------------------------------------------------- helpers
function showOverlay(title, sub, { spinner = true, bar = false } = {}) {
  $('overlayTitle').textContent = title;
  $('overlaySub').textContent = sub || '';
  $('overlay').hidden = false;
  $('spinner').classList.toggle('hidden', !spinner);
  $('overlayBar').style.width = bar ? '0%' : '0%';
  $('overlayBar').parentElement.style.display = bar ? 'block' : 'none';
  $('cancelBtn').hidden = !bar;
}
function setProgress(p) {
  $('overlayBar').style.width = Math.round(Math.max(0, Math.min(1, p)) * 100) + '%';
}
function hideOverlay() { $('overlay').hidden = true; }
const tick = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

function aspect() {
  if (!state.bitmap) return 1;
  return state.bitmap.width / state.bitmap.height;
}

function exportWidth(quality) {
  // short side target, long side cap
  const short = quality === 'hd' ? 1080 : 720;
  const longCap = quality === 'hd' ? 1920 : 1280;
  const a = aspect();
  let w, h;
  if (a >= 1) { h = short; w = Math.round(short * a); if (w > longCap) { w = longCap; h = Math.round(longCap / a); } }
  else { w = short; h = Math.round(short / a); if (h > longCap) { h = longCap; w = Math.round(longCap * a); } }
  w -= w % 2; h -= h % 2;
  return w;
}

function renderOpts() {
  const ink = state.mode === 'bw' ? '#1d1d1f' : (state.mode === 'gray' ? '#3a3a3f' : '#26262b');
  return {
    mode: state.mode,
    sketchDur: state.sketchDur,
    colorDur: state.mode === 'bw' ? 0 : state.colorDur,
    bg: state.bg,
    ink,
    fadeOut: state.fadeOut,
    showHand: true,
    handScale: 0.44,
  };
}

function handFor() {
  return state.hand;
}

// ---------------------------------------------------------------- analysis
async function analyzeNow() {
  let la = null;
  if (ortAvailable()) {
    try {
      const first = !state.modelReady;
      showOverlay(first ? 'بنحمّل محرك الخطوط…' : 'بنحوّل الصورة لرسمة…',
        first ? 'تحميل أول مرة بس (~17 ميجا) وبيتخزن بعد كده' : 'بنطلّع خطوط نظيفة من الصورة',
        { spinner: true, bar: first });
      await tick();
      la = await lineArt(state.bitmap, state.quality === 'hd' ? 512 : 384, (p) => setProgress(p * 0.85));
      state.modelReady = true;
    } catch (e) {
      console.warn('محرك الخطوط مش متاح، هنشتغل بالطريقة القديمة', e);
      la = null;
    }
  }
  showOverlay('بنحلّل الصورة…', 'بنرتّب الخطوط وننعّمها');
  await tick();
  const t0 = performance.now();
  state.analysis = analyzeImage(state.bitmap, { mode: state.mode, detail: state.detail, lineArt: la });
  state.strokes = orderStrokes(state.analysis.strokes, state.order);
  const ms = Math.round(performance.now() - t0);
  hideOverlay();
  return ms;
}

function resortStrokes() {
  if (!state.analysis) return;
  state.strokes = orderStrokes(state.analysis.strokes, state.order);
}

// ---------------------------------------------------------------- preview
function buildPreview(autoplay = true) {
  if (!state.analysis) return;
  stopPreview();
  const a = aspect();
  const long = 720;
  let w = a >= 1 ? long : Math.round(long * a);
  const preview = new SketchRenderer({
    analysis: state.analysis,
    strokes: state.strokes,
    width: w,
    opts: renderOpts(),
    hand: handFor(),
  });
  state.preview = preview;
  const stage = $('stage');
  stage.width = preview.W;
  stage.height = preview.H;
  blit();
  $('metaText').textContent = `${preview.W}×${preview.H} معاينة · المدة ${preview.duration.toFixed(1)} ث`;
  if (autoplay) playPreview();
}

function blit() {
  const stage = $('stage');
  const ctx = stage.getContext('2d');
  ctx.clearRect(0, 0, stage.width, stage.height);
  if (state.preview) ctx.drawImage(state.preview.out, 0, 0);
}

function playPreview() {
  if (!state.preview) return;
  stopPreview();
  state.playing = true;
  $('playBtn').classList.add('is-playing');
  const preview = state.preview;
  const dur = preview.duration;
  let cycleT0 = performance.now();
  preview.reset();
  const frame = (now) => {
    if (!state.playing) return;
    let t = (now - cycleT0) / 1000;
    if (t > dur + 0.8) { cycleT0 = now; t = 0; preview.reset(); }
    preview.drawFrame(Math.min(t, dur));
    blit();
    state.raf = requestAnimationFrame(frame);
  };
  state.raf = requestAnimationFrame(frame);
}

function stopPreview() {
  state.playing = false;
  $('playBtn').classList.remove('is-playing');
  if (state.raf) cancelAnimationFrame(state.raf);
  state.raf = 0;
}

// ---------------------------------------------------------------- export
async function download() {
  if (!state.analysis || state.busy) return;
  state.busy = true;
  state.abort = false;
  stopPreview();
  const w = exportWidth(state.quality);
  const fps = state.fps;
  showOverlay('بنجهّز الرندر…', 'كل حاجة بتحصل على جهازك', { spinner: true, bar: true });
  await tick();

  const renderer = new SketchRenderer({
    analysis: state.analysis,
    strokes: state.strokes,
    width: w,
    opts: renderOpts(),
    hand: handFor(),
  });

  const started = performance.now();
  const onProgress = (p) => {
    if (state.abort) throw new Error('cancelled');
    setProgress(p);
    $('overlayTitle').textContent = 'بنرسم ونرمّز الفيديو…';
    $('overlaySub').textContent = `${Math.round(p * 100)}% · ${renderer.W}×${renderer.H} · ${fps}fps`;
  };

  try {
    let out;
    if (hasWebCodecs()) {
      out = await exportMp4(renderer, { fps, onProgress });
    } else {
      $('overlayTitle').textContent = 'المتصفح مش بيدعم MP4 مباشرة…';
      $('overlaySub').textContent = 'بنسجّل WebM بدل منه';
      out = await exportWebm(renderer, { fps, onProgress });
    }
    const ext = out.mime.includes('mp4') ? 'mp4' : 'webm';
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const name = `rasma-${stamp}.${ext}`;
    const url = URL.createObjectURL(out.blob);
    if (state.lastResultUrl) URL.revokeObjectURL(state.lastResultUrl);
    state.lastResultUrl = url;
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    showResult(url, ext, out.blob.size, Math.round((performance.now() - started) / 100) / 10);
    hideOverlay();
  } catch (err) {
    hideOverlay();
    if (String(err && err.message) === 'cancelled') {
      console.warn('render cancelled');
    } else {
      state.lastError = String(err && err.message ? err.message : err);
      alert('حصلت مشكلة في الرندر: ' + state.lastError);
      console.error(err);
    }
  } finally {
    state.busy = false;
  }
}

function showResult(url, ext, bytes, seconds) {
  let box = document.getElementById('resultBox');
  if (!box) {
    box = document.createElement('div');
    box.id = 'resultBox';
    const panel = document.querySelector('.panel');
    panel.insertBefore(box, document.querySelector('.mini'));
  }
  const mb = (bytes / 1048576).toFixed(1);
  box.innerHTML = `
    <p class="done-note">تم ✅ فيديو ${ext.toUpperCase()} — ${mb} ميجا، اترندر في ${seconds} ثانية.
    <a href="${url}" download>تحميل تاني</a></p>
    <video class="result-video" controls playsinline src="${url}"></video>`;
}

// ---------------------------------------------------------------- image load
async function handleFile(file) {
  if (!file) return;
  if (!/^image\//.test(file.type)) {
    alert('اختار صورة من فضلك (JPG أو PNG أو WEBP).');
    return;
  }
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    state.bitmap = bmp;
    state.fileName = (file.name || 'image').replace(/\.[^.]+$/, '');
    $('uploadView').hidden = true;
    $('studioView').hidden = false;
    await analyzeNow();
    buildPreview(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (err) {
    console.error(err);
    alert('مش قادر أقرا الصورة دي. جرّب صورة تانية (JPG أو PNG).');
  }
}

// ---------------------------------------------------------------- wiring
function setChipGroup(id, value, onChange) {
  const group = $(id);
  group.addEventListener('click', (e) => {
    const btn = e.target.closest('.chip');
    if (!btn) return;
    [...group.querySelectorAll('.chip')].forEach((b) => {
      const on = b === btn;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    onChange(btn.dataset.v);
  });
}

async function init() {
  // hand options, grouped: cartoon / realistic
  const sel = $('handSelect');
  const groups = new Map();
  for (const opt of HAND_OPTIONS) {
    let g = groups.get(opt.group);
    if (!g) {
      g = document.createElement('optgroup');
      g.label = opt.group;
      groups.set(opt.group, g);
      sel.appendChild(g);
    }
    const o = document.createElement('option');
    o.value = opt.id;
    o.textContent = opt.name;
    g.appendChild(o);
  }
  sel.value = state.handId;
  state.hand = await getHandSet(state.handId).catch((e) => { console.error(e); return null; });

  $('fileInput').addEventListener('change', (e) => handleFile(e.target.files[0]));

  const dz = $('dropZone');
  ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('over'); }));
  dz.addEventListener('drop', (e) => {
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) handleFile(f);
  });

  sel.addEventListener('change', async () => {
    state.handId = sel.value;
    state.hand = await getHandSet(state.handId).catch((e) => { console.error(e); return null; });
    buildPreview(true);
  });

  setChipGroup('modeChips', state.mode, async (v) => {
    state.mode = v;
    await analyzeNow();
    buildPreview(true);
  });
  setChipGroup('orderChips', state.order, (v) => {
    state.order = v;
    resortStrokes();
    buildPreview(true);
  });
  setChipGroup('qualityChips', 'hd', (v) => { state.quality = v; });
  setChipGroup('fpsChips', '30', (v) => { state.fps = Number(v); });

  $('detailRange').addEventListener('change', async (e) => {
    state.detail = Number(e.target.value);
    await analyzeNow();
    buildPreview(true);
  });
  $('detailRange').addEventListener('input', (e) => { $('detailOut').textContent = e.target.value; });

  $('sketchRange').addEventListener('input', (e) => {
    state.sketchDur = Number(e.target.value);
    $('sketchOut').textContent = e.target.value + ' ث';
    buildPreview(false);
  });
  $('sketchRange').addEventListener('change', () => buildPreview(true));

  $('colorRange').addEventListener('input', (e) => {
    state.colorDur = Number(e.target.value);
    $('colorOut').textContent = e.target.value + ' ث';
    buildPreview(false);
  });
  $('colorRange').addEventListener('change', () => buildPreview(true));

  $('bgColor').addEventListener('input', (e) => {
    state.bg = e.target.value;
    buildPreview(false);
  });
  $('fadeToggle').addEventListener('change', (e) => {
    state.fadeOut = e.target.checked;
    buildPreview(false);
  });

  $('playBtn').addEventListener('click', () => {
    if (state.playing) stopPreview();
    else playPreview();
  });
  $('previewBtn').addEventListener('click', playPreview);
  $('downloadBtn').addEventListener('click', download);
  $('cancelBtn').addEventListener('click', () => { state.abort = true; });
  $('changeBtn').addEventListener('click', () => {
    stopPreview();
    $('studioView').hidden = true;
    $('uploadView').hidden = false;
    $('fileInput').value = '';
  });

  $('supportNote').textContent = hasWebCodecs()
    ? 'الفيديو بيتعمل MP4 جوه المتصفح مباشرة، من غير سيرفر.'
    : 'المتصفح ده مش بيدعم WebCodecs — هيتم تسجيل WebM بدل MP4.';

  // test hooks
  window.__rasma = {
    state,
    async loadUrl(url) {
      const res = await fetch(url);
      const blob = await res.blob();
      await handleFile(new File([blob], 'test.png', { type: blob.type }));
      return true;
    },
    setOptions(o) {
      Object.assign(state, o);
      if (o.handId) $('handSelect').value = o.handId;
      if (o.sketchDur != null) { $('sketchRange').value = o.sketchDur; $('sketchOut').textContent = o.sketchDur + ' ث'; }
      if (o.colorDur != null) { $('colorRange').value = o.colorDur; $('colorOut').textContent = o.colorDur + ' ث'; }
      buildPreview(false);
    },
    async runExport() {
      stopPreview();
      await download();
      return true;
    },
    stopPreview,
    playPreview,
  };
}

init();
