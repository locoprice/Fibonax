import { z } from 'zod';

// Zod schemas. The row schemas mirror src/types/database.ts; no read parses
// with them yet. The form schemas further down validate the CRUD dialogs.

export const profileSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  display_name: z.string().min(1),
  shortcut_prefix: z.enum(['/', '::', ';']),
  created_at: z.string(),
});

export const folderSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  name: z.string().min(1),
  icon: z.string(),
  sort_order: z.number().int().nonnegative(),
});

const languageEnum = z.enum(['EN', 'IT', 'ES', 'FR', 'MULTI']);

// Bodies keyed by language. Every key is optional — only languages the user
// has actually typed into will be present after a save.
export const snippetBodiesSchema = z.partialRecord(languageEnum, z.string()).default({});

export const snippetSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  name: z.string().min(1),
  content: z.string(),
  bodies: snippetBodiesSchema,
  triggers: z.array(z.string()),
  alternative_queries: z.array(z.string()),
  is_formula: z.boolean(),
  formula: z.string().nullable(),
  variables: z.record(z.string(), z.unknown()),
  // Folder ids are TEXT in the schema (legacy client-generated + org folders),
  // not necessarily UUIDs — don't over-constrain.
  folder_id: z.string().nullable(),
  language: languageEnum,
  updated_at: z.string(),
});

const promptBrainRefSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
});

const promptBlockSchema = z.object({
  type: z.enum(['role', 'objective', 'context', 'examples', 'constraints']),
  content: z.string(),
  enabled: z.boolean(),
  // The Brain the Context block carries (lib/promptBrain.ts). Optional and
  // nullable: a block saved before v3.104.0 has no key at all.
  brain: promptBrainRefSchema.nullable().optional(),
  // The person's own questions on the Objective block (lib/promptQuestions.ts).
  questions: z.array(z.string()).optional(),
  // This prompt's Interactive Steps on the Objective block (lib/interactiveSteps.ts).
  steps: z
    .object({
      on: z.boolean(),
      list: z.array(z.object({ text: z.string(), then: z.enum(['wait', 'choose', 'go']) })),
    })
    .optional(),
});

export const promptSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  name: z.string().min(1),
  content: z.string(),
  shortcut: z.string().nullable(),
  type: z.enum(['one-shot', 'few-shot']),
  strategy_type: z.enum(['CoT', 'ToT', 'Few-shot', 'One-shot', 'RAG', 'Agentic']).nullable(),
  thinking_mode: z.enum(['fast', 'balanced', 'deep']).nullable(),
  preferred_model: z.enum(['claude-opus-4-7', 'claude-sonnet-4-6', 'claude-haiku-4-5']).nullable(),
  complexity_level: z.enum(['simple', 'medium', 'complex']).nullable(),
  intent_category: z.enum(['Writing', 'Coding', 'Support', 'SEO', 'Analysis', 'Planning', 'Research', 'Teaching']).nullable(),
  output_type: z.enum(['JSON', 'Markdown', 'SOP', 'Plain']).nullable(),
  blocks: z.array(promptBlockSchema).nullable(),
  ask_user_questions: z.boolean(),
  temperature: z.number().min(0).max(2).nullable().optional(),
  updated_at: z.string(),
  last_used_at: z.string().nullable(),
});

// Form-level schemas — used for validation in CRUD dialogs.

export const snippetFormSchema = z.object({
  name: z.string().min(1, 'Name is required').max(100, 'Name must be 100 characters or fewer'),
  trigger: z
    .string()
    .min(1, 'Trigger is required')
    .max(60, 'Trigger must be 60 characters or fewer')
    // Bare token only — the extension adds the trigger prefix (::) at match
    // time, so it must never be stored here. No prefix, no spaces, no symbols.
    .regex(
      /^[a-zA-Z0-9_-]+$/,
      'Letters, numbers, hyphens, and underscores only — no prefix or special characters',
    ),
  content: z.string().min(1, 'Content is required'),
  bodies: snippetBodiesSchema,
  // The formatted layout per language; a language with no formatting has none.
  bodies_html: snippetBodiesSchema.optional(),
  // Folder ids are TEXT (legacy + org folders), not necessarily UUIDs.
  folder_id: z.string().nullable(),
  language: languageEnum,
  pinned: z.boolean().default(false),
  alternative_queries: z.array(z.string()).default([]),
  // One short note on when and how to use the snippet. Null = none: the editor's
  // switch is off and nothing is saved (lib/usageDescription.ts).
  usage_description: z
    .string()
    .max(200, 'The note must be 200 characters or fewer')
    .nullable()
    .default(null),
  // Warn before inserting when the text looks unfinished. On for every new
  // snippet; off only once someone asks not to be warned about this one.
  check_unfinished: z.boolean().default(true),
});

export type SnippetFormValues = z.infer<typeof snippetFormSchema>;

export const folderFormSchema = z.object({
  name: z.string().min(1, 'Name is required').max(50, 'Name must be 50 characters or fewer'),
  icon: z.string().min(1, 'Icon is required'),
  // Folder ids are TEXT (legacy + org folders), not necessarily UUIDs.
  // null = root folder; omitted = leave the current parent untouched on patch.
  parent_id: z.string().nullable().optional(),
  // Optional one-liner shown under the folder title. Empty input is stored as
  // null so "no description" is one value, not two.
  description: z
    .string()
    .max(200, 'Description must be 200 characters or fewer')
    .nullable()
    .optional(),
});

export type FolderFormValues = z.infer<typeof folderFormSchema>;

export const promptFormSchema = z.object({
  name: z.string().min(1, 'Name is required').max(100, 'Name must be 100 characters or fewer'),
  content: z.string(),
  // Optional direct-expansion trigger. Empty = menu-only. A bare token — the
  // prompt trigger (""") is prepended by the extension, so no prefix here (that
  // would conflate it with the snippet trigger).
  shortcut: z
    .union([
      z.literal(''),
      z
        .string()
        .max(60, 'Shortcut must be 60 characters or fewer')
        .regex(
          /^[a-zA-Z0-9_-]+$/,
          'Letters, numbers, hyphens, and underscores only',
        ),
    ])
    .optional(),
  // No `type`: Strategy carries one-shot and few-shot, so the editor no longer
  // writes the column and a new prompt keeps its database default.
  strategy_type: z.enum(['CoT', 'ToT', 'Few-shot', 'One-shot', 'RAG', 'Agentic']).nullable(),
  thinking_mode: z.enum(['fast', 'balanced', 'deep']).nullable(),
  preferred_model: z.enum(['claude-opus-4-7', 'claude-sonnet-4-6', 'claude-haiku-4-5']).nullable(),
  complexity_level: z.enum(['simple', 'medium', 'complex']).nullable(),
  intent_category: z.enum(['Writing', 'Coding', 'Support', 'SEO', 'Analysis', 'Planning', 'Research', 'Teaching']).nullable(),
  output_type: z.enum(['JSON', 'Markdown', 'SOP', 'Plain']).nullable(),
  blocks: z.array(promptBlockSchema).nullable(),
  // "Ask User Questions": when true, content already ends with the instruction;
  // the flag is what the editor reads back to show the toggle.
  ask_user_questions: z.boolean(),
  // Temperature (lib/promptTemperature.ts): content already carries its
  // sentence; the number is what the editor reads back. Optional, so a caller
  // that does not set it leaves the prompt's value alone.
  temperature: z.number().min(0).max(2).nullable().optional(),
  // One short note on when and how to use the prompt. Null = none. Optional, so
  // a caller that does not set it leaves the prompt's note alone
  // (save_prompt_with_version).
  usage_description: z
    .string()
    .max(200, 'The note must be 200 characters or fewer')
    .nullable()
    .optional(),
  // Folder ids are TEXT (legacy + org folders), not necessarily UUIDs.
  folder_id: z.string().nullable(),
});

export type PromptFormValues = z.infer<typeof promptFormSchema>;
