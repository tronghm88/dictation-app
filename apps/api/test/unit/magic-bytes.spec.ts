import { detectAudioFormat } from '../../src/videos/magic-bytes';

/** First bytes padded to 16 bytes, as the upload receives them. */
function bytes(...head: Array<number | string>): Buffer {
  const parts = head.map((h) => (typeof h === 'string' ? Buffer.from(h, 'latin1') : Buffer.from([h])));
  const buf = Buffer.concat(parts);
  return Buffer.concat([buf, Buffer.alloc(Math.max(0, 16 - buf.length))]);
}

/** Spec 002 T061: the format of a learner upload from its first bytes (spec 004 research R9). */
describe('detectAudioFormat', () => {
  it.each([
    ['MP3 with an ID3 tag', bytes('ID3', 0x04, 0x00, 0x00), 'mp3'],
    ['MP3 frame sync (MPEG-1 layer III, 128 kbit/s, 44.1 kHz)', bytes(0xff, 0xfb, 0x90, 0x64), 'mp3'],
    ['MP3 frame sync (MPEG-2 layer III)', bytes(0xff, 0xf3, 0x84, 0x64), 'mp3'],
    ['M4A (ftyp M4A )', bytes(0x00, 0x00, 0x00, 0x20, 'ftypM4A ', 0x00), 'm4a'],
    ['MP4 (ftyp isom)', bytes(0x00, 0x00, 0x00, 0x18, 'ftypisom'), 'm4a'],
    ['WAV (RIFF…WAVE)', bytes('RIFF', 0x24, 0x08, 0x00, 0x00, 'WAVEfmt '), 'wav'],
    ['AAC ADTS (MPEG-4)', bytes(0xff, 0xf1, 0x50, 0x80, 0x02, 0x1f, 0xfc), 'aac'],
    ['AAC ADTS (MPEG-2)', bytes(0xff, 0xf9, 0x50, 0x80), 'aac'],
    ['OGG', bytes('OggS', 0x00, 0x02), 'ogg'],
    ['FLAC', bytes('fLaC', 0x00, 0x00, 0x00, 0x22), 'flac'],
  ])('%s → %s', (_name, input, format) => {
    expect(detectAudioFormat(input)).toBe(format);
  });

  it.each([
    ['PDF', bytes('%PDF-1.7\n')],
    ['Windows EXE', bytes('MZ', 0x90, 0x00, 0x03)],
    ['ZIP', bytes('PK', 0x03, 0x04)],
    ['PNG', bytes(0x89, 'PNG\r\n', 0x1a, '\n')],
    ['HEIC image (ftyp heic)', bytes(0x00, 0x00, 0x00, 0x18, 'ftypheic')],
    ['RIFF that is not WAVE (AVI)', bytes('RIFF', 0x00, 0x00, 0x00, 0x00, 'AVI ')],
    ['bad MPEG frame (bitrate index 15)', bytes(0xff, 0xfb, 0xf0, 0x64)],
    ['bad MPEG frame (reserved version)', bytes(0xff, 0xea, 0x90)],
    ['plain text', bytes('hello world, this is text')],
  ])('%s → null', (_name, input) => {
    expect(detectAudioFormat(input)).toBeNull();
  });

  it('empty or too short input → null', () => {
    expect(detectAudioFormat(Buffer.alloc(0))).toBeNull();
    expect(detectAudioFormat(Buffer.from('ID3'))).toBeNull();
    expect(detectAudioFormat(Buffer.from('fLaC'))).toBeNull();
  });
});
