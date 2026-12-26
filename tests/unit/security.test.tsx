import { describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { redactRequest, redactUrl } from '../../src/lib/redact';
import { safeFragment } from '../../src/lib/sanitize';
import { externalUrl, openExternal, safeFileName } from '../../src/lib/tauri';
import { Highlighted } from '../../src/components/Code';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('links', () => {
  it.each(['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'java\nscript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd', 'cmd:/c calc', 'vbscript:x', 'ms-settings:', '\\\\server\\share', 'https://user:pass@bank.test/', '', 'https://'])('refuses %j', async (url) => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    expect(externalUrl(url)).toBeNull();
    await expect(openExternal(url)).rejects.toThrow('Only web links');
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it('opens https without a prompt, and without an opener', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await openExternal('https://example.com/a');
    expect(open).toHaveBeenCalledWith('https://example.com/a', '_blank', 'noopener,noreferrer');
    open.mockRestore();
  });
});

describe('file names', () => {
  it('removes path parts', () => {
    expect(safeFileName('../../etc/passwd')).not.toMatch(/[\\/]/);
    expect(safeFileName('a\u0000b<>:"|?*.pdf')).toBe('a_b_______.pdf');
  });
});

describe('request history', () => {
  const row = (key: string, value: string) => ({ id: key, on: true, key, value });
  const req = {
    method: 'POST' as const,
    url: 'https://me:S3CRET@api.test/v1?page=2&access_token=S3CRET#access_token=S3CRET',
    params: [row('page', '2'), row('access_token', 'S3CRET')],
    headers: [row('Accept', 'text/html'), row('X-Api-Key', 'S3CRET'), row('Cookie', 'sid=S3CRET')],
    auth: 'bearer' as const,
    token: 'S3CRET',
    user: 'me',
    pass: 'S3CRET',
    bodyKind: 'json' as const,
    body: '{"name":"kept","login":{"password":"S3CRET","list":[{"client_secret":"S3CRET"}]}}',
  };
  it.each([
    ['json', req.body],
    ['form', 'name=kept&client_secret=S3CRET'],
    ['text', 'name: kept\npassword: S3CRET\nmy-token=S3CRET'],
  ] as const)('never contains a credential (%s body)', (bodyKind, body) => {
    const out = JSON.stringify(redactRequest({ ...req, bodyKind, body }));
    expect(out).not.toContain('S3CRET');
    expect(out).toContain('kept');
    expect(out).toContain('page=2');
  });
  it('leaves ordinary addresses alone', () => {
    for (const u of ['https://a.test/x?q=1&page=2#top', 'http://localhost:3000', 'not a url', 'https://a.test/?q=user@example.com']) expect(redactUrl(u)).toBe(u);
  });
});

describe('untrusted markup', () => {
  const EVIL = [
    '<img src=x onerror=alert(1)>',
    '<script>alert(1)</script>',
    '<a href="javascript:alert(1)">x</a>',
    '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
    '<svg><script>alert(1)</script></svg>',
    '<math><mtext><style><img src=x onerror=alert(1)></style></mtext></math>',
    '<form action="https://evil.test"><button>go</button></form>',
    '<img src="https://evil.test/pixel.gif">',
    '<img srcset="https://evil.test/pixel.gif 1x">',
    '<p style="background:url(https://evil.test/x)">x</p>',
    '<object data="data:text/html,<script>alert(1)</script>"></object>',
  ];
  it.each(EVIL)('document preview neutralises %s', (html) => {
    const box = document.createElement('div');
    box.append(safeFragment(html));
    expect(box.querySelector('script, iframe, object, form, svg, style')).toBeNull();
    for (const el of box.querySelectorAll('*'))
      for (const a of el.attributes) {
        expect(a.name).not.toMatch(/^on|srcset|style/);
        expect(a.value).not.toMatch(/javascript:|evil\.test/);
      }
  });

  it.each(EVIL)('syntax highlighting shows %s as text', (text) => {
    const box = document.createElement('div');
    const root = createRoot(box);
    act(() =>
      root.render(
        <pre>
          <Highlighted text={text} lang="xml" />
        </pre>,
      ),
    );
    expect(box.textContent).toBe(text);
    expect([...box.querySelectorAll('*')].every((e) => ['PRE', 'SPAN'].includes(e.tagName))).toBe(true);
    act(() => root.unmount());
  });
});
