import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { freeUsesLeftLine } from '@/lib/fiboTokenPacks';

/**
 * Counting uses (extension/shared/token-use.js), run against a small copy of
 * what fibotoken_spend and fibotoken_status do on the server
 * (services/supabase/migrations/20261118120000_fibotokens.sql).
 */

type Kind = 'snippet' | 'prompt' | 'brain';
type State = { uid: string | null; status: Record<string, unknown> | null; queue: Array<{ id: string; kind: Kind; late: boolean; uid: string }> };
type Check = { ok: boolean; kind?: Kind; free?: number; balance?: number; needed?: number };
interface Device {
  refresh(): Promise<State | null>;
  record(kinds: Kind[]): Promise<unknown>;
  sync(): Promise<unknown>;
}
interface TokenUse {
  read(raw: unknown, uid?: string | null): State;
  check(state: State, kinds: Kind[], now: number, online: boolean): Check;
  notice(blocked: Check, phone?: boolean): { title: string; text: string; buy: string; pro: string };
  leftLine(raw: unknown): string;
  guard(o: Record<string, unknown>): void;
  createDevice(io: Record<string, unknown>): Device;
}

const mod = { exports: {} as TokenUse };
new Function('module', 'exports', readFileSync(resolve(__dirname, '../../../extension/shared/token-use.js'), 'utf8'))(mod, mod.exports);
const uses = mod.exports;

const FREE: Record<Kind, number> = { snippet: 20, prompt: 15, brain: 10 };
const JAN_2 = new Date(2027, 0, 2, 12).getTime();
const DEC_30 = new Date(2026, 11, 30, 12).getTime();
const STARTS = '2026-12-31T23:00:00+00:00';

function world(balance = 0) {
  const server = { balance, pro: false, down: false, refuse: false, spent: new Map<string, string>(), days: new Map<string, number>(), calls: [] as Array<Record<string, unknown>> };
  const device = { stored: null as unknown, user: 'u1' as string | null, online: true };
  const day = (t: number) => new Date(t).toDateString();
  const count = (kind: Kind, t: number) => server.days.get(`${kind} ${day(t)}`) ?? 0;
  const rpc = async (fn: string, p: Record<string, unknown>) => {
    if (server.down || !device.online) throw new Error('no connection');
    if (server.refuse) throw Object.assign(new Error('HTTP 400'), { permanent: true });
    const started = Date.now() >= Date.parse(STARTS);
    if (fn === 'fibotoken_status') {
      const row = (kind: Kind) => ({ free: FREE[kind], left: Math.max(0, FREE[kind] - count(kind, Date.now())) });
      return { counting: started, counting_from: STARTS, pro: server.pro, balance: server.balance, day: '', snippets: row('snippet'), prompts: row('prompt'), brains: row('brain') };
    }
    server.calls.push(p);
    if (server.pro) return { allowed: true, paid_by: 'pro', free_left: null, balance: null };
    const kind = p.p_kind as Kind;
    const at = p.p_used_at ? Date.parse(p.p_used_at as string) : Date.now();
    if (at < Date.parse(STARTS)) return { allowed: true, paid_by: 'not_started', free_left: null, balance: null };
    const left = () => Math.max(0, FREE[kind] - count(kind, at));
    let paid = server.spent.get(p.p_use_id as string);
    if (!paid) {
      if (left() > 0) {
        paid = 'free';
        server.days.set(`${kind} ${day(at)}`, count(kind, at) + 1);
      } else if (server.balance > 0) {
        paid = 'token';
        server.balance -= 1;
      } else if (p.p_offline) paid = 'grace';
      else return { allowed: false, paid_by: null, free_left: 0, balance: 0 };
      server.spent.set(p.p_use_id as string, paid);
    }
    return { allowed: true, paid_by: paid, free_left: left(), balance: server.balance };
  };
  const counter = uses.createDevice({
    load: async () => JSON.parse(JSON.stringify(device.stored)) as unknown,
    save: async (s: State) => { device.stored = JSON.parse(JSON.stringify(s)) as unknown; },
    user: async () => device.user,
    rpc,
    online: () => device.online,
  });
  const state = () => uses.read(device.stored, device.user);
  const may = (...kinds: Kind[]) => uses.check(state(), kinds, Date.now(), device.online);
  const paid = (how: string) => [...server.spent.values()].filter((v) => v === how).length;
  return { server, device, counter, state, may, paid };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(JAN_2);
});
afterEach(() => vi.useRealTimers());

describe('counting uses', () => {
  it('spends the free uses first, then one FiboToken per use, then stops', async () => {
    const w = world(2);
    await w.counter.sync();
    for (let i = 0; i < FREE.snippet + 2; i += 1) {
      expect(w.may('snippet').ok).toBe(true);
      await w.counter.record(['snippet']);
    }
    expect([w.paid('free'), w.paid('token'), w.server.balance]).toEqual([FREE.snippet, 2, 0]);
    expect(w.may('snippet')).toEqual({ ok: false, kind: 'snippet', free: FREE.snippet, balance: 0, needed: 1 });
    // The other two have free uses of their own.
    expect(w.may('prompt').ok).toBe(true);
    expect(w.may('brain').ok).toBe(true);
  });

  it('counts a prompt that carries a Brain as one of each', async () => {
    const w = world();
    await w.counter.sync();
    for (let i = 0; i < FREE.brain; i += 1) await w.counter.record(['prompt', 'brain']);
    expect(w.may('prompt', 'brain')).toMatchObject({ ok: false, kind: 'brain' });
    expect(w.may('prompt').ok).toBe(true);
  });

  it('gives the free uses back on the next day without asking the server', async () => {
    const w = world();
    await w.counter.sync();
    for (let i = 0; i < FREE.snippet; i += 1) await w.counter.record(['snippet']);
    expect(w.may('snippet').ok).toBe(false);
    vi.setSystemTime(JAN_2 + 24 * 60 * 60 * 1000);
    expect(w.may('snippet').ok).toBe(true);
    await w.counter.record(['snippet']);
    expect(w.paid('free')).toBe(FREE.snippet + 1);
  });

  it('counts nothing before January 1 and starts by itself', async () => {
    vi.setSystemTime(DEC_30);
    const w = world();
    await w.counter.sync();
    for (let i = 0; i < 40; i += 1) await w.counter.record(['snippet']);
    expect([w.may('snippet').ok, w.server.calls.length, w.state().queue.length]).toEqual([true, 0, 0]);
    vi.setSystemTime(JAN_2);
    for (let i = 0; i < FREE.snippet; i += 1) await w.counter.record(['snippet']);
    expect(w.may('snippet').ok).toBe(false);
  });

  it('never blocks Pro, and notices when Pro has ended', async () => {
    const w = world();
    w.server.pro = true;
    await w.counter.sync();
    for (let i = 0; i < 30; i += 1) await w.counter.record(['snippet']);
    expect([w.may('snippet').ok, w.server.spent.size]).toEqual([true, 0]);
    w.server.pro = false;
    for (let i = 0; i < FREE.snippet; i += 1) await w.counter.record(['snippet']);
    expect(w.may('snippet').ok).toBe(false);
  });

  it('never blocks a use without a connection, and counts it later on its own day', async () => {
    const w = world(1);
    await w.counter.sync();
    for (let i = 0; i < FREE.snippet; i += 1) await w.counter.record(['snippet']);
    w.device.online = false;
    for (let i = 0; i < 3; i += 1) {
      expect(w.may('snippet').ok).toBe(true);
      await w.counter.record(['snippet']);
    }
    expect(w.state().queue).toHaveLength(3);
    vi.setSystemTime(JAN_2 + 24 * 60 * 60 * 1000);
    w.device.online = true;
    await w.counter.sync();
    // One FiboToken paid the first; the balance never goes below zero.
    expect([w.paid('token'), w.paid('grace'), w.server.balance, w.state().queue.length]).toEqual([1, 2, 0, 0]);
    expect(w.may('snippet').ok).toBe(true);
  });

  it('sends a use again under the same id, so it is paid once', async () => {
    const w = world(5);
    await w.counter.sync();
    w.server.down = true;
    await w.counter.record(['snippet']);
    const id = w.state().queue[0]?.id ?? '';
    w.server.down = false;
    await Promise.all([w.counter.sync(), w.counter.sync()]);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect([...w.server.spent.keys()]).toEqual([id]);
  });

  it('counts uses made in the same moment, each once', async () => {
    const w = world();
    await w.counter.sync();
    await Promise.all(Array.from({ length: 8 }, () => w.counter.record(['snippet'])));
    expect([w.paid('free'), w.state().queue.length]).toEqual([8, 0]);
  });

  it('takes uses still on their way as spent', async () => {
    const w = world();
    await w.counter.sync();
    w.server.down = true;
    for (let i = 0; i < FREE.brain; i += 1) await w.counter.record(['brain']);
    expect(w.may('brain').ok).toBe(false);
  });

  it('keeps each account to its own count and its own uses', async () => {
    const w = world();
    await w.counter.sync();
    w.server.down = true;
    for (let i = 0; i < FREE.snippet; i += 1) await w.counter.record(['snippet']);
    w.server.down = false;
    w.device.user = 'u2';
    expect(w.may('snippet').ok).toBe(true);
    await w.counter.sync();
    expect([w.server.spent.size, w.state().queue.length]).toEqual([0, FREE.snippet]);
    w.device.user = 'u1';
    await w.counter.sync();
    expect(w.paid('free')).toBe(FREE.snippet);
  });

  it('lets go of a use the server will never take, and of one older than a week', async () => {
    const w = world();
    await w.counter.sync();
    w.server.refuse = true;
    await w.counter.record(['snippet']).catch(() => undefined);
    expect(w.state().queue).toHaveLength(0);
    w.server.refuse = false;
    w.server.down = true;
    await w.counter.record(['snippet']);
    vi.setSystemTime(JAN_2 + 8 * 24 * 60 * 60 * 1000);
    w.server.down = false;
    await w.counter.sync();
    expect([w.state().queue.length, w.server.spent.size]).toEqual([0, 0]);
  });
});

describe('asking before a use', () => {
  async function usedUp() {
    const w = world();
    await w.counter.sync();
    for (let i = 0; i < FREE.snippet; i += 1) await w.counter.record(['snippet']);
    return w;
  }
  const ask = (w: ReturnType<typeof world>) =>
    new Promise<string>((done) => {
      uses.guard({
        kinds: ['snippet'], state: w.state, refresh: () => w.counter.refresh(), online: () => w.device.online,
        go: () => done('go'), late: () => done('late'), stop: (n: { title: string }) => done(n.title),
      });
    });

  it('stops with the words to show', async () => {
    expect(await ask(await usedUp())).toBe('Today’s free snippets are used up');
  });

  it('asks the server first, so a pack or Pro bought a moment ago counts', async () => {
    const w = await usedUp();
    w.server.balance = 2500;
    expect(await ask(w)).toBe('late');
    expect(await ask(w)).toBe('go');
  });

  it('does not block when the server cannot answer', async () => {
    const w = await usedUp();
    w.server.down = true;
    expect(await ask(w)).toBe('late');
  });

  it('uses the same plain words everywhere, including on the phone where My Account offers Get Pro', () => {
    const blocked = { ok: false, kind: 'brain' as const, free: FREE.brain, balance: 0, needed: 1 };
    expect(uses.notice(blocked)).toEqual({
      title: 'Today’s free Brains are used up',
      text: 'You have used your 10 free Brains for today, and you have no FiboTokens left. Your free uses come back tomorrow. To keep going now, buy FiboTokens or get Pro, which has no limit.',
      buy: 'Buy FiboTokens',
      pro: 'Get Pro',
    });
    expect(uses.notice(blocked, true).pro).toBe('Get Pro');
    expect(uses.notice({ ...blocked, balance: 1, needed: 3 }).title).toBe('Not enough FiboTokens');
  });
});

describe('the free uses left', () => {
  it('reads the same on the phone and the dashboard', () => {
    const row = (left: number) => ({ free: FREE.snippet, left });
    const raw = { counting: true, pro: false, balance: 0, snippets: row(12), prompts: row(1), brains: row(0) };
    expect(uses.leftLine(raw)).toBe('Free uses left today: 12 snippets, 1 prompt, 0 Brains.');
    for (const data of [raw, { ...raw, pro: true }, { ...raw, counting: false }]) {
      expect(freeUsesLeftLine(data)).toBe(uses.leftLine(data));
    }
  });
});
