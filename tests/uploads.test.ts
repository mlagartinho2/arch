import { describe, expect, it } from 'vitest';
import { createFakeGitLab, seedDb } from '../src/lib/demo';
import { GitLab } from '../src/lib/gitlab';
import { isDrawio, setUploadHost, uploadRef } from '../src/editor/uploads';
import { filesToUpload, isImageFile, uploadMarkdown, uploadName } from '../src/editor/paste';
import { dataUriToBlob, drawioEmbedUrl, drawioFileName } from '../src/editor/drawio';
import { mdRender } from '../src/editor/markdown';

describe('project uploads', () => {
  it('uploads a file and downloads it again (fake GitLab)', async () => {
    const fake = createFakeGitLab(seedDb('2026-12-10'));
    const gl = new GitLab('https://gitlab.demo.local', 't', fake.fetch);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" content="&lt;mxfile/&gt;"><rect/></svg>';
    const up = await gl.uploadFile('architecture/follow-ups', new Blob([svg], { type: 'image/svg+xml' }), 'diagram-1.drawio.svg');
    expect(up.url).toMatch(/^\/uploads\/[0-9a-f]+\/diagram-1\.drawio\.svg$/);
    expect(up.markdown).toBe(`![diagram-1.drawio.svg](${up.url})`);
    const [, , secret, name] = up.url.split('/');
    const blob = await gl.uploadedFile('architecture/follow-ups', secret, name);
    expect(blob.type).toBe('image/svg+xml');
    expect(await blob.text()).toBe(svg);
    await expect(gl.uploadedFile('architecture/follow-ups', 'ffff', name)).rejects.toThrow(/404/);
  });
});

describe('upload links', () => {
  const base = 'https://gitlab.example.com';
  it('reads the forms GitLab writes', () => {
    expect(uploadRef('/uploads/0123456789abcdef/a%20b.png')).toEqual({ secret: '0123456789abcdef', name: 'a b.png' });
    expect(uploadRef(`${base}/-/project/42/uploads/0123456789abcdef/d.drawio.svg`, base)).toEqual({ project: '42', secret: '0123456789abcdef', name: 'd.drawio.svg' });
    expect(uploadRef(`${base}/arch/follow-ups/uploads/0123456789abcdef/x.png`, base)).toEqual({ project: 'arch/follow-ups', secret: '0123456789abcdef', name: 'x.png' });
    // Another site, or not an upload: shown as a plain image.
    expect(uploadRef('https://elsewhere.example/arch/x/uploads/0123456789abcdef/x.png', base)).toBeNull();
    expect(uploadRef('/uploads/x.png')).toBeNull();
    expect(uploadRef('https://img.example/a.png', base)).toBeNull();
  });
  it('knows draw.io drawings by name', () => {
    expect(isDrawio('diagram.drawio.svg')).toBe(true);
    expect(isDrawio('flow.drawio.png')).toBe(true);
    expect(isDrawio('flow.svg')).toBe(false);
  });
  it('renders uploads as images Arch fills in with the token', () => {
    const html = mdRender('![diagram](/uploads/0123456789abcdef/diagram.drawio.svg) ![s](https://gitlab.example.com/g/p/uploads/0123456789abcdef/s.png) ![w](https://img.example/a.png)').html;
    expect(html).toContain('<img data-upload="/uploads/0123456789abcdef/diagram.drawio.svg" class="upload drawio" alt="diagram">');
    expect(html).toContain('data-upload="https://gitlab.example.com/g/p/uploads/0123456789abcdef/s.png" class="upload"');
    expect(html).toContain('<img src="https://img.example/a.png"');
    expect(html).not.toMatch(/<img[^>]*data-upload[^>]* src=/);
  });
});

describe('draw.io', () => {
  it('opens the editor in embed mode with the JSON protocol', () => {
    const u = new URL(drawioEmbedUrl('https://embed.diagrams.net', true));
    expect(u.origin).toBe('https://embed.diagrams.net');
    for (const k of ['embed', 'spin', 'configure', 'saveAndExit', 'noSaveBtn', 'dark']) expect(u.searchParams.get(k)).toBe('1');
    expect(u.searchParams.get('proto')).toBe('json');
    expect(new URL(drawioEmbedUrl('https://draw.example/?lang=en')).searchParams.get('lang')).toBe('en');
  });
  it('turns the exported drawing into a file', async () => {
    const svg = '<svg content="&lt;mxfile&gt;"/>';
    const b64 = dataUriToBlob(`data:image/svg+xml;base64,${btoa(svg)}`);
    expect(b64.type).toBe('image/svg+xml');
    expect(await b64.text()).toBe(svg);
    expect(await dataUriToBlob(`data:image/svg+xml,${encodeURIComponent(svg)}`).text()).toBe(svg);
    expect(() => dataUriToBlob('nope')).toThrow();
    expect(drawioFileName(new Date(2026, 11, 10, 9, 5, 7))).toBe('diagram-20261210-090507.drawio.svg');
  });
});

describe('paste or drop files', () => {
  const file = (name: string, type: string) => new File(['x'], name, { type });
  const dt = (files: File[], types: string[] = ['Files']) => ({ files, types }) as unknown as DataTransfer;
  it('uploads files, but keeps text when a paste holds both', () => {
    setUploadHost({ baseUrl: 'https://g', drawioUrl: '', download: async () => new Blob(), upload: async () => '/uploads/abcdef0123456789/x' });
    const png = file('image.png', 'image/png');
    expect(filesToUpload(dt([png]), true)).toEqual([png]);
    expect(filesToUpload(dt([png], ['Files', 'text/html', 'text/plain']), true)).toEqual([]);
    expect(filesToUpload(dt([png], ['Files', 'text/plain']), false)).toEqual([png]); // a drop
    expect(filesToUpload(dt([]), true)).toEqual([]);
    setUploadHost(null);
    expect(filesToUpload(dt([png]), true)).toEqual([]); // not connected: the browser does what it does
  });
  it('names and links files like GitLab', () => {
    const at = new Date(2026, 11, 10, 9, 5, 7);
    expect(uploadName(file('image.png', 'image/png'), at)).toBe('screenshot-20261210-090507.png');
    expect(uploadName(file('', 'image/jpeg'), at)).toBe('screenshot-20261210-090507.jpg');
    expect(uploadName(file('Sizing [v2].xlsx', ''), at)).toBe('Sizing [v2].xlsx');
    expect(isImageFile(file('a.SVG', ''))).toBe(true);
    expect(isImageFile(file('a.pdf', 'application/pdf'))).toBe(false);
    expect(uploadMarkdown('arch.png', '/uploads/1/arch.png', true)).toBe('![arch](/uploads/1/arch.png)');
    expect(uploadMarkdown('Sizing [v2].xlsx', '/uploads/1/s.xlsx', false)).toBe('[Sizing v2.xlsx](/uploads/1/s.xlsx)');
  });
});
