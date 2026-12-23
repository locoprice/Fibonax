/**
 * Counting a use on the dashboard: the Copy of a prompt in its Use window, and
 * the Brain it carries. Writing, editing and previewing are never a use.
 *
 * The rules, the queue for uses made offline and the words live once, in
 * extension/shared/token-use.js, which the extension and the phone read too.
 * The dashboard loads that same file at runtime, as promptBrain.ts loads the
 * memory pack. The phone page shares this browser's storage, so the two share
 * one count.
 */
import { supabase } from '@/lib/supabase';
import { loadScript } from '@/lib/loadScript';
import { useAuthStore } from '@/stores/authStore';

export type UseKind = 'snippet' | 'prompt' | 'brain';

/** What to say when the free uses are used up and no FiboTokens are left. */
export interface UsesNotice {
  title: string;
  text: string;
  buy: string;
  pro: string;
}

/** The device's count. Only the module looks inside. */
type TokenState = Record<string, unknown>;

interface TokenDevice {
  refresh(): Promise<TokenState | null>;
  record(kinds: UseKind[]): Promise<unknown>;
  sync(): Promise<unknown>;
}

export interface SbTokenUseApi {
  STORAGE_KEY: string;
  read(raw: unknown, uid?: string | null): TokenState;
  guard(options: {
    kinds: UseKind[];
    state: () => TokenState;
    refresh: () => Promise<TokenState | null>;
    online: () => boolean;
    go: () => void;
    stop: (notice: UsesNotice) => void;
  }): void;
  createDevice(io: {
    load: () => Promise<unknown>;
    save: (state: TokenState) => Promise<void>;
    user: () => Promise<string | null>;
    rpc: (fn: string, params: Record<string, unknown>) => Promise<unknown>;
    online: () => boolean;
  }): TokenDevice;
}

declare global {
  interface Window {
    SBTokenUse?: SbTokenUseApi;
  }
}

export const TOKEN_USE_SRC = '/extension/shared/token-use.js';

let ready: { api: SbTokenUseApi; device: TokenDevice } | null = null;

const online = (): boolean => navigator.onLine !== false;
const userId = (): string | null => useAuthStore.getState().user?.id ?? null;

function stored(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as unknown;
  } catch (error) {
    console.error('[Fibonax] Could not read the count of uses:', error);
    return null;
  }
}

/** A request the server refuses as malformed is let go; anything else is sent again later. */
async function rpc(fn: string, params: Record<string, unknown>): Promise<unknown> {
  const { data, error, status } = await supabase.rpc(fn, params);
  if (error) throw Object.assign(new Error(error.message), { permanent: status === 400 || status === 422 });
  return data as unknown;
}

/**
 * Loads the module, sends the uses made offline and reads today's count. Called
 * when the Prompts page opens. A failure is logged and never stops a copy.
 */
export async function startTokenUse(): Promise<void> {
  try {
    if (!ready) {
      await loadScript(TOKEN_USE_SRC);
      const api = window.SBTokenUse;
      if (!api) throw new Error('The count of uses did not load');
      ready = {
        api,
        device: api.createDevice({
          load: () => Promise.resolve(stored(api.STORAGE_KEY)),
          save: async (state) => localStorage.setItem(api.STORAGE_KEY, JSON.stringify(state)),
          user: () => Promise.resolve(userId()),
          rpc,
          online,
        }),
      };
    }
    await ready.device.sync();
  } catch (error) {
    console.error('[Fibonax] Could not read the count of uses:', error);
  }
}

/**
 * Runs `go` when these uses may go ahead, one entry in `kinds` per use, or
 * `stop` with the words to show. Until the count is known, nothing is blocked.
 */
export function ifUsesAllowed(kinds: UseKind[], go: () => void, stop: (notice: UsesNotice) => void): void {
  if (!ready) {
    go();
    return;
  }
  const { api, device } = ready;
  api.guard({
    kinds,
    state: () => api.read(stored(api.STORAGE_KEY), userId()),
    refresh: () => device.refresh(),
    online,
    go,
    stop,
  });
}

/** Counts uses that happened. */
export async function recordUses(kinds: UseKind[]): Promise<void> {
  if (!ready) await startTokenUse();
  try {
    await ready?.device.record(kinds);
  } catch (error) {
    console.error('[Fibonax] A use could not be counted yet:', error);
  }
}
