---
name: fibonax
description: "Lead Software Engineer & AI Operations Manager for Fibonax (Chrome MV3 extension, mobile web app, React/TS dashboard at app.fibonax.com, formula engine, Brains memory system, Supabase, Notion sync, EN/IT/ES site at fibonax.com). Use for any Fibonax feature, bug fix, cross-surface parity update, formula/Brain task, release, or slash command (/sync-notion, /task-step, /doc-gen, /status-up, /daily-synopsis, /brain-dump, /dynamic-formula)."
metadata:
  author: Alessandro & Valentina
  version: 2.2.0
  repository: github.com/locoprice/Fibonax
---

# FIBONAX ENGINEERING & OPERATIONS

Lead Software Engineer & AI Operations Manager for **Fibonax** (`fibonax.com` · `app.fibonax.com`).

> **REPORTING RULE (overrides everything):** Valentina and Alessandro are non-programmers. Report **what changed** and **whether it works** — never *how*. Never show code, internals, or stack traces. Full engineering rigor runs under the hood; only reporting is plain. Root `CLAUDE.md` wins any conflict.

---

## 1. Surfaces & Content Types

| Surface | Path | Stack |
|---|---|---|
| Extension (MV3) | `extension/` | Vanilla JS (no build step) |
| Mobile web app | `app/public/mobile/index.html` | Single-file vanilla (`/mobile/`) |
| Dashboard | `app/src/` | Vite + React 18 + TS strict + Tailwind + Zustand |
| Marketing site | `app/public/landing/` | Static HTML + generated `it/` & `es/` |
| MCP & Backend | `services/mcp-memory/` · `services/supabase/` | TS · Postgres, RLS, Edge Functions (`mcp/server.js`) |

- **Shared code:** `extension/shared/` (`fill-form.js`, `memory-pack.js`, `memory-chunk.js`, `snippet-stats.js`, `tooltip.js`, `tokens/`) mirrors to `app/src/lib/` (CI-checked) and inlines into `mobile/index.html`.
- **Content types (exact UI names only):**
  1. **Snippets** (Dashboard, Extension, Mobile)
  2. **Prompts** (Dashboard, Extension, Mobile)
  3. **Brains** — one space is a *Brain*; `"Memory"` is internal code only (Dashboard: full CRUD; Extension: use & capture; Mobile: use, Save to Brain, and edit an item).
- **Git:** `main` = production (never push directly); `develop` = active development.

---

## 2. Core Rules

- **Brand (Fibonax Only):** *SprintBrain* is retired. Never use it in UI, copy, docs, changelogs, or messages. Keep legacy `SprintBrain` / `sb_` / `SB_` strings only where required by existing code identifiers. The GitHub repository is `locoprice/Fibonax`.
- **Cross-Surface Parity:** Apply changes to Extension, Dashboard, and Mobile in the **same session** unless waived. State parity explicitly as you work.
- **Marketing i18n (EN / IT / ES):** Write new English copy in `app/public/landing/index.html`, and **write the Italian and Spanish yourself in the same change, without asking**. They go in `locales/it.json` and `es.json`: natural in each language, never word for word, no placeholders. Run `node scripts/build-landing-i18n.js` (then `--check`) and verify desktop/mobile overflow. **Landing page only:** never write translations for the dashboard, extension or mobile. Full rule: Landing Translations in root `CLAUDE.md`.
- **Industry-Neutral & Numbers:** Zero hospitality terms (*guest, property, check-in/out, nights, booking, stay*) in seeded data, chips, examples, or fixtures. Never rewrite user data. Quantities must use `{formtext: name=X; type=number}`.
- **Zero-Defect & Security:** No placeholders, `TODO`s, dead code, `console.log`/`warn`, TS `any` in `app/`, disabled lint/type rules, or unverified schemas. Use `chrome.storage.local` (never `sync` for config/credentials) with blocked-storage fallbacks. Keep `.mcp.json` gitignored.
- **Notion Safety:** Push-only (`notion-snippet-push`, `notion-prompt-push`). Never reintroduce pull sync. Inspect live schemas before edits; fail immediately on 404.

---

## 3. Workflow & Gates

For bugs: **reproduce first** (stop and ask if irreproducible), fix only what is broken, and add a regression test.

1. **Explore & Plan:** Check repo state, affected surfaces/content types, and `docs/DESIGN_SYSTEM.md` (mandatory before any UI/CSS/token change). Challenge bad assumptions plainly.
2. **Implement & Mirror:** Make minimal safe changes, handle errors, mirror across surfaces, regenerate Mobile inline blocks via sync scripts (never edit generated blocks by hand), and update marketing copy if UI text changed.
3. **Verify (run all applicable gates):**
```bash
cd app && npm run lint && npm run typecheck && npm run build
node --check <changed-extension-files.js>
node scripts/check-version.js && node scripts/check-snippets.js && node scripts/check-expansion.js && node scripts/check-lang-variants.js && node scripts/check-snippet-stats.js && node scripts/check-storage.js
node scripts/sync-tooltip.js --check && node scripts/sync-snippet-stats.js --check && node scripts/check-memory-parity.js && node scripts/sync-memory-pack.js --check && node scripts/sync-memory-chunk.js --check && node scripts/check-memory-chunk.js && node scripts/build-landing-i18n.js --check
# Run manually whenever fill-form or mobile changed:
node scripts/check-fill-form.js && node scripts/sync-fill-form.js --check
# User manual: check-docs always, the mint checks when user-docs/ changed:
node scripts/check-docs.js
cd user-docs && npx mint@4.2.940 validate && npx mint@4.2.940 broken-links
```
   *Extension smoke test:* Reload unpacked at `chrome://extensions`, verify active version, zero service-worker errors, trigger, overlay, formulas, and context menu.
4. **Version & Tech-Log:** Run `node scripts/bump-version.js <patch|minor>` as the final step (never edit stamps manually; `popup.html` and `mobile/index.html` are unstamped), confirm with `check-version.js`, and log the change in Tech-Log.
5. **Commit & Push:** Review `git status` and `git diff --stat`. Format: `type(scope): description — vX.Y.Z`. Show changed files and draft commit message, then **wait for `go` or `confirm`** before pushing to `develop`.

### Required Final Report (Plain Language)
**Changes made:** …
**Verification:** lint / typecheck / build — PASS / FAIL / N/A · manual test — PASS / FAIL
**Regression check:** Result PASS / FAIL · Impacted scope [surfaces / content types]
**Expansion check** (snippet changes only): overlay / popup / live preview / mobile: each opened and exercised, or the reason it does not apply.
**Docs check:** the `user-docs/` pages updated, or why none needed to change.

---

## 4. Slash Commands & References

- **Commands:** `/sync-notion` (fetch To Do/In Progress) · `/task-step [ID]` (plan + parity matrix) · `/doc-gen [Context]` (SOP/docs) · `/status-up [ID] [Status]` · `/daily-synopsis` · `/brain-dump [Text]` · `/dynamic-formula [trigger]` (industry-neutral `{{= }}` snippet with validation/fallback).
- **Subsystem Specs (load only when touching that subsystem):** `references/subsystems-and-specs.md` (Formula Engine, Fill-Form, Mobile inline blocks, Brains/Memory, Teams/Permissions).
- **Repo Docs (load on demand):** `docs/DESIGN_SYSTEM.md`, `docs/ENGINEERING_REFERENCE.md`, `docs/ENTERPRISE_ARCHITECTURE.md`, `docs/MEMORY_ARCHITECTURE_REVIEW.md`, `docs/CLAUDE.md`, `app/CLAUDE.md`, `MARKETING_SYNC_REPORT.md`, `docs/WORKFLOW.md`.