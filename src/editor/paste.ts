/**
 * Pasting or dropping files into an editor (L22), as in GitLab: each file is uploaded to the follow-ups
 * project and linked, images as `![name](/uploads/…)`, other files as `[name](/uploads/…)`. The Markdown
 * editor (setup.ts) and rich text (rich/RichEditor.tsx) both use this.
 */
import { uploadHost } from './uploads';

/** A short error message at the bottom of the page (no alert()). */
export function alertInline(msg: string, ms = 3000) {
  const el = document.createElement('div');
  el.className = 'toast err';
  el.textContent = msg;
  (document.querySelector('.toasts') ?? document.body).appendChild(el);
  setTimeout(() => el.remove(), ms);
}

/**
 * The files to upload from a paste or a drop. A paste that also holds text keeps the text: copying from
 * Word or a spreadsheet puts a picture of the selection on the clipboard as well, and that isn't meant.
 */
export function filesToUpload(dt: DataTransfer | null, paste: boolean): File[] {
  if (!dt || !uploadHost()) return [];
  const files = [...(dt.files ?? [])];
  if (!files.length) return [];
  if (paste && [...dt.types].some((t) => t === 'text/plain' || t === 'text/html')) return [];
  return files;
}

export const isImageFile = (f: { name: string; type: string }) => /^image\/(png|jpe?g|gif|webp|svg\+xml|bmp)$/i.test(f.type) || /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(f.name);

/** The name a file is uploaded under: a pasted screenshot ("image.png") gets a time stamp, like GitLab does. */
export function uploadName(f: { name: string; type: string }, now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  const name = (f.name || '').replace(/[\\/]/g, '_').trim();
  if (!name || /^image\.(png|jpe?g|gif|webp)$/i.test(name)) return `screenshot-${stamp}.${(f.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`;
  return name;
}

/** Text shown while a file uploads; replaced by the link when it's done. */
export const uploadingText = (name: string) => `![Uploading ${name}…]()`;

/** Markdown for an uploaded file. Brackets in the name would end the link text early. */
export function uploadMarkdown(name: string, url: string, image: boolean): string {
  const alt = name.replace(/\.[a-z0-9]+$/i, '').replace(/[[\]\\]/g, '');
  return image ? `![${alt}](${url})` : `[${name.replace(/[[\]\\]/g, '')}](${url})`;
}

/** Uploads one file; resolves with its Markdown. */
export async function uploadFileAsMarkdown(f: File, absolute = false): Promise<{ name: string; url: string; image: boolean; markdown: string }> {
  const host = uploadHost();
  if (!host) throw new Error('Connect to GitLab first');
  const name = uploadName(f);
  const url = await host.upload(f, name, absolute);
  const image = isImageFile(f);
  return { name, url, image, markdown: uploadMarkdown(name, url, image) };
}
