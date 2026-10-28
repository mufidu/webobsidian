import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';

const execFileAsync = promisify(execFile);

export interface CompressResult {
  before: number;
  after: number;
  savingsPercent: number;
}

/**
 * Runs alias `i` image compression pipeline:
 * - PNG: pngquant (quality 80-95) + oxipng (-o 2 --strip all)
 * - JPG/JPEG: jpegoptim (-m85 --strip-all)
 * - WEBP: cwebp (-q 85)
 */
export async function compressImage(absPath: string): Promise<CompressResult | null> {
  const ext = path.extname(absPath).toLowerCase();
  let stat;
  try {
    stat = await fs.stat(absPath);
  } catch {
    return null;
  }
  const before = stat.size;

  if (ext === '.png') {
    try {
      await execFileAsync('pngquant', ['--quality=80-95', '--skip-if-larger', '--force', '--ext', '.png', absPath]);
    } catch {
      // pngquant exit code 98/99 is normal when output would be larger or cannot meet quality
    }
    try {
      await execFileAsync('oxipng', ['-o', '2', '--strip', 'all', absPath]);
    } catch (err: any) {
      console.warn('[compress] oxipng warning:', err?.message || err);
    }
  } else if (ext === '.jpg' || ext === '.jpeg') {
    try {
      await execFileAsync('jpegoptim', ['-m85', '--strip-all', absPath]);
    } catch (err: any) {
      console.warn('[compress] jpegoptim warning:', err?.message || err);
    }
  } else if (ext === '.webp') {
    const tmp = `${absPath}.tmp.webp`;
    try {
      await execFileAsync('cwebp', ['-q', '85', absPath, '-o', tmp]);
      const tmpStat = await fs.stat(tmp).catch(() => null);
      if (tmpStat && tmpStat.size < before) {
        await fs.rename(tmp, absPath);
      } else if (tmpStat) {
        await fs.unlink(tmp).catch(() => {});
      }
    } catch (err: any) {
      console.warn('[compress] cwebp warning:', err?.message || err);
      await fs.unlink(tmp).catch(() => {});
    }
  } else {
    return null;
  }

  const afterStat = await fs.stat(absPath).catch(() => null);
  const after = afterStat ? afterStat.size : before;
  const savingsPercent = before > 0 ? Math.round(((before - after) / before) * 100) : 0;

  return { before, after, savingsPercent };
}
