/**
 * draw.io (diagrams.net) drawings, like GitLab's diagrams.net integration: the editor runs in a frame from
 * the URL in Settings (default https://embed.diagrams.net) and talks to Arch through postMessage
 * (https://www.drawio.com/doc/faq/embed-mode). Arch saves the drawing as an SVG with the diagram inside,
 * uploads it to the follow-ups project and links it as an image, so GitLab shows it and can edit it too.
 */
import { isDark } from '../lib/theme';
import { isDrawio, uploadBlob, uploadHost, uploadRef } from './uploads';

/** The editor's address: embed mode, JSON protocol, Save & Exit / Exit buttons only. */
export function drawioEmbedUrl(base: string, dark = false): string {
  const u = new URL(base);
  for (const [k, v] of Object.entries({ embed: '1', proto: 'json', spin: '1', configure: '1', libraries: '1', saveAndExit: '1', noSaveBtn: '1', ...(dark ? { dark: '1' } : {}) })) {
    u.searchParams.set(k, v);
  }
  return u.toString();
}

const toBase64 = (bytes: Uint8Array) => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

/** "data:image/svg+xml;base64,…" (or URL-encoded) → Blob */
export function dataUriToBlob(uri: string): Blob {
  const m = uri.match(/^data:([^;,]+)((?:;[^;,]*)*?)(;base64)?,(.*)$/s);
  if (!m) throw new Error('draw.io sent no drawing');
  if (!m[3]) return new Blob([decodeURIComponent(m[4])], { type: m[1] });
  const bin = atob(m[4]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: m[1] });
}

/** File name for a new drawing, like GitLab's (`diagram.drawio.svg`), made unique by time. */
export function drawioFileName(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `diagram-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.drawio.svg`;
}

/** Whether an image link is a draw.io drawing that Arch can open (an upload named *.drawio.svg/png). */
export function isDrawioLink(src: string): boolean {
  const ref = uploadRef(src, uploadHost()?.baseUrl);
  return Boolean(ref && isDrawio(ref.name));
}

let open = false;

/**
 * Opens the draw.io editor over the page, empty or with the drawing at `src` (an upload link). Resolves
 * with the new image link once the drawing is saved and uploaded, or null when the person leaves without saving.
 */
export async function editDrawio(opts: { src?: string; absolute?: boolean } = {}): Promise<string | null> {
  const host = uploadHost();
  if (!host) throw new Error('Connect to GitLab first');
  if (open) return null;
  let base: URL;
  try {
    base = new URL(host.drawioUrl);
  } catch {
    throw new Error(`The draw.io address in Settings isn't a web address: ${host.drawioUrl}`);
  }
  let xml = '';
  let name = drawioFileName();
  if (opts.src) {
    const ref = uploadRef(opts.src, host.baseUrl);
    if (!ref) throw new Error('This image is not a drawing uploaded to GitLab');
    const blob = await uploadBlob(ref);
    const type = /\.png$/i.test(ref.name) ? 'image/png' : 'image/svg+xml';
    xml = `data:${type};base64,${toBase64(new Uint8Array(await blob.arrayBuffer()))}`;
    name = ref.name;
  }
  open = true;
  const restoreFocus = document.activeElement as HTMLElement | null;

  return new Promise<string | null>((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'drawio-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'draw.io diagram');
    const bar = document.createElement('div');
    bar.className = 'drawio-bar';
    const title = document.createElement('b');
    title.textContent = opts.src ? `Edit ${name}` : 'New draw.io diagram';
    const status = document.createElement('span');
    status.className = 'muted drawio-status';
    status.textContent = `Opening ${base.host}…`;
    const cancel = document.createElement('button');
    cancel.className = 'ghost sm';
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    bar.append(title, status, cancel);
    const frame = document.createElement('iframe');
    frame.className = 'drawio-frame';
    frame.title = 'draw.io editor';
    frame.src = drawioEmbedUrl(base.toString(), isDark());
    overlay.append(bar, frame);

    let saving = false;
    const post = (msg: object) => frame.contentWindow?.postMessage(JSON.stringify(msg), base.origin);
    const close = (result: string | null) => {
      window.removeEventListener('message', onMessage);
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      open = false;
      restoreFocus?.focus?.();
      resolve(result);
    };
    const fail = (e: unknown) => {
      saving = false;
      status.textContent = `Couldn't save the drawing: ${(e as Error).message}`;
      status.className = 'drawio-status err';
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        e.preventDefault();
        e.stopPropagation();
        close(null);
      }
    };
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow || e.origin !== base.origin || typeof e.data !== 'string') return;
      let msg: { event?: string; data?: string; exit?: boolean; modified?: boolean };
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      if (msg.event === 'configure') post({ action: 'configure', config: {} });
      else if (msg.event === 'init') {
        status.textContent = 'Save & Exit puts the drawing in the text; Exit leaves without saving.';
        post({ action: 'load', xml, autosave: 0, saveAndExit: 1, noSaveBtn: 1, title: name });
      } else if (msg.event === 'save') {
        saving = true;
        status.textContent = 'Saving…';
        post({ action: 'export', format: 'xmlsvg', spinKey: 'saving' });
      } else if (msg.event === 'export') {
        if (!saving) return;
        Promise.resolve()
          .then(() => dataUriToBlob(String(msg.data ?? '')))
          .then((blob) => host.upload(new Blob([blob], { type: 'image/svg+xml' }), name.replace(/\.png$/i, '.svg'), opts.absolute))
          .then(close, (err) => {
            fail(err);
            post({ action: 'spinner', show: false });
          });
      } else if (msg.event === 'exit' && !saving) close(null);
    };
    cancel.onclick = () => close(null);
    window.addEventListener('message', onMessage);
    document.addEventListener('keydown', onKey, true);
    document.body.append(overlay);
    cancel.focus();
  });
}
