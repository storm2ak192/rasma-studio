// encode.js — real MP4 in the browser via WebCodecs + mp4-muxer
import { Muxer, ArrayBufferTarget } from './vendor/mp4-muxer.js';

const CODECS = [
  { codec: 'avc1.640028', muxer: 'avc' },
  { codec: 'avc1.4d0028', muxer: 'avc' },
  { codec: 'avc1.42E028', muxer: 'avc' },
  { codec: 'vp09.00.10.08', muxer: 'vp9' },
  { codec: 'av01.0.08M.08', muxer: 'av1' },
];

export function hasWebCodecs() {
  return typeof window !== 'undefined' && typeof window.VideoEncoder === 'function' && typeof window.VideoFrame === 'function';
}

export async function pickCodec(width, height, fps, bitrate) {
  if (!hasWebCodecs()) return null;
  for (const c of CODECS) {
    try {
      const res = await VideoEncoder.isConfigSupported({
        codec: c.codec, width, height, bitrate, framerate: fps,
      });
      if (res && res.supported) return c;
    } catch (e) { /* try next */ }
  }
  return null;
}

const nextTick = () => new Promise((r) => setTimeout(r, 0));

/**
 * Render every frame of the renderer and encode to an MP4 blob.
 * @returns {Promise<{blob: Blob, mime: string, codec: string, frames: number}>}
 */
export async function exportMp4(renderer, { fps = 30, bitrate, onProgress } = {}) {
  const W = renderer.W, H = renderer.H;
  const duration = renderer.duration;
  const frames = Math.max(1, Math.ceil(duration * fps));
  const rate = bitrate || Math.round(W * H * fps * 0.14);
  const picked = await pickCodec(W, H, fps, rate);
  if (!picked) {
    throw new Error('المتصفح ده مش بيدعم ترميز الفيديو (WebCodecs). جرّب Chrome أو Edge حديث.');
  }
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: picked.muxer, width: W, height: H, frameRate: fps },
    fastStart: 'in-memory',
  });
  let encErr = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => { encErr = e; },
  });
  encoder.configure({ codec: picked.codec, width: W, height: H, bitrate: rate, framerate: fps, latencyMode: 'quality' });

  renderer.reset();
  const frameDur = 1e6 / fps;
  for (let i = 0; i < frames; i++) {
    if (encErr) throw encErr;
    const t = i / fps;
    renderer.drawFrame(t);
    const frame = new VideoFrame(renderer.out, {
      timestamp: Math.round(i * frameDur),
      duration: Math.round(frameDur),
    });
    encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
    frame.close();
    if (encoder.encodeQueueSize > 6) {
      while (encoder.encodeQueueSize > 3) await nextTick();
    }
    if (i % 3 === 0) {
      if (onProgress) onProgress((i + 1) / frames);
      await nextTick();
    }
  }
  await encoder.flush();
  encoder.close();
  if (encErr) throw encErr;
  muxer.finalize();
  const buf = muxer.target.buffer;
  const blob = new Blob([buf], { type: 'video/mp4' });
  if (onProgress) onProgress(1);
  return { blob, mime: 'video/mp4', codec: picked.codec, frames };
}

/** Fallback for browsers without WebCodecs: realtime WebM recording. */
export async function exportWebm(renderer, { fps = 30, onProgress, mime = 'video/webm' } = {}) {
  const stream = renderer.out.captureStream(fps);
  const types = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  const type = types.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
  const rec = new MediaRecorder(stream, type ? { mimeType: type, videoBitsPerSecond: 6000000 } : undefined);
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise((res) => { rec.onstop = res; });
  renderer.reset();
  rec.start(200);
  const total = renderer.duration;
  const start = performance.now();
  await new Promise((resolve) => {
    const step = () => {
      const t = (performance.now() - start) / 1000;
      renderer.drawFrame(Math.min(t, total));
      if (onProgress) onProgress(Math.min(1, t / total));
      if (t >= total) return resolve();
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  await new Promise((r) => setTimeout(r, 250));
  rec.stop();
  await done;
  return { blob: new Blob(chunks, { type: type || 'video/webm' }), mime: type || 'video/webm', codec: 'webm', frames: 0 };
}
