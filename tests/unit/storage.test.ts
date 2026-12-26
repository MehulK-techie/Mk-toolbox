import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod/mini';
import { activityList, apiHistory, clipList, downloadQueue, listOf, pinList, readLocal, recentList, toolMap } from '../../src/lib/schema';

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});

const recent = { id: 'a', kind: 'pdf', title: 'x.pdf', module: 'pdf', at: 1 };

describe('saved data that is damaged or old', () => {
  it.each(['', '{', 'null', '42', '"text"', '{"a":1}', '[[[', '\u0000'])('falls back for %j', (raw) => {
    localStorage.setItem('k', raw);
    for (const s of [recentList, activityList, clipList, downloadQueue, apiHistory, pinList]) expect(readLocal('k', s, [])).toEqual([]);
    if (raw !== '{"a":1}') expect(readLocal('k', toolMap, {})).toEqual({});
  });

  it('keeps the good entries and drops the bad ones', () => {
    localStorage.setItem('k', JSON.stringify([recent, { ...recent, kind: 'virus' }, null, { ...recent, id: 'b' }]));
    expect(readLocal('k', recentList, []).map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('caps the length and never keeps a remote preview picture', () => {
    expect(z.parse(listOf(z.number(), 3), [1, 2, 3, 4, 5])).toEqual([1, 2, 3]);
    const clip = { id: 'c', kind: 'image', at: 1 };
    expect(z.parse(clipList, [{ ...clip, preview: 'https://evil.test/x.png' }, { ...clip, preview: 'data:image/png;base64,AAAA' }, { ...clip, preview: 'data:text/html;base64,AAAA' }])).toHaveLength(1);
  });

  it('sets a damaged store file aside instead of overwriting it', async () => {
    const { loadJson } = await import('../../src/lib/store');
    localStorage.setItem('mk.store.api-history.json', '[{"half":');
    expect(await loadJson('api-history.json', apiHistory, [])).toEqual({ value: [], damaged: 'mk.store.api-history.json.damaged' });
    expect(localStorage.getItem('mk.store.api-history.json.damaged')).toBe('[{"half":');
  });
});
