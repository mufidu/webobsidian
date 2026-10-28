import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import { asyncHandler } from '../middleware/error.js';
import { requireAuth } from '../middleware/auth.js';
import * as vault from '../services/vault.js';
import { getSettings } from '../services/settings.js';
import { qmd } from '../services/search.js';
import { updateLinkGraphForFile } from '../services/links.js';
import { scheduleAutoCommitOnSave } from '../services/git.js';
import { promises as fs } from 'node:fs';
import { resolveFile, indexFile } from '../services/fileindex.js';
import { compressImage } from '../services/compress.js';
import { onFileRenamed } from '../services/shares.js';
import { mimeFor } from '../services/mime.js';
import { sendFileWithRange } from '../services/httpfile.js';

export const filesRouter = Router();
filesRouter.use(requireAuth);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 512 * 1024 * 1024 } });

const isMd = (p: string) => /\.(md|markdown)$/i.test(p);

// Refresh derived indexes after a mutation (best-effort, non-blocking).
// Incremental: only the touched file(s) are reparsed, not the whole vault.
function reindex(opts: { upsert?: string; added?: string; removed?: string } = {}) {
  if (opts.upsert) void qmd.upsert(opts.upsert).catch(() => {});
  if (opts.added && isMd(opts.added)) void updateLinkGraphForFile(opts.added).catch(() => {});
  if (opts.removed && isMd(opts.removed)) void updateLinkGraphForFile(opts.removed, true).catch(() => {});
  scheduleAutoCommitOnSave();
}

filesRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json(await vault.listTree());
  }),
);

filesRouter.get(
  '/content',
  asyncHandler(async (req, res) => {
    let rel = String(req.query.path ?? '');
    try { rel = decodeURIComponent(rel); } catch {}
    if (!rel) {
      res.status(400).json({ error: 'path required' });
      return;
    }
    // Obsidian-style resolution: if the exact path doesn't exist (e.g. an embed
    // `![[image.jpg]]` that lives in Attachments/), resolve it by basename.
    if (!(await vault.exists(rel))) {
      const resolved = resolveFile(rel);
      if (resolved) rel = resolved;
    }
    if (vault.isTextFile(rel)) {
      res.json({ path: rel, content: await vault.readFileText(rel), encoding: 'utf8' });
    } else {
      // Stream with Range support so embedded <video>/<audio> can seek.
      const abs = await vault.resolveInVault(rel);
      await sendFileWithRange(req, res, abs, mimeFor(rel));
    }
  }),
);

filesRouter.put(
  '/content',
  asyncHandler(async (req, res) => {
    const { path: rel, content } = req.body ?? {};
    if (typeof rel !== 'string' || typeof content !== 'string') {
      res.status(400).json({ error: 'path and content required' });
      return;
    }
    await vault.writeFileText(rel, content);
    reindex({ upsert: rel, added: rel });
    res.json({ ok: true, path: rel });
  }),
);

filesRouter.post(
  '/folder',
  asyncHandler(async (req, res) => {
    const { path: rel } = req.body ?? {};
    if (typeof rel !== 'string') {
      res.status(400).json({ error: 'path required' });
      return;
    }
    await vault.createFolder(rel);
    res.json({ ok: true, path: rel });
  }),
);

async function resolveTargetDir(explicitDir: string | undefined, activeNote: string | undefined): Promise<string> {
  if (explicitDir && explicitDir !== 'attachments') {
    return explicitDir;
  }
  try {
    const s = await getSettings();
    const root = path.resolve(s.vault.path);
    const appRaw = await fs.readFile(path.join(root, '.obsidian', 'app.json'), 'utf8');
    const app = JSON.parse(appRaw);
    const folderSetting = app.attachmentFolderPath;
    if (typeof folderSetting === 'string') {
      if (folderSetting.startsWith('./')) {
        const sub = folderSetting.slice(2);
        if (activeNote && activeNote.includes('/')) {
          const noteDir = path.posix.dirname(activeNote);
          return path.posix.join(noteDir, sub);
        }
        return sub;
      }
      if (folderSetting === '/' || folderSetting === '') {
        return '';
      }
      return folderSetting.replace(/^\/+|\/+$/g, '');
    }
  } catch {}
  return explicitDir || '_attachments';
}

function formatPastedImageName(ext = '.png'): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const ts = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const cleanExt = ext.startsWith('.') ? ext : `.${ext}`;
  return `Pasted image ${ts}${cleanExt}`;
}

filesRouter.post(
  '/upload',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'file required' });
      return;
    }
    const reqDir = typeof req.body?.dir === 'string' ? req.body.dir : '';
    const activeNote = typeof req.body?.activeNote === 'string' ? req.body.activeNote : '';
    const targetDir = await resolveTargetDir(reqDir, activeNote);
    const resolvedDir = targetDir ? await vault.resolveDirCaseInsensitive(targetDir) : '';

    let filename = file.originalname || 'image.png';
    let ext = path.extname(filename);
    if (!ext) {
      if (file.mimetype === 'image/jpeg') ext = '.jpg';
      else if (file.mimetype === 'image/webp') ext = '.webp';
      else if (file.mimetype === 'image/gif') ext = '.gif';
      else ext = '.png';
    }
    const isGeneric = /^(image|blob|clipboard|upload|pasted)(\.[a-z0-9]+)?$/i.test(filename);
    if (isGeneric) {
      filename = formatPastedImageName(ext);
    }

    let rel = path.posix.join(resolvedDir, filename);
    let counter = 1;
    const baseExt = path.posix.extname(filename);
    const baseName = filename.slice(0, -baseExt.length || undefined);
    while (await vault.exists(rel)) {
      rel = path.posix.join(resolvedDir, `${baseName} ${counter}${baseExt}`);
      counter++;
    }

    await vault.writeFileBuffer(rel, file.buffer);

    let compressResult = null;
    if (/\.(png|jpe?g|webp)$/i.test(rel)) {
      const abs = await vault.resolveInVault(rel);
      compressResult = await compressImage(abs);
    }

    indexFile(rel);
    reindex({ added: rel });

    const finalSize = compressResult?.after ?? file.size;
    res.json({
      ok: true,
      path: rel,
      filename: path.posix.basename(rel),
      size: finalSize,
      compressed: compressResult,
    });
  }),
);

filesRouter.patch(
  '/rename',
  asyncHandler(async (req, res) => {
    const { from, to } = req.body ?? {};
    if (typeof from !== 'string' || typeof to !== 'string') {
      res.status(400).json({ error: 'from and to required' });
      return;
    }
    await vault.rename(from, to);
    await qmd.rename(from, to);
    await onFileRenamed(from, to).catch(() => {}); // keep public share links pointing at the note
    reindex({ added: to, removed: from });
    res.json({ ok: true, from, to });
  }),
);

filesRouter.post(
  '/copy',
  asyncHandler(async (req, res) => {
    const { from, to } = req.body ?? {};
    if (typeof from !== 'string' || typeof to !== 'string') {
      res.status(400).json({ error: 'from and to required' });
      return;
    }
    const copied = await vault.copy(from, to);
    for (const f of copied) {
      if (isMd(f)) {
        void qmd.upsert(f).catch(() => {});
        void updateLinkGraphForFile(f).catch(() => {});
      }
    }
    scheduleAutoCommitOnSave();
    res.json({ ok: true, from, to });
  }),
);

// --- Trash (FR-1) -----------------------------------------------------------
// Listed/mutated via dedicated /trash* routes; the plain DELETE / below either
// trashes or permanently removes depending on settings.vault.deleteMode.

filesRouter.get(
  '/trash',
  asyncHandler(async (_req, res) => {
    res.json({ items: await vault.listTrash() });
  }),
);

filesRouter.post(
  '/trash/restore',
  asyncHandler(async (req, res) => {
    const rel = String(req.body?.path ?? '');
    if (!rel) {
      res.status(400).json({ error: 'path required' });
      return;
    }
    const restored = await vault.restoreFromTrash(rel);
    reindex({ upsert: restored, added: restored });
    res.json({ ok: true, restored });
  }),
);

// Permanently delete one trashed item.
filesRouter.delete(
  '/trash/item',
  asyncHandler(async (req, res) => {
    const rel = String(req.query.path ?? '');
    if (!rel) {
      res.status(400).json({ error: 'path required' });
      return;
    }
    await vault.deleteFromTrash(rel);
    res.json({ ok: true });
  }),
);

// Empty the whole trash.
filesRouter.delete(
  '/trash',
  asyncHandler(async (_req, res) => {
    await vault.emptyTrash();
    res.json({ ok: true });
  }),
);

filesRouter.delete(
  '/',
  asyncHandler(async (req, res) => {
    const rel = String(req.query.path ?? '');
    if (!rel) {
      res.status(400).json({ error: 'path required' });
      return;
    }
    const s = await getSettings();
    qmd.remove(rel);
    if (s.vault.deleteMode === 'permanent') {
      await vault.remove(rel);
      reindex({ removed: rel });
      res.json({ ok: true, deleted: rel });
      return;
    }
    const dest = await vault.trash(rel);
    reindex({ removed: rel });
    res.json({ ok: true, trashed: dest });
  }),
);
