// Everything read back from disk or localStorage is checked here first. A
// damaged or outdated value never crashes a tool: bad entries are dropped and
// the rest is kept.
import * as z from 'zod/mini';

// The page's CSP forbids eval, which zod would otherwise probe for.
z.config({ jitless: true });

export { z };

/** An array that keeps its valid entries and drops the rest. */
export function listOf<T extends z.ZodMiniType>(item: T, max: number) {
  return z.pipe(
    z.array(z.unknown()),
    z.transform((xs) => xs.slice(0, max * 2).flatMap((x) => {
      const r = z.safeParse(item, x);
      return r.success ? [r.data as z.output<T>] : [];
    }).slice(0, max)),
  );
}

/** Parse a localStorage value; the fallback is used when missing or invalid. */
export function readLocal<T extends z.ZodMiniType>(key: string, schema: T, fallback: z.output<T>): z.output<T> {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const r = z.safeParse(schema, JSON.parse(raw));
    return r.success ? r.data : fallback;
  } catch {
    return fallback;
  }
}

const str = (max: number) => z.string().check(z.maxLength(max));
const time = z.number().check(z.gte(0));
/** Module ids are checked against the live list where they are used. */
const moduleId = str(32) as unknown as z.ZodMiniType<import('./nav').ModuleId>;
const intent = z.optional(z.record(z.string(), z.string()));

export const recentList = listOf(
  z.object({
    id: str(64),
    kind: z.enum(['pdf', 'video', 'audio', 'image', 'text', 'file']),
    title: str(500),
    path: z.optional(str(4096)),
    module: moduleId,
    tool: z.optional(str(32)),
    intent,
    detail: z.optional(str(500)),
    at: time,
  }),
  24,
);

const activityItem = z.object({
  id: str(80),
  title: str(500),
  module: moduleId,
  tool: z.optional(str(32)),
  status: z.enum(['running', 'done', 'error', 'cancelled']),
  message: z.optional(str(2000)),
  path: z.optional(str(4096)),
  size: z.optional(z.number()),
  startedAt: time,
  endedAt: z.optional(time),
});
export type ActivityItem = z.output<typeof activityItem>;
export const activityList = listOf(activityItem, 100);

export const clipList = listOf(
  z.object({
    id: str(64),
    kind: z.enum(['url', 'json', 'jwt', 'base64', 'color', 'text', 'image']),
    text: z.optional(str(200_000)),
    // Only pictures made by this app; never a remote address.
    preview: z.optional(z.string().check(z.regex(/^data:image\/(webp|png|jpeg);base64,/))),
    width: z.optional(z.number()),
    height: z.optional(z.number()),
    pinned: z.optional(z.boolean()),
    at: time,
  }),
  150,
);

const section = z.optional(z.tuple([str(20), str(20)]));
export const downloadQueue = listOf(
  z.object({
    id: str(80),
    url: str(4096),
    label: str(1000),
    title: z.optional(z.nullable(str(1000))),
    thumbnail: z.nullable(str(4096)),
    preset: z.enum(['best', '4k', '1080', 'datasaver', 'mp3', 'm4a', 'wav', 'opus', 'gif', 'subs', 'format']),
    formatId: z.optional(str(64)),
    section,
    playlist: z.boolean(),
    outputDir: str(4096),
    status: z.enum(['starting', 'downloading', 'processing', 'done', 'error', 'cancelled']),
    filepath: z.optional(z.nullable(str(4096))),
    files: z.optional(z.array(str(4096))),
    message: z.optional(z.nullable(str(4000))),
  }),
  50,
);

const row = z.object({ id: str(64), on: z.boolean(), key: str(2000), value: str(50_000) });
export const apiHistory = listOf(
  z.object({
    id: str(64),
    at: time,
    status: z.nullable(z.number()),
    timeMs: z.nullable(z.number()),
    req: z.object({
      method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']),
      url: str(50_000),
      params: z.array(row),
      headers: z.array(row),
      auth: z.enum(['none', 'bearer', 'basic']),
      token: str(50_000),
      user: str(2000),
      pass: str(2000),
      bodyKind: z.enum(['none', 'json', 'text', 'form']),
      body: str(5_000_000),
    }),
  }),
  60,
);

export const pinList = z.pipe(z.array(z.string()), z.transform((xs) => [...new Set(xs)].slice(0, 12)));
export const toolMap = z.record(z.string(), z.string());
