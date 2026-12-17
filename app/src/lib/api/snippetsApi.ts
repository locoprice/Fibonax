import { supabase } from '@/lib/supabase';
import { toApiError } from '@/lib/api/apiError';
import { foldersApi } from '@/lib/api/foldersApi';
import { notionPushError } from '@/lib/api/notionPushError';
import { validateTemplate } from '@/lib/statusSignals';
import type { Folder, Snippet, SnippetBodies, SnippetRow } from '@/types/database';
import type { SnippetFormValues, FolderFormValues } from '@/types/schemas';
import { toReviewStatus, type NewItemOptions } from '@/lib/reviewStatus';
import { cleanUsageDescription } from '@/lib/usageDescription';

const EDGE_FN_SHARE = 'notion-snippet-push';

// Live Supabase reads + writes for snippets + folders, scoped to the authed user.
//
// RLS is the security layer: personal rows are gated by `auth.uid() = user_id`,
// and Phase B adds the org-folder branch (`app.can_read_folder` /
// `app.can_write_folder`) for assets in shared folders. The legacy per-snippet
// `is_shared` flag is fully retired (B6 — column dropped); team visibility is
// folder-level only. The explicit `.eq('user_id', …)` filters on the write
// helpers below remain as an owner scope (defense-in-depth).

export interface SnippetsApi {
  listFolders(): Promise<Folder[]>;
  listSnippets(): Promise<SnippetRow[]>;
  /** `options.reviewStatus` starts the snippet waiting for a person (an AI draft). */
  createSnippet(payload: SnippetFormValues, options?: NewItemOptions): Promise<SnippetRow>;
  /** Insert many snippets in a single round-trip (used by import). */
  createSnippetsBatch(items: SnippetFormValues[]): Promise<SnippetRow[]>;
  updateSnippet(id: string, patch: Partial<SnippetFormValues>): Promise<SnippetRow>;
  deleteSnippet(id: string): Promise<void>;
  /**
   * Toggle the pinned flag without touching other fields. Accepts a list so a
   * multilingual snippet pins as a group: every surface (mobile, popup) reads
   * "pinned" as an all-or-nothing group property.
   * Returns only the rows RLS let it write.
   */
  setPinned(ids: string | string[], pinned: boolean): Promise<SnippetRow[]>;
  /** Toggle is_active flag without touching other fields. */
  setActive(id: string, isActive: boolean): Promise<SnippetRow>;
  /**
   * Turn the unfinished-text warning on or off for one snippet, without
   * touching anything else. Returns the row as saved; throws when RLS let
   * nothing be written.
   */
  setCheckUnfinished(id: string, on: boolean): Promise<SnippetRow>;
  /**
   * Write the usage description (null takes it away), touching nothing else.
   * The editor's save calls it beside `save_snippet_with_revision`, which does
   * not know the note. Throws when RLS let nothing be written.
   */
  setUsageDescription(id: string, value: string | null): Promise<SnippetRow>;
  /** Insert a copy of an existing snippet with a "(COPY)" name suffix: names are in capitals. */
  duplicateSnippet(id: string): Promise<SnippetRow>;
  createFolder(payload: FolderFormValues): Promise<Folder>;
  updateFolder(id: string, patch: Partial<FolderFormValues>): Promise<Folder>;
  deleteFolder(id: string): Promise<void>;
  /** Push snippet to the team Notion DB via Edge Function; writes notion_page_id back. */
  pushToNotion(id: string): Promise<{ notion_page_id: string }>;
  /** Move multiple snippets to a folder in a single idempotent request. */
  bulkMoveSnippets(ids: string[], folderId: string | null): Promise<void>;
  /** Delete multiple snippets in a single request. */
  bulkDeleteSnippets(ids: string[]): Promise<void>;
}

type DbSnippetJoined = {
  id: string;
  user_id: string | null;
  title: string;
  shortcut: string;
  body: string;
  bodies: Record<string, unknown> | null;
  body_html: string | null;
  bodies_html: Record<string, unknown> | null;
  lang: string;
  lang_group_id: string | null;
  folder_id: string | null;
  field_cfg: Record<string, unknown> | null;
  sort_order: number;
  updated_at: string;
  updated_by: string | null;
  notion_page_id: string | null;
  pinned: boolean | null;
  is_active: boolean | null;
  check_unfinished: boolean | null;
  is_malformed: boolean | null;
  alternative_queries: string[] | null;
  usage_description: string | null;
  created_at: string | null;
  organization_id: string | null;
  review_status: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  folders: { name: string } | null;
};

const LANGS = ['EN', 'IT', 'ES', 'FR', 'MULTI'] as const;
type LangTuple = typeof LANGS;
function normalizeLang(v: string | null | undefined): Snippet['language'] {
  const upper = (v ?? '').toUpperCase() as LangTuple[number];
  return LANGS.includes(upper) ? upper : 'MULTI';
}

/**
 * Coerce the raw `bodies` JSONB value into a typed SnippetBodies map. Old rows
 * that pre-date the per-language migration (or have an empty bodies object)
 * fall back to `{ [language]: body }` so the dashboard form has something to
 * show the moment a user opens them.
 */
function normalizeBodies(
  raw: Record<string, unknown> | null,
  fallbackLang: Snippet['language'],
  fallbackBody: string,
): SnippetBodies {
  const out: SnippetBodies = {};
  if (raw && typeof raw === 'object') {
    for (const key of LANGS) {
      const v = raw[key];
      if (typeof v === 'string' && v.length > 0) out[key] = v;
    }
  }
  if (Object.keys(out).length === 0 && fallbackBody) {
    out[fallbackLang] = fallbackBody;
  }
  return out;
}

/**
 * Expansion counts keyed by snippet id, from `snippet_usage_counts()`.
 * Rows absent from the map have never been expanded.
 */
export type UsageCounts = ReadonlyMap<string, number>;
/** snippet id → ISO date of its most recent expansion (INACTIVE-001). */
export type LastUsedDates = ReadonlyMap<string, string>;

function dbSnippetToSnippetRow(
  row: DbSnippetJoined,
  usageCounts?: UsageCounts,
  lastUsed?: LastUsedDates,
): SnippetRow {
  const usage = usageCounts?.get(row.id) ?? 0;
  const body = row.body ?? '';
  const language = normalizeLang(row.lang);
  const bodies = normalizeBodies(row.bodies, language, body);
  return {
    id: row.id,
    user_id: row.user_id ?? '',
    name: row.title ?? '',
    content: body,
    bodies,
    bodies_html: normalizeBodies(row.bodies_html, language, row.body_html ?? ''),
    // Schema has a single `shortcut`; dashboard expects an array.
    triggers: row.shortcut ? [row.shortcut] : [],
    // Derived: body contains a formula placeholder.
    is_formula: body.includes('{='),
    formula: null,
    variables: row.field_cfg ?? {},
    folder_id: row.folder_id,
    organization_id: row.organization_id ?? null,
    review_status: toReviewStatus(row.review_status),
    reviewed_by: row.reviewed_by ?? null,
    reviewed_at: row.reviewed_at ?? null,
    language,
    lang_group_id: row.lang_group_id ?? null,
    notion_page_id: row.notion_page_id ?? null,
    pinned: row.pinned ?? false,
    is_active: row.is_active ?? true,
    check_unfinished: row.check_unfinished ?? true,
    is_malformed: row.is_malformed ?? false,
    alternative_queries: Array.isArray(row.alternative_queries) ? row.alternative_queries : [],
    usage_description: cleanUsageDescription(row.usage_description),
    updated_at: row.updated_at,
    updated_by: row.updated_by ?? null,
    folder_name: row.folders?.name ?? null,
    usage_count: usage,
    created_at: row.created_at ?? null,
    last_used_at: lastUsed?.get(row.id) ?? null,
  };
}

async function currentUserId(): Promise<string> {
  const { data, error } = await supabase.auth.getUser();
  if (error) throw toApiError(error);
  if (!data.user) throw new Error('Not authenticated');
  return data.user.id;
}

/**
 * Read just the language tag for one snippet. Used by updateSnippet when the
 * caller patches `content` or `bodies` without explicitly providing a new
 * language — we need the existing language to know which slot the active
 * body belongs to.
 */
async function readLanguage(id: string): Promise<Snippet['language']> {
  const { data, error } = await supabase
    .from('snippets')
    .select('lang')
    .eq('id', id)
    .single();
  if (error) throw toApiError(error);
  return normalizeLang((data as { lang: string | null } | null)?.lang);
}

const SNIPPET_SELECT =
  'id, user_id, title, shortcut, body, bodies, body_html, bodies_html, lang, lang_group_id, folder_id, field_cfg, sort_order, updated_at, updated_by, notion_page_id, pinned, is_active, check_unfinished, is_malformed, alternative_queries, usage_description, created_at, organization_id, review_status, reviewed_by, reviewed_at, folders(name)';

/**
 * Expansion counts per snippet, from the `snippet_usage_counts()` RPC.
 *
 * Deliberately NOT `snippet_stats.uses`: that column is written only when a
 * user copies a shortcut out of the popup, so it ranked `neob` (21) above
 * `time` (3) when `time` is in fact the most-expanded snippet in the account by
 * a wide margin. Real expansions are logged to `snippet_events` by the
 * extension's service worker — the same table the Analytics page reads.
 *
 * It needs an RPC rather than an embed because `snippet_events` has no FK to
 * `snippets` (over half its rows point at snippets that no longer exist, so one
 * cannot be added), and because its RLS is select-own — the function is
 * SECURITY DEFINER so a shared snippet reports the same team-wide total to
 * every member instead of a different number each.
 */
async function fetchUsageCounts(): Promise<UsageCounts> {
  const { data, error } = await supabase.rpc('snippet_usage_counts');
  if (error) {
    // Fail soft: usage counts are decoration on top of the library, so a missing
    // or failing aggregate must not take the whole snippet list down with it.
    // Badges and the Usage column read 0 until the next successful load.
    console.error('snippet_usage_counts failed; usage counts unavailable:', error);
    return new Map();
  }
  const rows = (data ?? []) as Array<{ snippet_id: string; uses: number }>;
  return new Map(rows.map((r) => [r.snippet_id, Number(r.uses) || 0]));
}

/**
 * Date of the last expansion per snippet, from the `snippet_last_used()` RPC
 * (INACTIVE-001). A sibling of the counts above over the same event log: same
 * join, same ACL branch, same SECURITY DEFINER reasoning, so a shared snippet
 * reports one team-wide date rather than a different one to every member.
 *
 * Deliberately NOT `snippet_stats.last_used`, which is written only on a popup
 * copy: 13 dated rows against 115 snippets would declare almost the whole
 * library abandoned.
 *
 * Fails soft for the same reason the counts do: the unused-asset banner is
 * advisory, and a missing aggregate must not take the library down with it. An
 * empty map reads as "no expansion on record", and each row then falls back to
 * its `created_at`.
 */
async function fetchLastUsed(): Promise<LastUsedDates> {
  const { data, error } = await supabase.rpc('snippet_last_used');
  if (error) {
    console.error('snippet_last_used failed; last-use dates unavailable:', error);
    return new Map();
  }
  const rows = (data ?? []) as Array<{ snippet_id: string; last_used_at: string | null }>;
  return new Map(
    rows.filter((r) => Boolean(r.last_used_at)).map((r) => [r.snippet_id, r.last_used_at as string]),
  );
}

/**
 * Template-validation verdict for the row about to be written — every language
 * body a save carries, not just the active one (STATUS-ICONS-001). Persisting
 * it makes "show me what's broken" a server-side query; the UI still validates
 * live, so this flag going stale can never surface a wrong badge.
 */
function malformedFlag(bodies: SnippetBodies, activeBody: string): boolean {
  if (!validateTemplate(activeBody).ok) return true;
  return Object.values(bodies).some((b) => typeof b === 'string' && !validateTemplate(b).ok);
}

/**
 * Build the canonical bodies map that gets persisted. Always includes the
 * active language under its own key (mirrors `body`) and preserves whatever
 * the form already had for inactive languages.
 */
function mergeActiveBody(
  bodies: SnippetBodies | undefined,
  language: Snippet['language'],
  activeBody: string,
): SnippetBodies {
  const next: SnippetBodies = { ...(bodies ?? {}) };
  if (activeBody.length > 0) {
    next[language] = activeBody;
  } else {
    delete next[language];
  }
  return next;
}

/**
 * Build the row object persisted by createSnippet / createSnippetsBatch. Each
 * row gets its own id + sort_order so a batch insert keeps stable ordering.
 */
function buildSnippetInsert(
  payload: SnippetFormValues,
  userId: string,
  now: string,
  sortOrder: number,
): Record<string, unknown> {
  const bodies = mergeActiveBody(payload.bodies, payload.language, payload.content);
  const layouts = payload.bodies_html ?? {};
  return {
    id: crypto.randomUUID(),
    user_id: userId,
    title: payload.name,
    shortcut: payload.trigger,
    body: payload.content,
    bodies,
    body_html: layouts[payload.language] || null,
    bodies_html: layouts,
    lang: payload.language,
    folder_id: payload.folder_id,
    field_cfg: {},
    sort_order: sortOrder,
    updated_at: now,
    is_malformed: malformedFlag(bodies, payload.content),
    pinned: payload.pinned ?? false,
    alternative_queries: payload.alternative_queries ?? [],
    usage_description: cleanUsageDescription(payload.usage_description),
    check_unfinished: payload.check_unfinished ?? true,
  };
}

export const snippetsApi: SnippetsApi = {
  // Folder CRUD lives in the shared foldersApi (folders are generic containers
  // for both snippets and prompts). These delegate so existing callers + tests
  // that depend on snippetsApi keep working unchanged.
  listFolders() {
    return foldersApi.listFolders();
  },

  async listSnippets() {
    // No `.eq('user_id')` filter: RLS returns the user's own snippets plus any
    // that live in a folder shared with them (Phase B). Personal-only users see
    // exactly what they did before.
    //
    // Usage counts and last-use dates each need their own round trip (see
    // fetchUsageCounts / fetchLastUsed); issued in parallel with the list so
    // they cost latency only, not two serial hops.
    const [listRes, usageCounts, lastUsed] = await Promise.all([
      supabase.from('snippets').select(SNIPPET_SELECT).order('sort_order', { ascending: true }),
      fetchUsageCounts(),
      fetchLastUsed(),
    ]);
    if (listRes.error) throw toApiError(listRes.error);
    return ((listRes.data ?? []) as unknown as DbSnippetJoined[]).map((row) =>
      dbSnippetToSnippetRow(row, usageCounts, lastUsed),
    );
  },

  async createSnippet(payload, options) {
    const userId = await currentUserId();
    const insert = {
      ...buildSnippetInsert(payload, userId, new Date().toISOString(), Date.now()),
      // Sent with the row, so the snippet is never approved in between.
      ...(options?.reviewStatus ? { review_status: options.reviewStatus } : {}),
    };
    const { data, error } = await supabase
      .from('snippets')
      .insert(insert)
      .select(SNIPPET_SELECT)
      .single();
    if (error) throw toApiError(error);
    return dbSnippetToSnippetRow(data as unknown as DbSnippetJoined);
  },

  async createSnippetsBatch(items) {
    if (items.length === 0) return [];
    const userId = await currentUserId();
    const now = new Date().toISOString();
    // Stagger sort_order off one base so the imported rows keep their file order.
    const base = Date.now();
    const rows = items.map((p, i) => buildSnippetInsert(p, userId, now, base + i));
    const { data, error } = await supabase
      .from('snippets')
      .insert(rows)
      .select(SNIPPET_SELECT);
    if (error) throw toApiError(error);
    // Arrow, not a bare reference: `.map` passes the index as the second
    // argument, which would land in `usageCounts`. Freshly created rows have no
    // expansions yet, so 0 is correct here.
    return ((data ?? []) as unknown as DbSnippetJoined[]).map((row) =>
      dbSnippetToSnippetRow(row),
    );
  },

  async updateSnippet(id, patch) {
    const update: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (patch.name !== undefined) update['title'] = patch.name;
    if (patch.trigger !== undefined) update['shortcut'] = patch.trigger;
    if (patch.language !== undefined) update['lang'] = patch.language;
    if (patch.folder_id !== undefined) update['folder_id'] = patch.folder_id;
    if (patch.pinned !== undefined) update['pinned'] = patch.pinned;
    if (patch.alternative_queries !== undefined) update['alternative_queries'] = patch.alternative_queries;
    if (patch.usage_description !== undefined) update['usage_description'] = cleanUsageDescription(patch.usage_description);
    if (patch.check_unfinished !== undefined) update['check_unfinished'] = patch.check_unfinished;

    // Body fields need to update together so the JSONB map, the active
    // language tag, and the denormalized `body` column never drift.
    const touchesBody =
      patch.content !== undefined ||
      patch.bodies !== undefined ||
      patch.language !== undefined;
    if (touchesBody) {
      const language = patch.language ?? (await readLanguage(id));
      const activeBody = patch.content ?? '';
      const merged = mergeActiveBody(patch.bodies, language, activeBody);
      update['body'] = activeBody;
      update['bodies'] = merged;
      // The layout goes with the text it formats, as a pair, when the patch has one.
      if (patch.bodies_html !== undefined) {
        update['body_html'] = patch.bodies_html[language] || null;
        update['bodies_html'] = patch.bodies_html;
      }
      // Re-derive on every body write — a fix has to clear the flag as reliably
      // as a mistake sets it.
      update['is_malformed'] = malformedFlag(merged, activeBody);
    }

    const { data, error } = await supabase
      .from('snippets')
      .update(update)
      .eq('id', id)
      .select(SNIPPET_SELECT)
      .single();
    if (error) throw toApiError(error);
    return dbSnippetToSnippetRow(data as unknown as DbSnippetJoined);
  },

  async deleteSnippet(id) {
    // No `.eq('user_id')` scope: RLS decides who can delete. A member with edit
    // access to a shared folder may delete assets in it; the old owner filter
    // made that silently match 0 rows — the row looked deleted but survived the
    // next refresh. `.select('id')` lets us tell a real delete from an RLS no-op.
    const { data, error } = await supabase
      .from('snippets')
      .delete()
      .eq('id', id)
      .select('id');
    if (error) throw toApiError(error);
    if (!data || data.length === 0) {
      throw new Error(
        "You don't have permission to delete this snippet, or it no longer exists.",
      );
    }
  },

  createFolder(payload) {
    return foldersApi.createFolder(payload);
  },

  updateFolder(id, patch) {
    return foldersApi.updateFolder(id, patch);
  },

  deleteFolder(id) {
    return foldersApi.deleteFolder(id);
  },

  async setPinned(ids, pinned) {
    const list = Array.isArray(ids) ? ids : [ids];
    // No `updated_at` bump: a pin is a view preference, not a content edit, so it
    // must not restamp `updated_by` or reorder "recently modified".
    const { data, error } = await supabase
      .from('snippets')
      .update({ pinned })
      .in('id', list)
      .select(SNIPPET_SELECT);
    if (error) throw toApiError(error);
    return ((data ?? []) as unknown as DbSnippetJoined[]).map((r) => dbSnippetToSnippetRow(r));
  },

  async setActive(id, isActive) {
    const { data, error } = await supabase
      .from('snippets')
      .update({ is_active: isActive, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select(SNIPPET_SELECT)
      .single();
    if (error) throw toApiError(error);
    return dbSnippetToSnippetRow(data as unknown as DbSnippetJoined);
  },

  async setCheckUnfinished(id, on) {
    // No `updated_at` bump: like a pin, the switch is how the snippet is used,
    // not what it says, so it must not restamp `updated_by` or reorder
    // "recently modified". The review guard ignores it for the same reason.
    const { data, error } = await supabase
      .from('snippets')
      .update({ check_unfinished: on })
      .eq('id', id)
      .select(SNIPPET_SELECT);
    if (error) throw toApiError(error);
    const row = ((data ?? []) as unknown as DbSnippetJoined[])[0];
    if (!row) {
      throw new Error("You don't have permission to change this snippet, or it no longer exists.");
    }
    return dbSnippetToSnippetRow(row);
  },

  async setUsageDescription(id, value) {
    // No `updated_at` bump: the save that sends this one has just stamped the
    // row through the revision function, and a note alone is no edit of the
    // text, so the review guard ignores it as well.
    const { data, error } = await supabase
      .from('snippets')
      .update({ usage_description: cleanUsageDescription(value) })
      .eq('id', id)
      .select(SNIPPET_SELECT);
    if (error) throw toApiError(error);
    const row = ((data ?? []) as unknown as DbSnippetJoined[])[0];
    if (!row) {
      throw new Error("You don't have permission to change this snippet, or it no longer exists.");
    }
    return dbSnippetToSnippetRow(row);
  },

  async duplicateSnippet(id) {
    const userId = await currentUserId();
    // Read the source row first so we copy every column (incl. pin).
    // RLS governs read access (owner or shared-folder member); the inserted copy
    // below is stamped with the current user's id so they own their duplicate.
    const { data: src, error: readErr } = await supabase
      .from('snippets')
      .select(SNIPPET_SELECT)
      .eq('id', id)
      .single();
    if (readErr) throw toApiError(readErr);
    const source = src as unknown as DbSnippetJoined;
    const now = new Date().toISOString();
    const insert = {
      id: crypto.randomUUID(),
      user_id: userId,
      title: `${source.title} (COPY)`,
      shortcut: `${source.shortcut}_copy`,
      body: source.body,
      bodies: source.bodies ?? {},
      body_html: source.body_html ?? null,
      bodies_html: source.bodies_html ?? {},
      lang: source.lang,
      folder_id: source.folder_id,
      field_cfg: source.field_cfg ?? {},
      sort_order: Date.now(),
      updated_at: now,
      // A duplicate starts unpinned so the copy doesn't inherit distribution
      // state from the source. It does inherit is_active so cloning a
      // disabled snippet yields a disabled copy (predictable).
      pinned: false,
      is_active: source.is_active ?? true,
      // A copy says the same thing, so it keeps the same answer to "warn me".
      check_unfinished: source.check_unfinished ?? true,
      // Re-derived rather than copied: the source flag could pre-date the
      // validator, and the copy carries the same bodies either way.
      is_malformed: malformedFlag(
        (source.bodies ?? {}) as SnippetBodies,
        source.body ?? '',
      ),
      alternative_queries: Array.isArray(source.alternative_queries) ? source.alternative_queries : [],
      // A copy is used the same way as its source, so it keeps the note.
      usage_description: cleanUsageDescription(source.usage_description),
    };
    const { data, error } = await supabase
      .from('snippets')
      .insert(insert)
      .select(SNIPPET_SELECT)
      .single();
    if (error) throw toApiError(error);
    return dbSnippetToSnippetRow(data as unknown as DbSnippetJoined);
  },

  // Call the Edge Function to push the snippet to the shared team Notion DB.
  // The EF writes notion_page_id back to the DB (idempotent upsert). Team
  // visibility is folder-level (Phase B) — pushing to Notion does not change
  // who can see the snippet in the app.
  async pushToNotion(id) {
    const { data, error } = await supabase.functions.invoke<{
      ok: boolean;
      notion_page_id: string;
    }>(EDGE_FN_SHARE, { body: { snippet_id: id } });
    if (error) throw await notionPushError(error);
    if (!data?.ok || !data.notion_page_id) {
      throw new Error('notion-snippet-push returned unexpected response');
    }
    return { notion_page_id: data.notion_page_id };
  },

  // Move multiple snippets to a folder in one idempotent DB write.
  async bulkMoveSnippets(ids, folderId) {
    if (ids.length === 0) return;
    const { error } = await supabase
      .from('snippets')
      .update({ folder_id: folderId, updated_at: new Date().toISOString() })
      .in('id', ids);
    if (error) throw toApiError(error);
  },

  // Delete multiple snippets in one request.
  async bulkDeleteSnippets(ids) {
    if (ids.length === 0) return;
    // RLS-only scope (see deleteSnippet): a shared-folder member can delete the
    // rows they have edit access to. `.select('id')` surfaces the actual count
    // so a fully-denied batch throws instead of silently doing nothing.
    const { data, error } = await supabase
      .from('snippets')
      .delete()
      .in('id', ids)
      .select('id');
    if (error) throw toApiError(error);
    if (!data || data.length === 0) {
      throw new Error(
        "You don't have permission to delete the selected snippets.",
      );
    }
  },
};
