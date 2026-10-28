import { api } from './api';

let cachedSettings: any = null;

export async function getAppSettings(forceRefresh = false) {
  if (!cachedSettings || forceRefresh) {
    try {
      cachedSettings = await api.getSettings();
    } catch {
      cachedSettings = {};
    }
  }
  return cachedSettings;
}

export function generatePastedImageName(ext = 'png', offsetSeconds = 0): string {
  const d = new Date(Date.now() + offsetSeconds * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const ts = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const cleanExt = ext.replace(/^\./, '') || 'png';
  return `Pasted image ${ts}.${cleanExt}`;
}

export function resolveAttachmentDir(attachmentFolderPath: string | undefined, activePath: string | null): string {
  const folder = attachmentFolderPath || './_attachments';
  if (folder.startsWith('./')) {
    const noteDir = activePath && activePath.includes('/') ? activePath.slice(0, activePath.lastIndexOf('/')) : '';
    const sub = folder.slice(2);
    return noteDir ? `${noteDir}/${sub}` : sub;
  }
  if (folder === '/' || folder === '') {
    return '';
  }
  return folder.replace(/^\/+|\/+$/g, '');
}

export function formatEmbedLink(
  filename: string,
  fullRelPath: string,
  attachmentFolderPath: string | undefined,
  useMarkdownLinks: boolean,
): string {
  if (!useMarkdownLinks) {
    return `![[${filename}]]`;
  }
  const folder = attachmentFolderPath || './_attachments';
  if (folder.startsWith('./')) {
    const sub = folder.slice(2);
    return `![](${sub}/${encodeURI(filename)})`;
  }
  return `![](${encodeURI(fullRelPath)})`;
}
