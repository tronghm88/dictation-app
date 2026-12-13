/**
 * Audio format from the first bytes of a learner upload (spec 004 research R9, spec 002 FR-015).
 * The browser's file name and type are untrusted; this check runs before anything is stored.
 * It only says "this looks like a supported audio container"; the worker's `ffprobe` decides
 * whether the file really plays (`not_audio`).
 */
export type AudioFormat = 'mp3' | 'm4a' | 'wav' | 'aac' | 'ogg' | 'flac';

/** Bytes needed for every check below. Shorter input → null. */
export const MAGIC_BYTES_LENGTH = 12;

/** ISO base media brands of still images (HEIF/AVIF): they also start with `ftyp`. */
const IMAGE_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'avif', 'avis']);

function ascii(buf: Uint8Array, from: number, to: number): string {
  return String.fromCharCode(...buf.subarray(from, to));
}

/**
 * MPEG audio frame header (MP3 and other layers): 11 sync bits, a valid version, a layer that is
 * not "reserved", a bitrate index that is not "bad" (15) and a valid sample rate.
 */
function isMpegFrame(b: Uint8Array): boolean {
  if (b[0] !== 0xff || (b[1]! & 0xe0) !== 0xe0) return false;
  const version = (b[1]! >> 3) & 0x03;
  const layer = (b[1]! >> 1) & 0x03;
  const bitrate = b[2]! >> 4;
  const sampleRate = (b[2]! >> 2) & 0x03;
  return version !== 1 && layer !== 0 && bitrate !== 0x0f && sampleRate !== 0x03;
}

/** AAC ADTS header: 12 sync bits, layer 00, a valid sampling frequency index (0–12). */
function isAdts(b: Uint8Array): boolean {
  if (b[0] !== 0xff || (b[1]! & 0xf6) !== 0xf0) return false;
  const frequencyIndex = (b[2]! >> 2) & 0x0f;
  return frequencyIndex <= 12;
}

/** The audio format of `buf` (the first bytes of the file), or null when it is not supported. */
export function detectAudioFormat(buf: Uint8Array): AudioFormat | null {
  if (buf.length < MAGIC_BYTES_LENGTH) return null;
  if (ascii(buf, 0, 3) === 'ID3') return 'mp3';
  if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WAVE') return 'wav';
  if (ascii(buf, 0, 4) === 'OggS') return 'ogg';
  if (ascii(buf, 0, 4) === 'fLaC') return 'flac';
  if (ascii(buf, 4, 8) === 'ftyp') return IMAGE_BRANDS.has(ascii(buf, 8, 12)) ? null : 'm4a';
  if (isAdts(buf)) return 'aac';
  if (isMpegFrame(buf)) return 'mp3';
  return null;
}
