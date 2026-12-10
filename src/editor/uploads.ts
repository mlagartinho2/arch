/**
 * Files uploaded to a GitLab project (pasted images, draw.io diagrams). Private projects don't serve them
 * to an <img> on another site, so Arch downloads them with the token (GET /projects/:id/uploads/:secret/:name)
 * and shows them through blob URLs. The app registers how to reach GitLab with `setUploadHost`.
 */

export interface UploadRef {
  secret: string;
  name: string;
  /** Project id or full path; undefined = the follow-ups project (relative `/uploads/…` links in issues). */
  project?: string;
}

export interface UploadHost {
  /** GitLab's base URL, e.g. https://gitlab.example.com (absolute upload links on it are fetched with the token) */
  baseUrl: string;
  download(ref: UploadRef): Promise<Blob>;
  /**
   * Uploads to the follow-ups project and returns the link to put in Markdown: `/uploads/…` as GitLab writes it
   * in issues, or the full web address (`absolute`) for text that lives elsewhere, such as a standard's file.
   */
  upload(file: Blob, filename: string, absolute?: boolean): Promise<string>;
  /** diagrams.net editor URL */
  drawioUrl: string;
}

let host: UploadHost | null = null;
const cache = new Map<string, Promise<string>>();

export function setUploadHost(h: UploadHost | null) {
  host = h;
  for (const p of cache.values()) p.then((u) => URL.revokeObjectURL(u), () => undefined);
  cache.clear();
  if (h && typeof document !== 'undefined') renderUploads(document.body);
}
export const uploadHost = () => host;

const SECRET = '[0-9a-zA-Z]{8,64}';
const NAME = '[^/?#\\s]+';

/**
 * Reads an upload link: `/uploads/<secret>/<name>` (relative, GitLab's issue Markdown),
 * `[base]/-/project/<id>/uploads/<secret>/<name>` or `[base]/<group>/<project>/uploads/<secret>/<name>`.
 * Absolute links count only on `baseUrl` (when given). Returns null for anything else.
 */
export function uploadRef(src: string, baseUrl?: string): UploadRef | null {
  let path = src;
  if (/^https?:/i.test(src)) {
    const base = (baseUrl ?? '').replace(/\/+$/, '');
    if (!base || !src.toLowerCase().startsWith(`${base.toLowerCase()}/`)) return null;
    path = src.slice(base.length);
  }
  const dec = (s: string) => {
    try { return decodeURIComponent(s); } catch { return s; }
  };
  let m = path.match(new RegExp(`^/uploads/(${SECRET})/(${NAME})$`));
  if (m) return { secret: m[1], name: dec(m[2]) };
  m = path.match(new RegExp(`^/-/project/(\\d+)/uploads/(${SECRET})/(${NAME})$`));
  if (m) return { project: m[1], secret: m[2], name: dec(m[3]) };
  m = path.match(new RegExp(`^/((?:[^/]+/)+?[^/]+?)(?:/-)?/uploads/(${SECRET})/(${NAME})$`));
  if (m) return { project: dec(m[1]), secret: m[2], name: dec(m[3]) };
  return null;
}

/** A draw.io (diagrams.net) drawing: an SVG or PNG with the diagram inside, named like GitLab names them. */
export const isDrawio = (name: string) => /\.drawio(\.svg|\.png)?$/i.test(name);

/** Downloads an upload (no cache). */
export function uploadBlob(ref: UploadRef): Promise<Blob> {
  if (!host) return Promise.reject(new Error('Not connected to GitLab'));
  return host.download(ref);
}

/** A blob URL for an upload, downloaded once per page. */
export function uploadUrl(ref: UploadRef): Promise<string> {
  const key = `${ref.project ?? ''}|${ref.secret}|${ref.name}`;
  let p = cache.get(key);
  if (!p) {
    p = uploadBlob(ref).then((b) => URL.createObjectURL(b));
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

/** Forgets one cached upload (after it was replaced, for instance). */
export function forgetUpload(src: string) {
  const ref = uploadRef(src, host?.baseUrl);
  if (ref) cache.delete(`${ref.project ?? ''}|${ref.secret}|${ref.name}`);
}

/** Fills in `<img data-upload>` from `mdRender` with the downloaded file; a failure shows the alt text. */
export function renderUploads(root: HTMLElement | null) {
  if (!root) return;
  for (const img of root.querySelectorAll<HTMLImageElement>('img[data-upload]')) {
    if (img.dataset.state || !host) continue;
    const src = img.dataset.upload || '';
    const ref = uploadRef(src, host?.baseUrl);
    img.dataset.state = 'loading';
    if (!ref) {
      if (/^https:/i.test(src)) img.src = src;
      continue;
    }
    uploadUrl(ref).then(
      (u) => { img.src = u; img.dataset.state = 'ok'; },
      (e: Error) => {
        img.dataset.state = 'error';
        img.title = `Can't show ${ref.name}: ${e.message}`;
      },
    );
  }
}
