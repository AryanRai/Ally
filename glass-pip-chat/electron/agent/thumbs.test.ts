import { beforeEach, describe, expect, it, vi } from 'vitest';
const { decode, encode, resize, image } = vi.hoisted(() => {
  const encode = vi.fn(() => Buffer.from('jpeg'));
  const resize = vi.fn();
  const image = { isEmpty: () => false, getSize: () => ({ width: 1280 }), resize, toJPEG: encode };
  resize.mockReturnValue(image);
  return { decode: vi.fn(() => image), encode, resize, image };
});
vi.mock('electron', () => ({ nativeImage: { createFromDataURL: decode } }));

describe('history thumbnails', () => {
  beforeEach(() => { vi.resetModules(); decode.mockReset().mockReturnValue(image); encode.mockReset().mockImplementation(() => Buffer.from('jpeg')); resize.mockClear(); });
  it('encodes repeated screenshots once while preserving size, quality and six-image limit', async () => {
    const { thumbnails } = await import('./thumbs');
    const input = Array(8).fill('data:image/png;base64,screenshot');
    const expected = Array(6).fill('data:image/jpeg;base64,anBlZw==');
    expect(thumbnails(input)).toEqual(expected);
    expect(thumbnails(input)).toEqual(expected);
    expect(decode).toHaveBeenCalledTimes(1);
    expect(resize).toHaveBeenCalledWith({ width: 640, quality: 'good' });
    expect(encode).toHaveBeenCalledWith(72);
    expect(thumbnails([])).toBeUndefined();
  });
  it('retries failed decoding and keeps distinct source images distinct', async () => {
    const { thumbnail } = await import('./thumbs');
    decode.mockImplementationOnce(() => { throw Error('not ready'); });
    expect(thumbnail('first')).toBe('first');
    expect(thumbnail('first')).toBe('data:image/jpeg;base64,anBlZw==');
    thumbnail('second');
    expect(decode).toHaveBeenCalledTimes(3);
  });
  it('evicts by recency and retained result size, never holding source images', async () => {
    const { thumbnail } = await import('./thumbs');
    let n = 0;
    encode.mockImplementation(() => Buffer.from('jpeg-' + n++));
    thumbnail('old');
    for (let i = 0; i < 1023; i++) thumbnail('image-' + i);
    thumbnail('old'); // Keep this recently used result.
    thumbnail('next');
    expect(decode).toHaveBeenCalledTimes(1025);
    thumbnail('old');
    expect(decode).toHaveBeenCalledTimes(1025);
    thumbnail('image-0');
    expect(decode).toHaveBeenCalledTimes(1026);
    // Large sources are keyed by digest, so they stay cached once encoded.
    const huge = 'z'.repeat(8 * 1024 * 1024);
    thumbnail(huge); thumbnail(huge);
    expect(decode).toHaveBeenCalledTimes(1027);
    // A result too large to retain is recomputed rather than evicting everything.
    encode.mockImplementation(() => Buffer.alloc(49 * 1024 * 1024));
    thumbnail('big-result'); thumbnail('big-result');
    expect(decode).toHaveBeenCalledTimes(1029);
  });
  it('treats its own output as final', async () => {
    const { thumbnail } = await import('./thumbs');
    const result = thumbnail('data:image/png;base64,screenshot');
    expect(thumbnail(result)).toBe(result);
    expect(decode).toHaveBeenCalledTimes(1);
  });
  it('rereads a local image only when the file changes', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { localImageThumbnail } = await import('./thumbs');
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'thumbs-')), 'a.png');
    fs.writeFileSync(file, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]));
    expect(localImageThumbnail(file)).toBe('data:image/jpeg;base64,anBlZw==');
    expect(localImageThumbnail(file)).toBe('data:image/jpeg;base64,anBlZw==');
    expect(decode).toHaveBeenCalledTimes(1);
    fs.writeFileSync(file, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 2, 3]));
    localImageThumbnail(file);
    expect(decode).toHaveBeenCalledTimes(2);
    expect(localImageThumbnail(path.join(path.dirname(file), 'missing.png'))).toBeUndefined();
  });
});
