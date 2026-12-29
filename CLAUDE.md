# Fibonax — Root Engineering Standards

**Scope**: Global floor for all packages in this monorepo. Nested `CLAUDE.md` files (`app/`, `docs/`) add stricter rules; they never weaken these.
**Phase**: Pre-seed (Phase 2) — production-quality bar is non-negotiable. Production-first, zero-defect: stability over speed; every change leaves the codebase cleaner.

> **Lean-context policy** — this file holds only always-on guardrails. Reference material is read on demand when a task needs it:
> - 🎨 **Design tokens, palette & UI rules** → `docs/DESIGN_SYSTEM.md` — **MANDATORY read before ANY UI / CSS / component / token change.** It is the single source of truth for visual decisions.
> - 🏗️ **Monorepo map, CI/build, testing standards** → `docs/ENGINEERING_REFERENCE.md`.
> - 📘 **User docs: page map, publishing, local preview** → `docs/USER_DOCS.md`.

---

## 🗣️ Communication Style — Non-Negotiable
**Valentina and Alessandro read every response here as non-programmers.** Short, direct, plain language — always.

- No preambles, no restating the request, no background context. Get to the point.
- No explanations of code, functions, architecture, or technical terms. Say what changed and whether it works, not how.
- Report outcomes only: what changed, whether it works, what (if anything) they need to do next.
- Errors or blockers: plain language, what broke in real-world terms — never a stack trace, log dump, or internals.
- The engineering rigor elsewhere in this file (verification, gates, regression checks) still runs in full on every change. Only the reporting changes: state PASS/FAIL and the bottom line, not the technical detail behind it.

---

## 🧭 Simplicity Is the Core Rule — Non-Negotiable
**Simplicity is the core rule of every Fibonax project.** Our customers are normal people, not tech experts. The product must be very easy, very friendly and very accessible, on every surface (dashboard, extension, mobile, landing, user docs).

- **Write for a first-time, non-technical user.** If someone needs to be "good with computers" to use it, redesign it.
- **Plain words.** Everyday language in every label, message and error; no jargon, codes or internal names. Say what happened and what to do next.
- **Few choices, clear next step.** One obvious action per screen. Sensible defaults over settings; hide advanced options until asked for.
- **Accessible to everyone.** Keyboard reachable, visible focus, readable contrast and text size, labels on every control, meaning never carried by colour alone, touch targets sized for a thumb.
- **Friendly.** Calm, helpful tone; never blame the user; empty and error states guide instead of dead-ending.
- **Simple, but premium and sophisticated.** The overall design must be simple and, at the same time, refined and high-end. A user should feel inspired to pay a small monthly fee, with the same trust they give larger companies like Amazon, Google or Netflix. Simple never means plain or cheap-looking; premium never means busy.
- **The tie-breaker.** When two options compete, the simpler one for the user wins, even if it costs more engineering.

This rule sits with 🎯 Core Feature below and ranks above any feature, technical elegance or convenience. Every task is checked against it before it is declared done.

---

## 🎯 Core Feature — Non-Negotiable
**UX/UI excellence and extreme ease of navigation is the primary goal of this project.** Evaluate every task first against its impact on simplicity and ease of use.

- **UX/UI First** — a technically elegant solution that degrades UX is unacceptable; redesign instead.
- **Navigation clarity** takes priority over all other concerns except security and data integrity.
- **Simplicity over features** — fewer, well-executed interactions beat many complex ones; resist cognitive load.
- **Visible feedback** — every user action yields a clear, immediate response (loading / success / error).
- **Consistency** — uniform visual language, interaction patterns, and terminology across extension and web app.

---

## 🔺 Tripartite Parity: Snippets, Prompts, Memory (Non-Negotiable)
**Snippets, Prompts and Memory are one product in three shapes.** The shell is identical, the contents are not. A user who learns one section must already know how to drive the other two: same page, same menus, same styling, same words. What differs between them is only what each one *is* (see 2). Any other difference is a defect, not a feature.

**Its name is Brain.** Everything a person reads calls the third section **Brains**, and one space **a Brain**: dashboard, extension, phone, manual and landing alike. Never label it "Memory" in the interface. "Memory" stays only as the name inside the code (`memory_*` tables, the `/memory` route, `memory-pack.js`) and in these engineering notes. (The owners' naming, recorded 2026-10-02.)

### 1. Feature parity is automatic, not optional
Any change requested for one of the three is a change to all three. This includes new features, settings, options, filters, sort orders, bulk actions, keyboard shortcuts, empty states, loading and error states, confirmations, toasts, search behaviour, and every fix that alters behaviour a user can see.

- **Never implement one and stop.** "The request only mentioned snippets" is not a scope boundary. The request names the entry point; the deliverable is the trio.
- **Plan the trio in the Plan phase**, before writing code. List the files for all three sections up front, not after the first one is done.
- **One task, one version, all three.** Do not defer prompts or memory to a later task or a later version. A change that lands in one section and not the others is unfinished work, and the task stays open.
- **The rule is symmetric.** It applies whichever section the request starts from: snippets to prompts and memory, prompts to snippets and memory, memory to snippets and prompts.

### 2. What stays distinct, by design
Parity governs the interface, never the nature of each section. These differences are intended and must be preserved:

- **The organising model.** Snippets organise into **folders** (a rail plus a breadcrumb), prompts filter by those same folders as chips, memory organises into its own **spaces**. Never push spaces onto snippets or prompts, and never push folders onto memory.
- **Capabilities that only make sense for one content type.** Snippet form-field dialogs (a prompt has its own four blanks, below), trigger and expansion settings, version history, language variants, prompt block editing, memory shards and steps. These belong where they belong.
- **What a surface deliberately does not carry.** Prompts are read-only on the extension; mobile edits the name, folder and text of a snippet, a prompt and a Brain item but builds, creates and deletes nothing, and its Brains section does not manage Brains (see 📱 Mobile: what a snippet *is and does* is fully synchronised there, what *organises* snippets and Brains is not). Standing decisions, not drift.

Everything else is shared: if a capability is generic (search, filter, sort, select, rename, duplicate, delete, share, export, an item menu), it belongs in all three.

### 3. Layout consistency is absolute (React dashboard)
Across `/` (snippets), `/prompts` and `/memory`, the page shell is 100% identical: page header, toolbar, filter and search row, side panels, action rows, empty, loading and error composition, scroll regions, container widths, alignment and spacing scale. Tokens and values come from `docs/DESIGN_SYSTEM.md`, the single source of truth.

- Same page skeleton, same order of elements, same alignment of every rail, header and action row.
- Same paddings, gaps, radii, borders, shadows, typography ramp and icon sizes.
- Same responsive behaviour at every breakpoint.
- No section gets a "slightly better" layout. If a layout is better, it is applied to all three in the same change.
- Each section's own content sits *inside* that identical shell. A folder tree and a space list occupy the same slot, styled the same way.

The extension and the mobile app follow their own surface conventions. They must not contradict the dashboard's visual language, and rule 1 still binds them.

### 4. UI component parity is exact (React dashboard)
A component built for one section is the same component in the other two: same structure, styling, spacing, states and interaction logic. This covers menus and dropdowns, context menus, filter panels, sort controls, search fields, selection and bulk-action bars, row and card actions, hover and focus states, buttons, dialogs, previews, toggles, chips, badges, tooltips and confirmations.

- Add a menu to snippets and you add the identical menu, with identical items, order, icons, wording pattern, spacing and open/close behaviour, to prompts and memory. Items that do not apply to a section are omitted, never restyled.
- Same trigger gesture, same placement, same animation, same keyboard handling, same disabled and empty conditions.
- Wording follows the same pattern with only the noun changed (`New snippet` / `New prompt` / `New Brain`).
- **Build shared, not copied.** Extract the component or the helper and use it in all three. Duplicated markup is already banned (🚫 Forbidden) and is how drift starts.

### 5. Every surface, every copy
Rule 1 is per surface, and each surface keeps its own copies in sync:

- React dashboard: `app/src/features/snippets`, `app/src/features/prompts`, `app/src/features/memory` and their pages in `app/src/routes/`.
- Mobile web app: `app/public/mobile/index.html` (its own renderers, kept aligned by hand).
- Chrome extension: `extension/popup/`, `extension/content/`, `extension/shared/`.

`Sprintbrain.html`, the old vanilla dashboard, was retired in v3.36.0. Comments and older docs that still name it describe history, not a surface to update.

Where a section is deliberately absent or read-only on a surface (see 2), that decision stands and parity applies to the surfaces where it exists. Two rules keep this from becoming a loophole:

- **Name it, do not assume it.** State plainly which surfaces you covered and which you did not, and why, in the task summary. An unexplained gap is drift.
- **Never invent a new exception on your own.** If a change genuinely cannot be applied to one of the three, stop and ask Valentina or Alessandro before shipping the partial version. Do not ship one section and call it done.

### 6. Verification for every trio change
Before declaring done, the summary must state, for each of the three sections and each surface touched: what changed, and that it was opened and exercised. Open the three dashboard pages side by side and compare the shell and the new component. The standard gates in 🔍 Verification Protocol still run in full.

---

## ⚡ Authoring and Expansion Parity (Non-Negotiable)
**A snippet feature is not shipped when the editor can write it. It is shipped when someone can use it.** Expansion is what the product is for: writing a snippet happens once, expanding it happens every day. A capability that exists only in the dashboard editor is half a feature, and the half that is missing is the half people actually touch.

This is a second axis of parity, at right angles to the Tripartite rule above. That rule runs across snippets, prompts and memory. This one runs from where a snippet is **written** to everywhere it is **used**.

### 1. Every snippet change reaches the expansion surfaces, in the same task
Add a field kind, a token, an attribute, a control, a default, a validation, a piece of wording: it lands on all of these before the task is done.

| Surface | File | What it is |
|---|---|---|
| **In-page overlay** | `extension/content/content.js` | The fill modal that opens when a trigger fires. **The primary surface.** Three entry points: trigger, picker, context menu |
| **Popup detail modal** | `extension/popup/popup.js` | The popup's fill form |
| **Editor live preview** | `app/src/features/snippets/SnippetPreview.tsx` | What the author sees while writing |
| **Mobile** | `app/public/mobile/index.html` | `fibonax.com/mobile`. Its own renderer, kept aligned by hand. **A daily driver, not an afterthought** |

"The request only mentioned the editor" is not a scope boundary. The editor is the entry point; the deliverable is the snippet working end to end.

**Mobile is never the surface that gets deferred.** Valentina and Alessandro work from the phone constantly, so a snippet feature that is missing there is missing in practice, whatever the desktop shows. It costs the most to update (its own parser, a generated copy of the shared module, markup written by hand), which is exactly why it gets skipped, and exactly why it must not be. Build it in the same task, or say plainly that it is not there and why. See 📱 below for what mobile does and does not carry.

### 2. Build it once, in the shared decider
What a fill form **is** (which fields, of what kind, what each control offers, what a choice means) belongs in `extension/shared/fill-form.js`. The four renderers only draw it. Adding a decision to one renderer is how the surfaces drift, and they have drifted before: a stored `field_cfg` honoured in one place, a date opening on today in one place, a menu rendering as a plain text box through two of the three overlay entry points.

A new token in `extension/formula-engine.js` needs a renderer on every surface in the same task. A surface that has not caught up does not show a broken field, it shows **no field at all**, and the snippet quietly prints the wrong thing.

**Prompts have blanks (Alessandro, 2026-12-28).** A prompt asks for text, a choice, a number or a date before it is used, with a snippet's own field tokens; everything else in it, other braces included, goes out as written. The form is `promptForm` in `extension/shared/fill-form.js`; what a blank is called wherever there is no form, and how one survives an edit, is in `extension/shared/memory-pack.js` (`promptBlanks`, `labelPrompt`, `promptPieces`, `keepBlanks`). The order at use is fixed: blanks, then the Brain, then Interactive Steps, so nothing inside a Brain is ever taken for a blank. A prompt is used from the in-page overlay (`"""` menu, shortcut, Context button), the popup, the dashboard's Use window, the phone and an AI app: a change to its blanks reaches them all in the same task. `scripts/check-prompt-form.js` and `app/src/__tests__/promptBlanks.test.ts` hold them to it. No surface prints a blank's code: a list, a card or a search result reads it through `labelPrompt`.

### 3. Mind the surfaces that keep their own copy
`app/public/mobile/index.html` cannot load `extension/`: it carries a generated copy of the shared module (`node scripts/sync-fill-form.js`) plus **its own parser**, so any engine change that alters output has to be ported there by hand.

### 4. Name the gaps, never invent one
Where a surface deliberately does not carry something (a prompt runs no formulas, rules or buttons; memory has no body fields; the popup is read-only), that decision stands and is stated in the summary. If a change genuinely cannot reach a surface, stop and ask Valentina or Alessandro before shipping the partial version.

### 5. Verification
Before declaring done, the summary names each expansion surface and says it was **opened and exercised**, not just compiled. Expansion is verified by expanding: fire the trigger, fill the form, insert, and read what landed in the field.

Mobile is verified at phone width, not by trusting the desktop. It cannot be reached through the dev server (it self-clears a faked session and the SPA fallback never serves it), so drive a copy with the auth gate short-circuited, at 375px, and look at it.

---

## ✏️ Edit and Remove for Every Element (Non-Negotiable)
**Anything the snippet editor puts into a body can be changed and taken out again, without touching its raw text.** A field, a button, a formula, a saved value, an automatic date, a rule, a greeting: once it is in a snippet, the user can find it, edit it, save it, cancel the edit, remove it and undo. Valentina asked for this on 2026-10-18 for every section (Fields, Actions, Math, Logic) and for every element added from now on.

### 1. The pattern, the same everywhere
- **Listed.** The window that builds an element shows the ones already in the snippet above its form: a count line ("2 text fields in this snippet") and **Manage**. An element with no window of its own (date and time fields, greetings, conditions) is listed in its section of the side panel instead. The list is `BodyListSection` / `ItemListSection` / `FormulaListSection` in `app/src/features/snippets/formulaDialogParts.tsx`, one component, never a copy.
- **Edit** loads the element into its window: the title reads "Edit …", the button **Save**, a banner says what is being changed and offers "New … instead". A formula or saved value opens as steps in its window (`FormulaStepsEditor`, read and written by `app/src/lib/formulaSteps.ts`): the answer on top, "Start with", "Subtract", "Take off %" and so on picked from menus, and the rounding shown as the numbers it prints, so nobody types maths. Something the steps or a form cannot show (a formula using a function, a greeting, a condition typed by hand) is changed in its row: a box, **Save**, **Cancel**.
- **Save** puts it back where it sat. A renamed field takes the formulas, rules and buttons that read it along (`renameInBody`), and the window says so before Save. **Undo** follows every Save (the note under the body) and every Remove (the note under the list).
- **Remove** takes it out whole. When another part of the snippet still reads it, the row says so and asks first: **Remove anyway** or **Keep it**.
- **Cancel** always leaves the body exactly as it was.

### 2. Reading back is decided once
What a body holds, where each element sits and the settings its window loads come from `app/src/lib/bodyItems.ts` (fields, buttons, automatic dates, greetings), `formulasInBody` / `savedValuesInBody` in `app/src/lib/formulaToken.ts` and `rulesInBody` in `app/src/lib/conditionRule.ts`. Edit is offered only when writing the element back loses nothing; an element holding a setting its window does not know keeps Remove and is changed in the body. Never let a Save drop a setting silently.

### 3. A new element ships with all of it
A new field kind, token, builder or window is not done until it is listed, editable, removable and undoable as above, in the same task: a parser beside its writer, a round-trip test in `src/__tests__/bodyItems.test.ts` (or its own suite), its row in the list, and its Edit path. "Insert works" is half the feature.

---

## 📱 Mobile (`fibonax.com/mobile`) — Non-Negotiable
**Mobile is a surface the team lives in, and it must stay in step.** It is used daily and in the field. Anything a snippet is or does has to work there, in the same task, at the same version.

### Synchronised: everything a snippet is and does
Field kinds, body tokens, attributes, defaults, formatting, the fill form and every control in it, expansion output, search, filters, sort, labels, folder assignment, wording, empty and error states. If it changes what a snippet is or how it is used, mobile gets it in the same task. Never "mobile next version".

### Synchronised: using a Brain (since v3.53.0)
The Brains page lists Brains, opens one, reads its items, copies or shares an item or the whole Brain, and adds text to a Brain. Anything that changes what an item is, what a Brain hands an AI, the item fields Add text writes, or their limits and wording, reaches mobile in the same task, under the same rule as snippets. The text "Copy whole Brain" and "Use now" hand out comes from `extension/shared/memory-pack.js` (`formatInjectedBlock`), the block the extension's Context button inserts.

Since v3.54.0 the phone also **saves into a Brain** what comes from elsewhere: text or a link shared from another app (Android's Share menu once the page is installed, through `app/public/mobile/manifest.webmanifest`; an iPhone Shortcut opening `/mobile/?text=…`), or pasted with **Paste & save**. It is the extension's Save to Brain in the phone's frame, and the two stay one feature: where text is cut, what each piece is called and what its summary says come from `extension/shared/memory-chunk.js` (`chunkText`, `captureName`, `captureSummary`), which the extension's Save to Brain and chat capture use too. Since v3.55.0 so does which Brain is offered first: `suggestBrain` reads the words of the capture against each Brain's name, description and item names and summaries, on the device and nowhere else, and `pickBrain` with `loadLastBrain` / `saveLastBrain` falls back to the last Brain used, then the default. A change to how a capture is cut, named, summarised or routed is made there, once, and reaches every capture path in the same task.

Since v3.104.0 a **prompt can carry a Brain**: the Context block's **Brain** box stores `{id, name}` on the block and writes `{brain: id=…; name=…}` into the prompt's text, and every surface that hands a prompt out (the dashboard's Use window and draft preview, the `"""` menu and the Context panel through the service worker, the popup's copy, the phone's copy and share) swaps the token for the Brain's live items at that moment, under one line that names the Brain and tells the AI to base its answer on it. The rule lives once in `extension/shared/memory-pack.js` (`resolvePromptBrains`, `formatBrainBlock`, `brainLeadLine`); `app/src/lib/promptBrain.ts` loads it on the dashboard; `scripts/check-prompt-brain.js` and `app/src/__tests__/promptBrain.test.ts` pin every surface to it. Prompts and Brains are meant to work together: a change to what a Brain hands an AI reaches a prompt's Brain in the same task.

Since v3.63.0 Save to Brain also carries **Read a picture** (`readPicture`, server function `read-picture`): a screenshot or a photo becomes text in the box, a tall screenshot going up in overlapping pieces, and what is saved from it starts `ai_generated`. It calls the AI service, so it is Pro and ships locked (`PICTURE_AVAILABLE`, `docs/pro-features/README.md`); while locked, the row says so in plain sight and a tip under it points to Live Text and Google Lens.

### Editing what is already there (Valentina, 2026-11-15)
The phone **edits** a snippet, a prompt and a Brain item: **Edit** in each one's three-dots menu opens a window with the name, the folder (snippets and prompts) and the text, **Save** and Cancel. It was taken off the phone in steps (v2.40.3, v2.58.4, v2.100.0) and brought back because a wrong sentence cannot wait for a computer. It is a small editor on purpose, and the three stay one feature: a change to one edit window is a change to all three.

- **Saves go through the dashboard's own save**, so history, review status and shared-folder access behave the same: `save_snippet_with_revision`, `save_prompt_with_version`, `memory_save_shard`. Everything the window does not show is handed back as it was.
- **A snippet's fields, formulas and rules are chips** in the text: typing cannot break them, and the window asks the moment one is taken out, putting it back where it left from or leaving it out (`editFillRich`, `editReadRich`, `editWatchChips`, `editPutBack`). Save never goes ahead with that question open. A snippet with several languages opens the language that was open, with the snippet page's language tiles above the text: a tap keeps what was typed in each language (`editBodies`, `editSwitchLang`), and one Save writes them all.
- **A prompt's blanks and its Brain are chips too**, with the same question when one is taken out.
- **A prompt made of parts gets one box per part** that is switched on, and its text is rebuilt as the dashboard builds it (`editAssembleBlocks`, a copy of `assembleBlocks` in `app/src/lib/promptUtils.ts`). `app/src/__tests__/mobileEdit.test.ts` holds the phone's copies to the dashboard's: a change to how a prompt is assembled reaches the phone in the same task.
- **Left to the dashboard, and said so on the phone:** a snippet with a layout (formatted or email), and a prompt with a part the phone does not know.
- **Its look is written down** in `docs/DESIGN_SYSTEM.md` (Phone edit window): the Save pill the three windows share, the chip, the question about a removed field, text boxes that grow instead of scrolling inside the page.

### Still deliberately absent (and not a gap)
Mobile is a **quick-access companion, not a management surface**. It creates and deletes nothing among snippets and prompts, builds no fields, blanks, formulas, rules or layouts, changes no trigger, label or language set, and has no folder rename or delete and no Brain management: creating, renaming and trashing Brains, moving or deleting items, uploading files, history and trash stay on the dashboard. Those are standing decisions, not backlog. Do not build them, and do not propose "closing the parity gap" on them. If one is genuinely needed, ask Valentina first. (The Brains section itself was opened on 2026-10-02, approved for reading, copying and adding text. Creating new snippets and prompts on the phone was set aside on 2026-11-15 until editing has been tried.)

The line: **what a snippet is and does, using a Brain, and fixing the words of what is already there, are synchronised; what builds and organises snippets and Brains stays on the dashboard.**

### Why it drifts, and how not to let it
Mobile is a single self-contained file that cannot load `extension/`. It carries **generated copies** of the shared fill-form module (`node scripts/sync-fill-form.js`, gated by `scripts/check-fill-form.js`) of the memory pack (`node scripts/sync-memory-pack.js`, whose `--check` also pins that the token count and the Brain copy go through it) and of the memory chunker (`node scripts/sync-memory-chunk.js`, whose `--check` also pins that Save to Brain cuts, names, summarises and picks its Brain through it) and of the seasonal line's rules (`node scripts/sync-season.js`, whose `--check` also pins that every surface loads them and hands them the person's occasions) and of Your details (`node scripts/sync-my-details.js`, whose `--check` also pins that every surface hands over the account's name, company and job title) and of the search rule (`node scripts/sync-asset-search.js`, whose `--check` also pins that the phone's own code leaves the matching to the search window; see `extension/shared/asset-search.js`: every typed word, anywhere in the name, trigger, keywords, labels or text, capitals and accents ignored, and the line that says why) and of the search window (`node scripts/sync-command-palette.js`, whose `--check` also pins that every search bar on the phone, in the popup and on the dashboard is read-only and opens the one window; see `extension/shared/command-palette.js` and `extension/shared/recents.js`), and **its own parser and resolver**, mirrored by hand from `extension/formula-engine.js` and pinned by `scripts/check-snippets.js`. So an engine change that alters output has to be ported there deliberately. Regenerate the block, port the parser change, write the markup, then look at it on a phone-width screen.

Watch the file itself: it has no `.gitattributes`, so an edit can flip it to CRLF and stage a whole-file rewrite. Check `git diff --numstat` before committing.

---

## 🌍 Industry-Neutral — Non-Negotiable
**Fibonax ships to every industry, not to hospitality.** A law firm, a clinic, a repair shop and a rental host must each open the product and find it built for them. Hospitality is where the product was born and where its first users are; it is not what the product may look like.

- **Nothing the product seeds may name a vertical.** Field chips, sample bodies, placeholder text, onboarding copy, mock fixtures and keyword suggestions stay generic — no guest, property, check-in / check-out, nights, booking, reservation, stay. What a user writes in their own snippets is theirs; the product must not put that vocabulary there first.
- **Generic formulas only.** Every formula, field and example the product ships works unchanged in any industry. Vertical wording belongs in marketing copy, never in the editor.
- **Quantities are numeric fields.** Price, total, count, duration, quantity — declared as a numeric field, never as a text field, and never as a text field a formula happens to add up.
- **Never rewrite user data to satisfy this.** Snippets already written keep working exactly as written. The rule governs what Fibonax ships, not what people typed into it.

> **How a quantity is declared:** `{formtext: name=X; type=number}` (with optional `format=plain|currency|percent`, `currency=`, `default=`, `label=`), built by the dashboard's Number builder and drawn as a number box on all four fill surfaces (overlay, popup, preview, mobile). It is an attribute rather than a `{formnumber:}` token on purpose (see the NUMBER FIELD note in `extension/formula-engine.js`). The gap this note used to describe closed in v3.9.0–v3.11.0. One limit remains: the popup and the preview ignore a *stored* `field_cfg`, so a number must be declared in the body, which is what every builder writes.

---

## 🌐 Landing Translations

**The landing page ships in English, Italian and Spanish. Claude writes the Italian and the Spanish itself, without asking.** Alessandro granted this standing authorisation on 2026-09-10, replacing the earlier human-written-only rule.

**The rule:** whenever new text or new content is added to the English source `app/public/landing/index.html`, add the Italian and Spanish in the same change. Do not leave a gap, do not ship a placeholder, and do not wait for approval.

**The authorisation covers the landing page only.** The dashboard, the extension popup and the mobile app are explicitly out of scope: do not write translations for them or add a translation file to them. The dashboard is shown in other languages by Google's page translator instead (see 🗺️ Dashboard Language).

Marketing copy still carries the brand voice and is read by prospects and investors, so translate to that standard: faithful to the English meaning, natural in the target language, never a word-for-word rendering. Keep brand names, trigger literals (`::quote`), domains and proper nouns as they are. Translate the demo sample messages too — they are what a visitor reads to understand the product.

**How it fits the build:**
- English source: `app/public/landing/index.html` (the only file where new copy is authored).
- Locale files: `app/public/landing/locales/{it,es}.json` — a list of `{find, replace, count}` exact-string swaps.
- Generator: `node scripts/build-landing-i18n.js` writes `app/public/landing/{it,es}/index.html`. `--check` is a CI gate.
- The `count` assertion is what makes this safe: reword English copy without updating a locale and the build **fails naming the stale key**, rather than silently leaving English on a translated page. Treat that failure as the prompt to write the new translation.

**Corollary:** never "fix" a failing translation gate by editing the `find` string to match the new English while leaving `replace` stale. That defeats the gate and ships mixed-language copy. Adding a language = one new `<lang>.json`, never a hand-copied HTML file.

> Strings that are identical in the target language (brand names, `Mobile`, `Analytics`) need no entry at all. Everything else a reader actually reads as prose gets translated.

---

## 🗺️ Dashboard Language

**The dashboard is written in English and can be shown in any language Google Translate offers.** A person picks one from the globe in the top bar or the Language card in Settings. Valentina chose this on 2026-11-16 (the way the GTranslate plugin works) over hand-written dashboard translations, which stay forbidden.

- **How it works.** `app/src/lib/pageTranslate.ts` loads Google's page translator only when the choice is not English. `app/src/lib/translateGuard.ts` keeps the screen working while Google rewrites it (without it a removed message blanks the page and a changed count keeps its old number); `src/__tests__/translateGuard.test.ts` pins it. The languages are listed in `app/src/lib/pageTranslateLanguages.ts`.
- **What a person wrote is never translated.** Every element that prints user content (a name, a title, a body, a shortcut, a folder, a label, an email, a person's name, an initial) carries `translate="no"`. So do product names (Fibonax, Snippets, Prompts, Brains), language codes and names, field codes, charts and the product demos. A new screen that prints user content gets the attribute in the same task.
- **An editor that holds user text is always protected.** A `contentEditable` box without `translate="no"` would have Google's translation saved as the person's own text.
- **Spaces go inside the protected piece.** Google drops the space between a translated word and a protected element, so write `<span translate="no"> · {name}</span>`, never a space outside it.
- **The dashboard only.** The extension and the phone app stay in English.
- **Verify by looking.** Open the changed screen with a language picked and read it. Google translates only a page that is in view.

---

## 📘 User Docs: docs.fibonax.com (Non-Negotiable)
**The user manual is published from this repository, and it moves with the product.** The pages live in `user-docs/`. Mintlify's GitHub app republishes docs.fibonax.com by itself on every push to `main`, so the manual goes live with the release it describes. The repository is the only source: never edit the docs in Mintlify's web editor.

### 1. Every user-visible change updates the manual in the same task
A new feature; a changed control, wording, default or setting; a removed option: the page that describes it changes in the same commit. "The request did not mention the docs" is not a scope boundary. `docs/USER_DOCS.md` maps each part of the product to its page, and gets a new row whenever a page is added.

- Write from the shipped code, never from memory, older pages or the store listing.
- A change users cannot see (refactor, tests, CI) needs no docs change. Say so in the summary.

### 2. What goes into `user-docs/`
- Every `.md` or `.mdx` file in the folder is published, even one missing from the menu. Internal notes live in `docs/`.
- Never create `user-docs/snippets/`. Mintlify reserves that folder name for reusable text blocks and never turns its files into pages: every /snippets/... address was a 404 until 2026-09. Snippet pages live in `user-docs/text-snippets/`, and `docs.json` redirects the old addresses.
- English only. The tone, writing-style and 🌍 Industry-Neutral rules apply.
- Document only what works. A control that does nothing, or a feature whose server function is not deployed, stays out until it works.

### 3. Gates
`node scripts/check-docs.js`, then from `user-docs/`: `npx mint@4.2.940 validate` and `npx mint@4.2.940 broken-links`. CI runs all three. A failed publish keeps the old site live without telling anyone, so these are the only warning.

---

## 🛠️ Engineering Workflow
Senior-engineer method — **Explore → Plan → Implement → Verify** (never collapse Explore into Implement), surgical edits, read-before-edit, investigate-before-referencing. Full definition: engineer's global `~/.claude/CLAUDE.md`.

---

## 🚫 Forbidden
- Temporary fixes, quick hacks, or patch-style solutions.
- TODO/FIXME placeholders in production code.
- Commented-out dead code.
- Duplicate logic or copy-paste implementations.
- Silent failures or swallowed exceptions.
- Debug logs committed to production (`console.log`, `console.warn` for debugging).
- TypeScript `any` usage (applies to `app/` — extension is vanilla JS, see `docs/CLAUDE.md`).
- Hidden side effects or implicit mutations.
- Disabling lint/type rules to force builds passing.
- Inventing APIs, schemas, or dependencies — verify existence before use.
- Skipping validation, tests, or verification steps.
- Vertical vocabulary in anything the product ships — see 🌍 Industry-Neutral.
- Declaring a quantity as a text field.
- Shipping a change to snippets, prompts or memory without the same change in the other two, or giving one of them a page shell, menu, component or wording the others do not have (see the Tripartite Parity section, and its list of what stays distinct).
- Shipping a snippet capability that the editor can write but the expansion surfaces cannot use: the in-page overlay, the popup detail modal, the live preview and mobile (see ⚡ Authoring and Expansion Parity).
- Deferring mobile to a later version, or calling a snippet change done while `app/public/mobile/index.html` still lacks it (see 📱 Mobile).
- Writing translations for the dashboard, extension popup or mobile interface: the translation authorisation covers the landing page only (see 🌐 Landing Translations). The dashboard's other languages come from Google's page translator (see 🗺️ Dashboard Language).
- Printing something a person wrote on the dashboard without `translate="no"` (see 🗺️ Dashboard Language).
- Shipping a user-visible change without its page in `user-docs/`, or editing the manual anywhere but this repository (see 📘 User Docs).
- Shipping an editor element that can be inserted but not listed, edited, saved, cancelled, removed and undone (see ✏️ Edit and Remove for Every Element).

---

## ✅ Mandatory
- Preserve backward compatibility unless explicitly approved.
- Validate impacted flows after every modification.
- Keep changes atomic and minimize file surface area.
- Prefer composition over duplication; readability over clever abstractions.
- Add/update tests when business logic changes (see `docs/ENGINEERING_REFERENCE.md`).
- Log meaningful operational errors with actionable context.
- Maintain strict typing and predictable data flow (where TypeScript applies).
- Keep bundle size and runtime performance under control.
- Explain risky or destructive operations before applying them.
- Proactively flag regressions, performance, architectural, and security risks you spot.
- Design and apply every snippets, prompts or memory change to all three sections in the same task, on every surface where they exist (see the Tripartite Parity section).
- Carry every snippet change through to expansion in the same task, deciding it once in `extension/shared/fill-form.js` and drawing it on all four fill surfaces (see ⚡ Authoring and Expansion Parity). Verify it by expanding a snippet, not by reading the diff.
- Ship every snippet change to `app/public/mobile/index.html` in the same task and verify it at phone width (see 📱 Mobile). Mobile is used daily; it is never the surface that waits for a later version.
- Keep every shipped field, formula, example and suggestion industry-neutral (🌍).
- Update `user-docs/` in the same task as every user-visible change, and keep the page map in `docs/USER_DOCS.md` current (see 📘 User Docs).
- Give every element the editor inserts its list row, Edit, Save, Cancel, Remove and Undo in the same task (see ✏️ Edit and Remove for Every Element).

---

## 🔍 Verification Protocol

### After every change
1. Run incremental validation immediately; fix all lint/type errors before continuing.
2. Verify no console warnings/errors remain.
3. Validate impacted UI flows manually; confirm no regressions and no unrelated functionality altered.

### Before every commit — `app/` (React/TypeScript)
All gates mandatory:

```bash
cd app
npm run lint
npm run typecheck
npm run build
# npm run test  ← added once the test framework lands (TESTING-001)
```

### Before every commit — Extension (vanilla JS)
No build step. Gates:
- `node --check` on every changed `.js`; `node scripts/check-version.js`, `node scripts/check-snippets.js`, `node scripts/check-expansion.js` and `node scripts/check-memory-parity.js` green.
- Manual smoke test: trigger expansion, overlay, formula calculation, context menu.
- No `console.log` debug statements committed; reload at `chrome://extensions` and confirm no service-worker errors.

### Regression
Map affected modules, APIs, routes, and state flows **before** implementing. High-risk changes require smoke tests across related modules. No merge with unresolved regressions; new features must not degrade existing performance or UX.

### Required summary format
Every implementation summary must include:

**Changes made:** …
**Verification:** lint / typecheck / build — PASS / FAIL / N/A · manual test — PASS / FAIL
**Regression check:** Result PASS / FAIL · Impacted scope [modules / routes / components / APIs]
**Expansion check** (snippet changes only): overlay / popup / live preview / mobile: each opened and exercised, or the reason it does not apply.
**Docs check:** the `user-docs/` pages updated, or why none needed to change.

---

## 🐛 Bug Fix Protocol
1. **Reproduce first, code second.** Observe the failure directly before changing anything. If you can't reproduce it, **stop** — make no change and ask for a clearer repro (exact steps, environment, inputs, expected vs actual).
2. **Fix only what is broken.** No refactoring or opportunistic cleanup beyond the failing behavior unless approved.
3. **Verify complete** — re-reproduce (now passes), test every related flow, add a regression test that would have caught it, and pass lint/typecheck/build.

**Zero-regression:** if fixing A breaks B, the task stays open. Never mark done without end-to-end runtime verification. Work silently; surface a message only when genuinely blocked.

---

## 📝 Commit Rules
- **Format:** `type(scope): concise description`. One logical change per commit.
- Accepted types: `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `build`, `chore`.
- No WIP commits on shared branches; no debug code or temporary instrumentation; reference issue/ticket IDs when available.

### End-of-Task Auto-Push (`develop`)
At the end of every **successfully completed** task, prepare a push to `develop` **proactively** — do not wait to be asked. This is a standing authorization that overrides the default "never commit/push unless asked" rule, *for this repository only*, and only under the gates below.

**Preconditions (all must hold — otherwise do NOT push; fix or report instead):**
1. **Verification gates pass.**
   - `app/`: `npm run lint`, `npm run typecheck`, `npm run build` all green.
   - extension: `node --check` on every changed `.js`, plus `node scripts/check-version.js`, `node scripts/check-snippets.js`, `node scripts/check-expansion.js` and `node scripts/check-memory-parity.js` green.
   - docs: `node scripts/check-docs.js` green; when `user-docs/` changed, `mint validate` and `mint broken-links` green too.
2. **Version bumped with `node scripts/bump-version.js <patch|minor>`**, as the last step before the commit and never at the start of a task. It checks develop on GitHub first, stops when this copy is behind, and writes the next free number to every stamp (`scripts/version-stamps.js` lists them, `check-version.js` gates them). Never pick or type a number by hand. If the push is refused because develop moved meanwhile, bring this copy up to date and run it again.
3. **Genuine task completion** — never mid-task, never on a failed or abandoned attempt.

**Workflow (auto-prep + quick confirm):**
1. Run `git status` and `git diff --stat`; report the changed files.
2. Show a draft commit message in `type(scope): description — vX.Y.Z` format.
3. Wait for a one-word confirmation (`go` / `confirm`).
4. On confirm: `git add <specific files>`, `git commit`, `git push origin develop`; report each result and the commit hash.

⛔ The only valid branch is `develop`, payment work included (its separate branch was merged and deleted on 2026-12-26). Never create any other branch. ⛔ Never push without the quick confirmation in step 3.

---

## 🔐 Security Standards
- Zero secrets committed (env vars + secret manager only).
- Validate and sanitize all inputs; escape outputs by default; never trust client-side validation alone.
- Principle of least privilege everywhere; enforce auth/authorization checks globally.
- Apply CORS, CSRF protection, rate limiting, secure headers. Patch critical vulnerabilities within 48h.

---

## 🏗️ Architecture & Performance
- Strict module boundaries; zero circular deps. TS strict mode in `app/`; explicit return types on exported functions.
- Separation of concerns (UI / Logic / Data / Config / Infra); external services via dedicated service layers; shared logic in reusable modules, not duplicated.
- Favor pure functions, immutable patterns, predictable and traceable state.
- Avoid unnecessary renders/re-fetches; lazy-load heavy modules; no memory leaks or dangling listeners; watch bundle growth and Core Web Vitals.

---

## 🚀 Release Standard
Complete only when: build + lint + typecheck pass · regression checks pass · no console noise · UX validated on the target surface (desktop = dashboard, Chrome = extension) · types strict where TS applies · no temporary workaround remains · docs updated if architecture changed.
