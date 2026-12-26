import { beforeEach, expect, it, vi } from 'vitest';

let a: typeof import('../../src/lib/activity');
beforeEach(async () => {
  localStorage.clear();
  vi.resetModules();
  a = await import('../../src/lib/activity');
});

it('cancelling stops the work at its next step and records it', async () => {
  let steps = 0;
  const work = a.runTask({ title: 'Long job', module: 'pdf' }, async ({ tick }) => {
    for (; steps < 1000; steps++) {
      tick(steps / 1000);
      await new Promise((r) => setTimeout(r, 1));
    }
  });
  const failed = expect(work).rejects.toSatisfy(a.isCancelled);
  await new Promise((r) => setTimeout(r, 20));
  a.cancelTask(a.getActivity().running[0].id);
  await failed;
  expect(steps).toBeLessThan(1000);
  expect(a.getActivity().running).toEqual([]);
  expect(a.getActivity().history[0]).toMatchObject({ title: 'Long job', status: 'cancelled' });
});

it('work that ignores the signal still ends as cancelled', async () => {
  const work = a.runTask({ title: 'Deaf', module: 'pdf' }, () => new Promise<number>((r) => setTimeout(() => r(1), 20)));
  a.cancelTask(a.getActivity().running[0].id);
  await expect(work).rejects.toSatisfy(a.isCancelled);
  expect(a.getActivity().history[0].status).toBe('cancelled');
});

it('failures keep their message, and the history survives a restart', async () => {
  await expect(a.runTask({ title: 'Bad', module: 'pdf' }, () => Promise.reject(new Error('The disk is full')))).rejects.toThrow('The disk is full');
  await a.runTask({ title: 'Good', module: 'pdf' }, async () => 1, () => ({ path: '/x.pdf', size: 5 }));
  vi.resetModules();
  const again = await import('../../src/lib/activity');
  expect(again.getActivity().history.map((h) => [h.title, h.status, h.message ?? h.path])).toEqual([
    ['Good', 'done', '/x.pdf'],
    ['Bad', 'error', 'The disk is full'],
  ]);
});

it('closing the save dialog counts as cancelling', () => {
  expect(() => a.saved(null)).toThrow('Cancelled');
  expect(a.saved('/a.pdf', 3)).toEqual({ path: '/a.pdf', size: 3 });
});
