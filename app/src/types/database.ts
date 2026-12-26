import type { ReviewStatus } from '@/lib/reviewStatus';

// Fibonax Supabase schema mirrors.
// Shapes match PROJECT_CONTEXT.md §4 and CLAUDE.md §3 so the follow-up ticket
// (auth + live reads) only needs to swap the mock implementation.

export type Uuid = string;
export type IsoDateTime = string;

/** Activation key used to confirm an inline trigger expansion. */
export type ActivationKey = 'Tab' | 'Enter';

export interface Profile {
  id: Uuid;
  email: string;
  display_name: string;
  shortcut_prefix: '/' | '::' | ';';
  created_at: IsoDateTime;
  /** Inline trigger sequences — persisted in auth.users.user_metadata. */
  trigger_snippet_seq: string;
  trigger_prompt_seq: string;
  trigger_snippet_key: ActivationKey;
  trigger_prompt_key: ActivationKey;
  /**
   * Automatic insert (AUTO-INSERT-001): insert a snippet on its own once a few
   * letters leave only one that fits. Off by default; the wait is 1-10 seconds.
   */
  trigger_auto_insert: boolean;
  trigger_auto_insert_seconds: number;
  /** Company branding (BRANDING-001) — persisted in auth.users.user_metadata. */
  company_name: string;
  company_logo_url: string | null;
  /** Profile picture (ACCOUNT-PROFILE-001) — GoTrue-conventional metadata key. */
  avatar_url: string | null;
  /**
   * Calendar months of silence before the unused-asset banner names an asset
   * (INACTIVE-001). Persisted in user_metadata so the dashboard, the web app
   * and the extension all measure staleness the same way. Always 6-9.
   */
  inactivity_months: number;
  /**
   * The person's occasions for the seasonal line (`{seasonal}`), as stored in
   * user_metadata: the ready ones only where they were changed, their own in
   * full. Read through `lib/season.ts`, which cleans it; never read by hand.
   */
  occasions: StoredOccasion[];
}

/** One stored occasion (see `pack` in extension/shared/season.js). */
export type StoredOccasion = Record<string, unknown>;

export interface Folder {
  id: Uuid;
  user_id: Uuid;
  name: string;
  icon: string; // emoji
  sort_order: number;
  updated_at: IsoDateTime;
  /** Parent folder, null = root. Nesting is capped at MAX_FOLDER_DEPTH levels. */
  parent_id: string | null;
  /** Optional one-line note shown under the folder title. */
  description: string | null;
  /**
   * Which team this folder was shared into, or null while it is still personal.
   * A folder belongs to ONE team: once stamped, further sharing targets this
   * org, never whatever team the user has since switched to.
   */
  organization_id: string | null;
}

// ── Labels (LABELS-001) ──────────────────────────────────────────────────────

/**
 * Closed palette key persisted in `labels.color` — never a hex, so every
 * surface can restyle the vocabulary without a data migration. Resolved by
 * `lib/labelColors.ts`; registered in docs/DESIGN_SYSTEM.md.
 */
export type LabelColor =
  | 'azure'
  | 'violet'
  | 'green'
  | 'orange'
  | 'teal'
  | 'rose'
  | 'amber'
  | 'slate';

/**
 * One entry in the user's label vocabulary. Labels are global in the sense that
 * matters: a single label is assignable to both snippets and prompts. They are
 * personal — a shared-folder teammate sees their own labels, not yours.
 */
export interface Label {
  id: Uuid;
  user_id: Uuid;
  name: string;
  color: LabelColor;
  /**
   * Parent label, null = root (LABELS-002). Nesting is capped at
   * MAX_LABEL_DEPTH levels; deleting a parent promotes its children to root
   * rather than cascading. Resolved client-side by `lib/labelTree.ts` — the
   * hierarchy never reaches an RLS policy.
   */
  parent_id: Uuid | null;
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
}

/**
 * Label ids keyed by asset id, read from `snippet_labels` / `prompt_labels`.
 * An asset absent from the map carries no labels.
 */
export type LabelAssignments = ReadonlyMap<string, string[]>;

export type SnippetLanguage = 'EN' | 'IT' | 'ES' | 'FR' | 'MULTI';

/**
 * Per-language body slots. Each key holds the body the user typed while that
 * language pill was active. `content` is a denormalized mirror of
 * `bodies[language]` so the Chrome extension (which reads `body` directly
 * from the snippets table) keeps working unchanged.
 */
export type SnippetBodies = Partial<Record<SnippetLanguage, string>>;

/**
 * Where an item stands for review (AI-KNOWLEDGE P2). Rules live in the database
 * (app.review_status_guard); wording and the client-side mirror of the rules in
 * lib/reviewStatus.ts.
 */
export interface ReviewFields {
  review_status: ReviewStatus;
  /** Who last set approved, deprecated or archived. Null when nobody has (content that predates review). */
  reviewed_by: Uuid | null;
  reviewed_at: IsoDateTime | null;
}

export interface Snippet extends ReviewFields {
  id: Uuid;
  user_id: Uuid;
  name: string;
  content: string;
  bodies: SnippetBodies;
  /**
   * The formatted layout per language (`bodies_html`, with `body_html` its
   * active-language mirror): Bold, Italic, Underline and lists, fields as their
   * codes. A language with no formatting has no entry, and its plain body is
   * all there is (lib/formattedBody.ts).
   */
  bodies_html?: SnippetBodies;
  triggers: string[];
  is_formula: boolean;
  formula: string | null;
  variables: Record<string, unknown>;
  folder_id: Uuid | null;
  /** The team this snippet belongs to (derived from its folder), or null when personal. Decides who approves it. */
  organization_id: Uuid | null;
  language: SnippetLanguage;
  /**
   * Curated cross-language grouping key (nullable in DB). Variants that share
   * it are one logical snippet. All three surfaces group on it and fall back to
   * the base-trigger heuristic only when it is null — see `snippetGroupKey`.
   *
   * Required, not optional: it was optional while `snippetsApi` omitted it from
   * its select, so the dashboard silently grouped every row by trigger alone
   * and no type error ever surfaced. Keep it required so a surface that forgets
   * to map it fails to compile.
   */
  lang_group_id: string | null;
  notion_page_id: string | null;
  pinned: boolean;
  /**
   * Soft-disable flag (SNIPPET-DISABLE-001). When false the extension hides
   * the snippet from the context menu and refuses to expand its trigger; the
   * dashboard still displays it so it can be re-enabled.
   */
  is_active: boolean;
  /**
   * Warn before inserting when the text looks unfinished ("[xxx]", an empty
   * box). False once someone chose "Don't warn me about this snippet again";
   * the editor turns it back on. Read on every surface through
   * `checksUnfinished` in extension/shared/fill-form.js.
   */
  check_unfinished: boolean;
  /**
   * Template-validation verdict persisted on write (STATUS-ICONS-001). The
   * queryable mirror of `validateSnippet`; the UI re-validates live so a stale
   * flag can never surface a wrong badge.
   */
  is_malformed: boolean;
  /** Keyword synonyms for context-based snippet matching (ALTERNATIVE-QUERIES-001). */
  alternative_queries: string[];
  /**
   * One short note on when and how to use this snippet, or null when it has
   * none (lib/usageDescription.ts). Belongs to the row, like the keywords:
   * each language variant keeps its own. Required, not optional, so a surface
   * that forgets to map it fails to compile.
   */
  usage_description: string | null;
  updated_at: IsoDateTime;
  /**
   * Last modifier — stamped in the DB by app.stamp_asset_audit whenever a
   * write bumps updated_at ("Created by" is user_id, immutable since insert).
   * Null only after that user's auth account is deleted.
   */
  updated_by: Uuid | null;
}

export interface SnippetStat {
  snippet_id: Uuid;
  trigger: string;
  used_at: IsoDateTime;
}

// ── Prompt v2 enum types ──────────────────────────────────────────────────────

export type StrategyType = 'CoT' | 'ToT' | 'Few-shot' | 'One-shot' | 'RAG' | 'Agentic';
export type ThinkingMode = 'fast' | 'balanced' | 'deep';
export type PreferredModel = 'claude-opus-4-7' | 'claude-sonnet-4-6' | 'claude-haiku-4-5';
export type ComplexityLevel = 'simple' | 'medium' | 'complex';
export type IntentCategory = 'Writing' | 'Coding' | 'Support' | 'SEO' | 'Analysis' | 'Planning' | 'Research' | 'Teaching';
export type OutputType = 'JSON' | 'Markdown' | 'SOP' | 'Plain';

export type PromptBlockType = 'role' | 'objective' | 'context' | 'examples' | 'constraints';

/**
 * A Brain a prompt carries (v3.104.0). The id is what every surface reads the
 * Brain by; the name is kept for the one case the Brain cannot be read (a
 * teammate's prompt, a Brain in the trash) so the prompt can still say which
 * Brain it meant. See lib/promptBrain.ts.
 */
export interface PromptBrainRef {
  id: Uuid;
  name: string;
}

/** What the AI does once a step is done: wait for an answer, offer 3 versions, or carry on. */
export type PromptStepThen = 'wait' | 'choose' | 'go';

export interface PromptStep {
  text: string;
  then: PromptStepThen;
}

/** A prompt's own Interactive Steps. An empty list leaves the plan to the AI. */
export interface PromptSteps {
  on: boolean;
  list: PromptStep[];
}

export interface PromptBlock {
  type: PromptBlockType;
  content: string;
  enabled: boolean;
  /** Only on the Context block: the Brain whose items go in where the block's token sits. */
  brain?: PromptBrainRef | null;
  /**
   * Only on the Objective block: the person's own questions for "Ask me
   * questions first", in order (lib/promptQuestions.ts). They stay here while
   * the switch is off.
   */
  questions?: string[];
  /** Only on the Objective block: this prompt's Interactive Steps (lib/interactiveSteps.ts). */
  steps?: PromptSteps;
}

export interface Prompt extends ReviewFields {
  id: Uuid;
  user_id: Uuid;
  name: string;
  content: string;
  /** Optional direct-expansion trigger (e.g. "followup" → type ::followup). Null = menu-only. */
  shortcut: string | null;
  type: 'one-shot' | 'few-shot';
  strategy_type: StrategyType | null;
  thinking_mode: ThinkingMode | null;
  preferred_model: PreferredModel | null;
  complexity_level: ComplexityLevel | null;
  intent_category: IntentCategory | null;
  output_type: OutputType | null;
  blocks: PromptBlock[] | null;
  /**
   * "Ask User Questions" toggle. When true, the saved content ends with an
   * instruction to ask clarifying questions first (see assembleBlocks).
   */
  ask_user_questions: boolean;
  /**
   * How precise (low) or creative (high) the AI should be, 0 to 2; null when no
   * choice was made. The saved content carries it as a sentence
   * (lib/promptTemperature.ts, assembleBlocks).
   */
  temperature: number | null;
  /** One short note on when and how to use this prompt, or null when it has none (lib/usageDescription.ts). */
  usage_description: string | null;
  folder_id: Uuid | null;
  /** The team this prompt belongs to (derived from its folder), or null when personal. Decides who approves it. */
  organization_id: Uuid | null;
  notion_page_id: string | null;
  /** Pin-to-top flag (prompts.pinned). Same shared-column semantics as Snippet.pinned. */
  pinned: boolean;
  updated_at: IsoDateTime;
  /** Last modifier — same DB-stamped semantics as Snippet.updated_by. */
  updated_by: Uuid | null;
  last_used_at: IsoDateTime | null;
  /**
   * When this prompt was added. Fallback anchor for the unused-asset banner,
   * the same role `created_at` plays on SnippetRow (INACTIVE-001).
   */
  created_at: IsoDateTime | null;
  /**
   * Executions counted by the `increment_prompt_usage` RPC (STATUS-ICONS-001).
   * Drives trophy eligibility; the efficiency score never can.
   */
  usage_count: number;
  /**
   * Template-validation verdict. Present for parity with Snippet, but nothing
   * sets it today: prompts are inserted raw (content.js resolves bodies only in
   * the `mode === 'snippet'` branch), so they carry no template syntax to
   * malform. The UI honours it if it ever becomes true.
   */
  is_malformed: boolean;
}

// ── Version history ───────────────────────────────────────────────────────────

/**
 * One immutable snapshot of a snippet's content (title + body + bodies) saved
 * by a team member. Rows are append-only; version_number is 1-indexed and
 * strictly increases per snippet (SNIPPET-REVISIONS-001).
 */
export interface SnippetRevision {
  id: Uuid;
  snippet_id: Uuid;
  version_number: number;
  /** Null once the editor's account is deleted; `editor_display` keeps the name. */
  editor_id: Uuid | null;
  /** Denormalized display string (email or display_name) captured at save time. */
  editor_display: string;
  title: string;
  body: string;
  bodies: SnippetBodies;
  /** The formatted layout per language at this save (`bodies_html`); empty when none. */
  bodies_html?: SnippetBodies;
  edit_note: string | null;
  created_at: IsoDateTime;
}

// Derived view models used by feature components.

export interface SnippetRow extends Snippet {
  folder_name: string | null;
  usage_count: number;
  /**
   * When this snippet was added. The fallback anchor for the unused-asset
   * banner (INACTIVE-001): a snippet with no expansion on record is measured
   * from the day it was created, which is the only reading under which a
   * never-used snippet can be flagged at all.
   */
  created_at: IsoDateTime | null;
  /**
   * Most recent expansion, from the `snippet_last_used()` RPC. Null means the
   * event log holds nothing for it, not that it is new. See `created_at`.
   */
  last_used_at: IsoDateTime | null;
}

export interface UsagePoint {
  date: string; // YYYY-MM-DD
  count: number;
}

export interface TopTrigger {
  trigger: string;
  count: number;
  trend: number[]; // last 14 days, normalized counts
}

export interface AnalyticsSummary {
  total_snippets: number;
  triggers_this_week: number;
  estimated_seconds_saved: number;
  top_trigger: string;
  daily_usage: UsagePoint[];
  top_triggers: TopTrigger[];
}

/** One calendar day in the Activity Overview heatmap (local timezone). */
export interface ActivityDay {
  date: string; // YYYY-MM-DD
  count: number;
}

/** One spoke of the "Activity overview" radar (adapted from GitHub's kite). */
export interface ActivityAxis {
  key: string;
  label: string;
  count: number;
}

/** A single bar inside a "Contribution activity" month group. */
export interface ActivityBar {
  label: string;
  count: number;
}

/** One month group in the "Contribution activity" timeline. */
export interface ActivityMonth {
  key: string; // YYYY-MM
  label: string; // e.g. "June 2026"
  total: number; // expansions that month
  items: ActivityBar[]; // top folders that month
}

/** GitHub-style "Activity overview" + "Contribution activity", on snippet data. */
export interface ActivityOverview {
  axes: ActivityAxis[]; // Snippets / Prompts / Folders / Brains
  activeFolders: string[]; // top folders by usage — the "Contributed to" line
  timeline: ActivityMonth[]; // most-recent month first
}

/** Year-long snippet-activity series powering the contribution heatmap. */
export interface ActivityData {
  /** Dense, ascending — one entry per day from `start` (a Sunday) to `end` (today). */
  days: ActivityDay[];
  total: number; // sum of expansions across the window
  start: string; // YYYY-MM-DD — first cell (Sunday)
  end: string; // YYYY-MM-DD — today
  overview: ActivityOverview;
}

// ── Organizations & folder permissions (Phase B — folder sharing) ─────────────

/** RBAC role within an organization. Gates management actions. */
export type OrgRole = 'admin' | 'manager' | 'member';

/** Folder ACL level. Gates asset access; assets inherit from their folder. */
export type PermissionLevel = 'view' | 'edit' | 'owner';

/** What a folder permission is granted to. */
export type PrincipalType = 'user' | 'team' | 'organization';

/** The active organization plus the signed-in user's role within it. */
export interface OrganizationSummary {
  id: Uuid;
  name: string;
  slug: string | null;
  myRole: OrgRole;
  /** Team-page cover (TEAM-COVER-001): a preset key, an https image URL, or null. */
  cover: string | null;
  /** Team icon (TEAM-ICON-001): a ready-made icon key, an https image URL, or null. */
  icon: string | null;
  /** The Team game (Team Leader and Black Sheep) is on. Admins switch it. */
  teamGame: boolean;
}

/** One person's line in the Team game, from `team_game_scores`. */
export interface TeamGameScore {
  user_id: Uuid;
  /** Uses, additions and saved changes in the team's folders over the last 30 days. */
  actions: number;
  /** Joined the team in the last 14 days, so never the Black Sheep. */
  is_new: boolean;
}

/** A teammate, resolved via the `org_member_directory` RPC. */
export interface OrgMember {
  user_id: Uuid;
  email: string;
  display_name: string;
  role: OrgRole;
  /** Profile photo set in Settings → Account (https), or null for the initial. */
  avatar_url: string | null;
  /** The department this person sits in within this team, or null for none. */
  department_id: Uuid | null;
  /** What this person does in this team, in their own or an admin's words. */
  job_title: string | null;
  /** True when this person is the lead of the department they sit in. */
  is_department_lead: boolean;
}

/** A department of a team (`org_departments`), for the org chart on the Team page. */
export interface OrgDepartment {
  id: Uuid;
  name: string;
}

/**
 * Where a person sits in a team. `lead` is admin-only: true makes them the
 * lead of the department, false takes the mark away, and leaving it out keeps
 * whatever is saved (what a person editing their own place sends).
 */
export interface MemberPlacement {
  departmentId: Uuid | null;
  jobTitle: string | null;
  lead?: boolean;
}

/** Lifecycle of an `organization_invitations` row. */
export type InvitationStatus = 'pending' | 'accepted' | 'declined' | 'revoked' | 'expired';

/** A sent invitation, as an admin sees it (`org_invitations` RPC). */
export interface OrgInvitation {
  id: Uuid;
  email: string;
  role: OrgRole;
  status: InvitationStatus;
  expires_at: IsoDateTime;
  created_at: IsoDateTime;
  /** Display name of whoever sent it. Null if that account is gone. */
  invited_by_name: string | null;
}

/**
 * An invitation waiting on the signed-in user (`my_pending_invitations` RPC).
 * Matched on their verified email, so it never carries a token.
 */
export interface PendingInvitation {
  id: Uuid;
  organization_id: Uuid;
  org_name: string;
  org_slug: string | null;
  role: OrgRole;
  invited_by_name: string | null;
  expires_at: IsoDateTime;
  created_at: IsoDateTime;
}

/** Outcome of the `invite-member` edge function. */
export interface InviteResult {
  status: 'sent';
  /** Whether the invitee already had a Fibonax account. */
  account: 'new' | 'existing';
  /** False when the invitation was stored but the email did not go out. */
  emailed: boolean;
  emailError: string | null;
}

/** A single grant row from `folder_permissions`. */
export interface FolderPermission {
  id: Uuid;
  folder_id: string;
  principal_type: PrincipalType;
  principal_id: Uuid;
  level: PermissionLevel;
  created_at: IsoDateTime;
  /** The user who created the grant. Null on legacy grants predating the column. */
  granted_by: Uuid | null;
}

/** Derived sharing status for a folder, computed from its `folder_permissions`. */
export type FolderShareScope = 'private' | 'shared' | 'team';

/** Per-folder sharing summary that drives the folder-tree badges. */
export interface FolderShareInfo {
  scope: FolderShareScope;
  /** Distinct user/team grantees — drives the "Shared with N" tooltip. 0 for team-wide. */
  memberCount: number;
}

// ── Memory (MEMORY-002) ──────────────────────────────────────────────────────

/**
 * How a memory item arrived. Retrieval treats all four identically; the
 * distinction is for the reader and for filters. Mirrors the
 * `memory_shards_kind_known` CHECK, so widening this means widening that too.
 */
export type MemoryItemKind = 'fact' | 'note' | 'document' | 'conversation';

/**
 * A container for one body of knowledge (`public.memory_spaces`).
 *
 * Personal. Sharing is a separate, explicit act that lands with
 * `memory_space_shares`; nothing here grants a teammate anything.
 */
export interface MemorySpace {
  id: Uuid;
  user_id: Uuid;
  name: string;
  description: string;
  /** Keyword key resolved per surface, never markup. See features/memory/spaceIcon.tsx. */
  ico: string;
  /** Exactly one live default per user, created on the first item write. */
  is_default: boolean;
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
  /** Trash marker. Rows stay readable to their owner so the trash view can list them. */
  deleted_at: IsoDateTime | null;
}

/**
 * One memory item: a CRUD row of `public.memory_shards`.
 *
 * Distinct from `MemoryShard` in `lib/memory/engine.ts`, which is the same row
 * projected for ranking (id, name, summary, body, tokens, labels) and carries
 * none of the management fields below. The engine has zero imports by design,
 * so the two shapes cannot be merged.
 */
export interface MemoryItem extends ReviewFields {
  id: Uuid;
  user_id: Uuid;
  space_id: Uuid;
  name: string;
  summary: string;
  body: string;
  kind: MemoryItemKind;
  /** Free-form and caller-owned, capped at 4 KB by a CHECK constraint. */
  metadata: Record<string, unknown>;
  /** ceil(chars / 4), generated by the database. Never computed client-side. */
  token_estimate: number;
  /** Always attached, never evicted. */
  pinned: boolean;
  /** Tie-break within a step. Higher wins. */
  priority: number;
  /** sha256 of the body, generated. Drives the exact-duplicate pass. */
  content_hash: string;
  /** The uploaded file this item was cut from, or null when it was typed. */
  source_id: Uuid | null;
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
  deleted_at: IsoDateTime | null;
}

/**
 * One saved version of a prompt: a row of `public.prompt_versions`
 * (HISTORY-001). Append-only, like a snippet revision. Restoring writes a new
 * row rather than rewriting an old one.
 */
export interface PromptVersion {
  id: Uuid;
  prompt_id: Uuid;
  version_number: number;
  editor_id: Uuid | null;
  editor_display: string;
  name: string;
  content: string;
  blocks: PromptBlock[] | null;
  edit_note: string | null;
  created_at: IsoDateTime;
}

/**
 * One uploaded file: a row of `public.memory_documents` (MEMORY-002 D1).
 *
 * The row holds no text. What the file said lives in `MemoryItem` rows whose
 * `source_id` points back here, cut by the shared chunker, and deleting the
 * document takes them with it.
 */
export interface MemoryDocument {
  id: Uuid;
  user_id: Uuid;
  space_id: Uuid;
  /** The file name as uploaded, which is what the space lists. */
  name: string;
  mime: string;
  byte_size: number;
  /** `<user_id>/<random>.<ext>` inside the private `memory-docs` bucket. */
  storage_path: string;
  /** Items this file became. */
  chunk_count: number;
  /** sha256 of the extracted text, so a re-upload is recognisable. */
  content_hash: string | null;
  created_at: IsoDateTime;
  deleted_at: IsoDateTime | null;
}

/** An immutable snapshot from `public.memory_shard_versions`. Append-only. */
export interface MemoryVersion {
  id: Uuid;
  shard_id: Uuid;
  version_number: number;
  editor_id: Uuid | null;
  editor_display: string;
  name: string;
  summary: string;
  body: string;
  edit_note: string | null;
  created_at: IsoDateTime;
}

/** Per-space totals for the index cards and the detail tiles. */
export interface MemorySpaceTotals {
  items: number;
  tokens: number;
}
