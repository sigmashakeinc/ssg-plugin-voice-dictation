// Microphone capture + resampling for the Voice Dictation plugin.
//
// Whisper expects 16 kHz mono float32 PCM in [-1, 1]. Browsers capture at the
// AudioContext's native rate (usually 44.1/48 kHz), so we downsample. The
// `downsampleTo16kMono` / `mixToMono` math is pure and unit-tested; the
// `MicRecorder` class wraps the Web Audio plumbing.

export const WHISPER_SAMPLE_RATE = 16_000;

/** Average N channel buffers (equal length) into one mono buffer. */
export function mixToMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  const first = channels[0];
  if (!first) return new Float32Array(0);
  if (channels.length === 1) return first;
  const len = first.length;
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    let sum = 0;
    for (const ch of channels) sum += ch[i] ?? 0;
    out[i] = sum / channels.length;
  }
  return out;
}

/**
 * Linear-interpolation resample of mono float32 PCM to 16 kHz. Returns the
 * input unchanged when it is already 16 kHz. Pure — no Web Audio dependency.
 */
export function downsampleTo16kMono(input: Float32Array, inputRate: number): Float32Array {
  if (inputRate === WHISPER_SAMPLE_RATE) return input;
  if (inputRate <= 0 || input.length === 0) return new Float32Array(0);
  const ratio = inputRate / WHISPER_SAMPLE_RATE;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const srcPos = i * ratio;
    const i0 = Math.floor(srcPos);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const frac = srcPos - i0;
    out[i] = (input[i0] ?? 0) * (1 - frac) + (input[i1] ?? 0) * frac;
  }
  return out;
}

/** Root-mean-square level of a buffer, scaled to 0..1000 for a meter. */
export function rmsLevel(buf: Float32Array): number {
  if (buf.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = buf[i] ?? 0;
    sum += v * v;
  }
  return Math.min(1000, Math.round(Math.sqrt(sum / buf.length) * 1000));
}

/** Concatenate captured chunks into one contiguous buffer. */
export function concatChunks(chunks: Float32Array[]): Float32Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

type LevelListener = (level: number) => void;

/**
 * Captures raw float32 PCM from the default (or chosen) microphone using a
 * ScriptProcessor node — broadly supported and needs no extra worklet file
 * (keeps the plugin bundle a single module). Call `stop()` to receive the
 * recording downsampled to 16 kHz mono.
 */
export class MicRecorder {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private chunks: Float32Array[] = [];
  private sampleRate = WHISPER_SAMPLE_RATE;
  private onLevel: LevelListener | null = null;

  constructor(onLevel?: LevelListener) {
    this.onLevel = onLevel ?? null;
  }

  async start(deviceId?: string): Promise<void> {
    const constraints: MediaStreamConstraints = {
      audio: deviceId
        ? { deviceId: { exact: deviceId }, channelCount: 1 }
        : { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    };
    this.stream = await navigator.mediaDevices.getUserMedia(constraints);
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) throw new Error("Web Audio API unavailable in this browser");
    this.ctx = new Ctor();
    this.sampleRate = this.ctx.sampleRate;
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.processor = this.ctx.createScriptProcessor(4096, 1, 1);
    this.chunks = [];
    this.processor.onaudioprocess = (ev: AudioProcessingEvent) => {
      const input = ev.inputBuffer.getChannelData(0);
      // getChannelData returns a view onto a recycled buffer — copy it.
      this.chunks.push(new Float32Array(input));
      if (this.onLevel) this.onLevel(rmsLevel(input));
    };
    this.source.connect(this.processor);
    this.processor.connect(this.ctx.destination);
  }

  /** Stop capture, tear down the graph, return 16 kHz mono float32 PCM. */
  async stop(): Promise<Float32Array> {
    if (this.processor) {
      this.processor.disconnect();
      this.processor.onaudioprocess = null;
    }
    if (this.source) this.source.disconnect();
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    const captured = concatChunks(this.chunks);
    const rate = this.sampleRate;
    if (this.ctx) await this.ctx.close().catch(() => undefined);
    this.ctx = null;
    this.stream = null;
    this.source = null;
    this.processor = null;
    this.chunks = [];
    return downsampleTo16kMono(captured, rate);
  }
}
