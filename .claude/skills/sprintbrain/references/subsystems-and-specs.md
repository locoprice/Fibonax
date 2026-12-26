# Fibonax subsystem specs

Read only the section for the subsystem you are touching. These notes add to root `CLAUDE.md` and never replace it: it wins any conflict, and the rules it already holds are named here, not repeated. The code is the final word, so check a name before relying on it.

1. [Formula Engine](#1-formula-engine)
2. [Fill-Form](#2-fill-form)
3. [Mobile inline blocks](#3-mobile-inline-blocks)
4. [Brains (Memory)](#4-brains-memory)
5. [Teams and Permissions](#5-teams-and-permissions)

---

## 1. Formula Engine

`extension/formula-engine.js`: a standalone module with no Chrome API calls. The extension and the dashboard's live preview load it. The phone cannot, so it keeps its own parser (see section 3).

- **Syntax.** The comment at the top of the file is the full, current list of tokens. The main ones are `{{= EXPRESSION }}` (and the legacy `{= EXPRESSION}`), `{var: NAME = EXPRESSION}`, `{formtext:}`, `{formdate:}`, `{formmenu:}`, `{time:}`, `{if:}`…`{endif}`, `{greeting}` and `{button}`. Add a new token to that comment too.
- **A formula that cannot be worked out prints nothing.** An unreadable value, a division by zero or a syntax error resolves to empty text, never to "Infinity" or the raw formula. A `{var:}` that fails is saved as 0. A `{{NAME}}` with no value stays as written.
- **Never break a snippet.** An evaluation error must not stop the rest of the text from rendering.
- **No `eval()` or `Function()` on user text.** Expressions go through the engine's own evaluator.
- **Quantities:** see Industry-Neutral in `CLAUDE.md`.
- **Reaching every surface:** see Authoring and Expansion Parity in `CLAUDE.md`.

Gates: `check-snippets.js`, `check-expansion.js`, `check-lang-variants.js`.

---

## 2. Fill-Form

`extension/shared/fill-form.js` decides what a fill form is. `extension/shared/fill-form-ui.js` holds the shared windows and markup. The surfaces that draw it are listed in Authoring and Expansion Parity in `CLAUDE.md`. Do not add field logic to one surface.

**Unfinished text check.** Before a snippet is inserted, copied or shared, `unfinished(text, fields)` looks for gaps: brackets, `XXX` or `___`, `TBD` notes, "insert here" phrases, field names and empty boxes. It uses rules only, on the device.

- When it finds something, `SBFillFormUI.unfinishedDialog()` opens. It offers a way to fix it, a way to go on anyway, and "don't warn me about this snippet again".
- That last choice is saved as `snippets.check_unfinished` and read through `checksUnfinished`.
- Snippets only. Prompts and Brains go to an AI, where brackets are often meant.
- On the phone the window has no Edit button. Copy raw in the popup is never checked.
- Gates: `check-unfinished.js`, and `check-unfinished-browser.cjs` in a real page.

**Fill from a link.** `link=after:LABEL` or `link=before:WORD|WORDS` on a field says where its value sits on a web page.

- The engine parses the rule (`sbParseLinkRule`). `fill-form.js` decides the rest (`readFromPage`, `linkUrl`, `LINK_TEXT`).
- The `read-link` server function only fetches the page and returns its text.
- A surface draws the Link box only when the form is `linkable`.
- In the editor, `app/src/lib/linkFieldName.ts` names the new field after the word on the page.

**Show or hide rules.** The checks and their wording live in `RULE_OPERATORS` in `app/src/lib/conditionRule.ts`, and `summarizeRule` reads a rule back as one sentence. Both write and read the `{if:}` token; the engine does not know about them.

Gates: `check-fill-form.js`, `sync-fill-form.js --check`, `sync-fill-form-ui.js --check`.

---

## 3. Mobile inline blocks

`app/public/mobile/index.html` is one file and cannot load `extension/`. Shared code reaches it as generated copies between `BEGIN` and `END` markers. Never edit inside a block: change the source file, then run its script.

| Source in `extension/shared/` | Script in `scripts/` | Marker |
|---|---|---|
| `asset-search.js` | `sync-asset-search.js` | `SB_ASSET_SEARCH` |
| `recents.js`, `command-palette.js`, `command-palette.css` | `sync-command-palette.js` | `SB_COMMAND_PALETTE` |
| `fill-form.js` | `sync-fill-form.js` | `SB_FILL_FORM` |
| `fill-form-ui.js`, `fill-form-ui.css` | `sync-fill-form-ui.js` | `SB_FILL_FORM_UI` |
| `focus-timer.js`, `focus-carousel.js` | `sync-focus-timer.js` | `SB_FOCUS_TIMER` |
| `interactive-steps.js` | `check-interactive-steps.js --write` | `SB_INTERACTIVE_STEPS` |
| `memory-chunk.js` | `sync-memory-chunk.js` | `SB_MEMORY_CHUNK` |
| `memory-pack.js` | `sync-memory-pack.js` | `SB_MEMORY_PACK` |
| `my-details.js` | `sync-my-details.js` | `SB_MY_DETAILS` |
| `season.js` | `sync-season.js` | `SB_SEASON` |
| `snippet-stats.js` | `sync-snippet-stats.js` | `SB_SNIPPET_STATS` |
| `token-use.js` | `sync-token-use.js` | `SB_TOKEN_USE` |
| `tooltip.js` | `sync-tooltip.js` | `SB_TOOLTIP` |
| `usage-analytics.js` | `sync-usage-analytics.js` | `SB_USAGE_ANALYTICS` |

Each `sync-*.js` script takes `--check`. For Interactive Steps, run `check-interactive-steps.js` without `--write`.

- **The phone's own parser.** It is handed to the fill-form module as `window.SBFillFormEngine`, under the names the module expects. Buttons and `{{placeholder}}` tokens are stubs there. An engine change that alters output is ported by hand; `check-snippets.js` compares the two.
- **Placing a new block.** Anchor it on another block's `END` marker, never on the first `<script>` in the file. That one sits inside a generated block, so the next sync would swallow the new code. After changing a script, run all of them twice and confirm the second run changes nothing.
- **Line endings.** See the end of the Mobile section in `CLAUDE.md`.

What the phone does and does not carry: see Mobile in `CLAUDE.md`.

---

## 4. Brains (Memory)

People read "Brain"; the code says `memory`. How Brains work on the phone, how a capture is cut and named, and how a prompt carries a Brain are described under Mobile in `CLAUDE.md`. What follows is not.

- **One search over everything.** The view `app.knowledge_index` shows snippets, Brain items and prompts in one shape. It stores and copies nothing. `knowledge_search` returns prompts only when `p_kinds` asks for them.
- **`security_invoker = true` on that view must stay.** Without it the view runs with its owner's rights and shows every caller everyone's rows. With it, each source table's own access rules apply. Never change it without testing as real, separate accounts.
- **Two copies of the pack.** `extension/shared/memory-pack.js` and `app/src/lib/memory/engine.ts` must agree. Gate: `check-memory-parity.js`.
- **Which Brain a capture is offered.** `suggestBrain` needs at least two Brains to choose from. It reads names, descriptions and summaries, never the items' text, and wants two shared words, or one from a name or description. The last Brain used is kept under `sb_capture_brain`: `chrome.storage.local` in the extension, `localStorage` on the phone. Gate: `check-memory-chunk.js`.
- **Uploaded files** are named by the dashboard, in `app/src/lib/documentImport.ts`.

More: `docs/MEMORY_ARCHITECTURE_REVIEW.md`, `docs/MEMORY_002_PLAN.md`.

---

## 5. Teams and Permissions

- **Several teams per account.** The database caps it at 10, as a limit against abuse. `orgStore` remembers the team last used and falls back to another one when that team is gone.
- **The folder is the permission boundary.** Snippets and prompts in a shared folder take its access. Brains are personal and are not shared through folders.
- **Three levels:** View, Edit and Owner. A whole team can get View or Edit; a person can also get Owner.
- **Who can change sharing:** whoever has Owner access to the folder. That is the person who created it, a team admin, or someone given Owner. The database decides it (`app.folder_level`, `app.can_read_folder`, `app.can_write_folder`); the interface only reflects it.
- **Invitations:** a manager can invite members and managers. Only an admin can invite an admin.
- **Pins** are saved in the database, so they are the same on every surface. Never keep them in local storage.

Test any access rule as real, separate accounts, not only as the owner. More: `docs/ENTERPRISE_ARCHITECTURE.md`.
