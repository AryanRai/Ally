// Shrink images the agents return (screenshots, image reads) before they reach
// the renderer, so chats stay small enough to persist.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { nativeImage } from 'electron';
import { localImageDataUrl } from './imageFile.js';

const MAX_WIDTH = 640;
const MAX_IMAGES = 6;
// Unread, device and history polling rebuild the same transcripts repeatedly,
// and decoding is synchronous on the main process. Key results by a digest of
// the source (not the source itself) so the cache holds only small JPEGs and
// can cover every image of the chats being polled. Bounded by retained size;
// the same strings are also held by the cached history snapshots, so a cache
// smaller than the polled chats' images only thrashes (measured: ~200 entries
// averaging 80K units filled 16M units and every rebuild decoded again).
const CACHE_UNITS = 64 * 1024 * 1024; // UTF-16 code units of results, at most 128 MiB.
const CACHE_ENTRIES = 1024;
const cache = new Map<string, string>();
let cacheUnits = 0;
// Digests of our own output, so a thumbnail passed through again (live event,
// then history) is returned as is rather than decoded again.
const produced = new Set<string>();

function sourceKey(dataUrl: string): string {
  return `${dataUrl.length}:${createHash('sha1').update(dataUrl).digest('base64')}`;
}

function remember(key: string, result: string) {
  if (cache.has(key) || result.length > CACHE_UNITS) return;
  while (cache.size && (cache.size >= CACHE_ENTRIES || cacheUnits + result.length > CACHE_UNITS)) {
    const oldest = cache.keys().next().value!;
    cacheUnits -= cache.get(oldest)!.length;
    cache.delete(oldest);
  }
  cache.set(key, result);
  cacheUnits += result.length;
}

function recall(key: string): string | undefined {
  const cached = cache.get(key);
  if (cached !== undefined) { cache.delete(key); cache.set(key, cached); }
  return cached;
}

export function thumbnail(dataUrl: string): string {
  const key = sourceKey(dataUrl);
  const cached = recall(key);
  if (cached !== undefined) return cached;
  if (produced.has(key)) return dataUrl;
  try {
    let img = nativeImage.createFromDataURL(dataUrl);
    if (img.isEmpty()) return dataUrl;
    if (img.getSize().width > MAX_WIDTH) img = img.resize({ width: MAX_WIDTH, quality: 'good' });
    const result = `data:image/jpeg;base64,${img.toJPEG(72).toString('base64')}`;
    remember(key, result);
    produced.add(sourceKey(result));
    if (produced.size > CACHE_ENTRIES) produced.delete(produced.values().next().value!);
    return result;
  } catch {
    return dataUrl;
  }
}

export function thumbnails(images: string[] | undefined): string[] | undefined {
  return images?.length ? images.slice(0, MAX_IMAGES).map(thumbnail) : undefined;
}

/** Thumbnail of a local image file, without rereading an unchanged file. */
export function localImageThumbnail(file: string): string | undefined {
  let key: string;
  try {
    const stat = fs.statSync(file);
    key = `file:${file}|${stat.size}|${stat.mtimeMs}`;
  } catch { return undefined; }
  const cached = recall(key);
  if (cached !== undefined) return cached;
  const image = localImageDataUrl(file);
  if (!image) return undefined;
  const result = thumbnail(image);
  if (result !== image) remember(key, result);
  return result;
}
