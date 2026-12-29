/**
 * Client-side audio chunker:
 * - Files <= 12 MB are sent directly (fastest, zero re-encoding).
 * - Larger/longer recordings (up to 100 MB+) are decoded safely into 16 kHz
 *   mono PCM WAV chunks (~4.5 MB each, ~2.5 min per chunk) so every request
 *   stays fast, reliable, and free of payload-limit or gateway-timeout errors.
 */

export const DIRECT_UPLOAD_LIMIT_BYTES = 18 * 1024 * 1024;
const DIRECT_UPLOAD_MAX_SECONDS = 1200; // Send calls up to 20 min directly without browser WAV inflation
const TARGET_SAMPLE_RATE = 16000;
const CHUNK_SECONDS = 300; // 5 minutes per chunk only for very long/large files

function encodeWavFromFloat32(samples: Float32Array, sampleRate: number): Blob {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function downsampleToMono(audioBuffer: AudioBuffer, targetRate: number): Float32Array {
  const length = audioBuffer.length;
  const channels = audioBuffer.numberOfChannels;
  const mono = new Float32Array(length);

  for (let ch = 0; ch < channels; ch++) {
    const data = audioBuffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      mono[i] += data[i] / channels;
    }
  }

  if (audioBuffer.sampleRate <= targetRate) {
    return mono;
  }

  const ratio = audioBuffer.sampleRate / targetRate;
  const outLength = Math.floor(length / ratio);
  const out = new Float32Array(outLength);

  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += mono[j];
      count++;
    }
    out[i] = count > 0 ? sum / count : 0;
  }
  return out;
}

export async function splitAudioForUpload(
  file: Blob,
  fileName: string,
  knownDurationSec?: number
): Promise<Array<{ blob: Blob; fileName: string }>> {
  const isShortEnough =
    knownDurationSec !== undefined && knownDurationSec > 0
      ? knownDurationSec <= DIRECT_UPLOAD_MAX_SECONDS
      : false;

  if (file.size <= DIRECT_UPLOAD_LIMIT_BYTES && isShortEnough) {
    return [{ blob: file, fileName }];
  }

  // Avoid decoding huge files that are clearly tiny short clips with unknown duration
  if (file.size <= 1.2 * 1024 * 1024 && knownDurationSec === undefined) {
    return [{ blob: file, fileName }];
  }

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      return [{ blob: file, fileName }];
    }

    const ctx = new AudioCtx();
    try {
      const arrBuf = await file.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arrBuf);

      if (
        file.size <= DIRECT_UPLOAD_LIMIT_BYTES &&
        decoded.duration <= DIRECT_UPLOAD_MAX_SECONDS
      ) {
        return [{ blob: file, fileName }];
      }

      const effectiveRate = Math.min(decoded.sampleRate, TARGET_SAMPLE_RATE);
      const mono = downsampleToMono(decoded, effectiveRate);
      const samplesPerChunk = CHUNK_SECONDS * effectiveRate;

      const chunks: Array<{ blob: Blob; fileName: string }> = [];
      let index = 1;
      for (let start = 0; start < mono.length; start += samplesPerChunk) {
        const end = Math.min(mono.length, start + samplesPerChunk);
        const slice = mono.subarray(start, end);
        const wav = encodeWavFromFloat32(slice, effectiveRate);
        chunks.push({ blob: wav, fileName: `part_${index}.wav` });
        index++;
      }
      return chunks.length > 0 ? chunks : [{ blob: file, fileName }];
    } finally {
      await ctx.close().catch(() => undefined);
    }
  } catch {
    // If browser cannot decode (e.g. AMR), upload original directly up to 100 MB server limit
    return [{ blob: file, fileName }];
  }
}
