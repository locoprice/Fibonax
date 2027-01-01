# Fibonax — Design System v1.1 (Canonical)

> **On-demand reference.** Pulled out of the root `CLAUDE.md` to keep always-on context lean. **Read this file before any UI, CSS, component, or token change** — it is the single source of truth for visual decisions.

**Status**: Active (shipped 2026-05-18). Replaces the dual Iris/Azure split from v1.0 with a single Azure primary across every surface (landing, mobile, dashboard, extension popup, in-page overlay).

## Visual source of truth

`design_handoff_design_system/mockups/harmonized-final.html` is the **single visual reference** for every UI decision. Open it in a browser before designing or reviewing any UI change. Every surface in the file — tokens strip, landing, mobile (home + detail + sheet), dashboard, extension popup — is the rendering target.

When the mockup and a piece of shipped UI disagree, the mockup wins by default. Disagreement that is intentional (e.g. a follow-up ticket altering the design) must be tracked explicitly with a follow-up entry below.

## Proportion: Fibonacci squares and the golden ratio

Standing rule from Valentina (2026-10-30): almost every element on every surface is laid out on Fibonacci squares and the golden ratio (φ ≈ 1.618). The product is named after Fibonacci; the proportion is its visual signature.

- **Layouts.** Size blocks as Fibonacci squares and golden rectangles: two columns at `1.618fr 1fr`, rows split the same way, a whole group at `aspect-ratio:1.618/1`. Prefer Fibonacci numbers (1, 2, 3, 5, 8, 13, 21) for counts, steps and spacing where they read naturally.
- **Measure, do not assume.** Check the boxes in the browser. Call a layout Fibonacci only when it really holds the proportion.
- **Content first.** When the text does not fit a true square, the owners choose between slimmer cards and an approximate proportion. Never stretch or clip content to fake it.
- **Wide screens.** The geometry applies where it fits. Phones keep a simple single column; simplicity and readability outrank the geometry.
- **Decoration stays faint.** A spiral of quarter arcs or square guides may run through a Fibonacci layout as a `primary` line at about 16% opacity, the guides at about 7%, always behind the content.

First applied to the pricing plan cards (see Landing pricing page).

## No sideways scrolling

Standing rule from Valentina (2026-11-20): no window, panel, list or page on any surface shows a horizontal scrollbar. Every layout fits the width it is given. Scrolling up and down is fine.

- **Make it fit, never scroll it.** Give columns set widths and cut long text with "…" (full text in a tooltip), wrap long words (`break-words`, `overflow-wrap:anywhere`), share the width in fractions (`minmax(0, 1fr)`), and let fixed-size marks shrink down to fit.
- **Fold, do not squeeze.** When columns no longer fit, their facts move under the main cell instead. The snippets list measures its own width (`useListWidth` in `SnippetsTable.tsx`): Folder and Updated have columns from 960 px, Shortcut and Usage from 560 px, and below that all four sit under the name.
- **Tables on a phone stack.** Each row becomes a short block, its name on top and the other cells under it with their labels (the legal pages' permission and cookie tables, under 640 px).
- **Email layouts** keep their own width in the snippet editor when the box has room; in a narrower box they are fitted to it (tables size to their content, pictures shrink with their proportions kept). Only the view changes, never what is saved. The preview panel keeps showing the true layout, scaled.
- **Dashboard classes.** `overflow-y-auto` is the scroll class a box may carry. `overflow-x-auto`, `overflow-auto` and `overflow-scroll` are refused by `src/__tests__/noSidewaysScroll.test.ts`.
- **Existing exception.** The phone's filter chips and folder and language tabs, and the popup's folder chips, slide sideways with no bar showing, by an earlier owner decision. Ask before adding another.
- **Check it.** Measure at 1024, 1280, 1440 and 1920 px (phones at 360 to 430 px) for any box whose `scrollWidth` is larger than its `clientWidth`.

## Canonical tokens

> **Hard rule**: Any new color, radius, shadow, or spacing value introduced in any package must be added to this table **first**, then referenced by name from the appropriate token file:
>  - Dashboard: `app/tailwind.config.ts` + `app/src/index.css` (CSS variables)
>  - Extension + overlay: `extension/shared/tokens/colors_and_type.css`
>  - Mobile companion: inline `:root` in `app/public/mobile/index.html` (kept in sync with this table)
>
> Hard-coded hex values in component files are forbidden outside two documented exceptions: the per-language inline tints in `SnippetsTable.tsx` (which intentionally mirror the mobile palette), and the four colours of Google's "G" mark in `components/auth/GoogleSignIn.tsx`: Google's branding guidelines fix them, so they are never tokenized or recoloured. The button around it uses the standard `ghost` variant. The prompt editor's dark side-panel palette, once a third exception, was replaced by tokens in the 2026-11 redesign: the panel is dark through the **Night surface** below, with no hex in its components. The `dark` tone its shared parts still carry (`LabelPicker`, `QualityPanel`, `DraftWithAi`, `ReviewStatusMenu`, `AssetAboutButton`, `AssetAttribution`, `TeamLastUseLine`) has no caller left; removing it is an open follow-up, and nothing new may use it.

### Neutrals

| Token        | Hex       | Usage                                        |
| ------------ | --------- | -------------------------------------------- |
| `bg`         | `#FAFAFA` | Page background (dashboard)                  |
| `bg-alt`     | `#F2F2F7` | Sidebar background (dashboard); muted card   |
| `card`       | `#FFFFFF` | Card / surface (all)                         |
| `line`       | `#E5E5EA` | Hairline border                              |
| `ink`        | `#1C1C1E` | Primary text                                 |
| `ink-muted`  | `#6E6E73` | Secondary text                               |
| `ink-subtle` | `#6B6B70` | Tertiary text / hints (WCAG AA ≥4.5:1 on `card` / `bg` / `bg-alt`) |

### Night surface (2026-11)

A panel that is dark on every theme. Valentina asked for the prompt editor to be dark, in the style of modern AI tools (2026-11-21). The element carries `data-surface="night"`, and `app/src/index.css` gives the neutral tokens these values inside it, so every part drawn with tokens follows with no tone of its own. Native menus and scrollbars turn dark with it (`color-scheme: dark`). The values come from the palette the prompt editor used before it was put on tokens.

| Token        | Night value | Usage on a night surface |
| ------------ | ----------- | ------------------------ |
| `bg`         | `#0B0B0E`   | The panel's ground |
| `bg-alt`     | `#1C1C22`   | Footer, hovered row |
| `card`       | `#121216`   | Fields, chips, menus |
| `line`       | `#2A2A31`   | Hairline border |
| `ink`        | `#E0E0E8`   | Primary text |
| `ink-muted`  | `#9C9CA6`   | Secondary text |
| `ink-subtle` | `#8A8A94`   | Hints, placeholders (5.4:1 on `card`) |

The brand tokens are fixed across themes, and two of them do not read on this ground. Inside a night surface, and only there, `index.css` gives them these values, once, for every part:

| Written as | On a night surface | Why |
| ---------- | ------------------ | --- |
| `text-primary` | `#7090E0` | `primary` as text is under 3:1 on the ground; this azure is 6:1 |
| `text-danger` | `#FF5F57` | `danger` as text is 3.6:1; this red is 6.5:1 |
| `bg-primary-light` | `primary` at 18% | The light tint would glare, and `ink` could not be read on it |
| `bg-danger-bg` | `#FF5F57` at 12% | The same, for the red tint |

`primary` as a fill (buttons, the switch, focus rings) stays `#1B4FD8`. The ground carries one decoration, `night-glow`: a faint azure light at the top (`primary` at 32%, fading out), centralized in `index.css` like the team covers.

- **A menu portalled out of the surface carries the name itself.** `LabelPicker` reads the surface its field sits on and sets it on its menu, so the menu keeps the field's colours.
- **A window opened from the panel is not part of it.** History, the previews and Draft from text are the standard `Dialog` and follow the theme.
- **Check it.** Measure text against what is painted behind it: 4.5:1 for text, in every state (empty, filled, errors, open menus).
- There are two night surfaces: the prompt editor and the Brain Atlas, which brings its own navy values (see Brain Atlas). Ask before adding another.

### Mobile Concept B: light page, navy home band (2026-10-23)

Valentina chose the light Concept B mockup (`concept-b.html`, "B + A, Selected
direction") on 2026-10-23, replacing the dark palette applied earlier that day.
The page is light and every top bar is navy (Valentina, 2026-11-15: "navy
everywhere"): the home band, the library bands, the header of a snippet's or a
Brain item's page, the bar of the edit windows, and the installed app's own bars
(`theme_color` in `manifest.webmanifest`, beside the page's `theme-color`).
Azure stays the one action color and is never a bar. These values apply only to
`/mobile/`.

| Mobile token | Hex | Usage |
| --- | --- | --- |
| `mobile-bg` | `#F8F9FC` | Page canvas |
| `mobile-bg-alt` | `#F2F2F7` | Muted raised surfaces |
| `mobile-card` | `#FFFFFF` | Cards, menus and input surfaces |
| `mobile-line` | `#D7DCE8` | Borders and dividers |
| `mobile-ink` | `#1C1C1E` | Primary text |
| `mobile-muted` | `#596478` | Secondary text |
| `mobile-subtle` | `#6B6B70` | Tertiary text and hints |
| `mobile-primary-copy` | `#1B4FD8` | Azure text and icons |
| `mobile-primary-border` | `#1B4FD8` | Focus rings and selected outlines |
| `mobile-primary-bg` | `#EEF2FF` | Tinted Azure wells, chips and pinned cards |
| `mobile-navy` | `#101C39` | Every top bar: home and library bands, detail page header, edit window bar, the installed app's bars |
| `mobile-navy-soft` | `#203151` | Task cards on the home band |
| `mobile-navy-line` | `#6B7C9C` | Task card borders on the home band |
| `mobile-navy-copy` | `#C1CBE0` | Secondary text on the home band |
| `mobile-warning` | `#D97706` | Warning text and indicators |
| `mobile-warning-bg` | `#FFFBEB` | Warning surfaces |
| `mobile-danger` | `#B42318` | Error text and indicators |
| `mobile-danger-bg` | `#FEF2F2` | Error surfaces |

The home screen follows the mockup, made quieter at Valentina's request: the
band carries the Fibonax T (no typed name beside it since 2026-12-19), the account picture (initials when there is none), **What's next?**
and three equal white buttons (**Use a snippet**, **Prepare a prompt**,
**Capture a note**), each with an icon tile, a line saying what it does and a
blue arrow. They sit on a raised edge and sink 3px when pressed, so each one
reads as its own button (users missed that the two plain links under a single
card led to other sections). Side by side from 700px. The mockup's workspace line and two-line intro are left
out; the company shows in the footer logo. The app version and the month of the last update sit in the band under **Capture a note**, as one centred line of plain mono text (`v3.82.0 · Updated Oct 2026`, no pill). Below the band: **Ready to reuse**
with the first pinned snippet and prompt as cards, **Search snippets** and
**Your Brains**. The bottom bar is white, and the active tab is Azure with a
short bar under it.

### Phone opening animation (2026-11-20)

Valentina chose "A. The icon opens" from two mockups. A fresh start of
`/mobile/` opens on a cover that redraws Android's own start screen, which
cannot be changed beyond its icon and `background_color`: a `mobile-bg-alt`
page, a white tile 57.2% of the screen width (236px at most, 38% corners) and
the black T at 36.4% (150px at most), the shares measured on her phone. After
0.15s the tile grows over the screen and turns `mobile-navy` while the T turns
`#B4C9FF` (0.55s). Then the T glides onto the wordmark's own T while the cover
fades and the hero and the body rise 14px (0.5s). About 1.2s in all, and it
never waits for data.

- Once per app start (`sessionStorage`), and only when the app lands on Home.
  A share into Save to Brain, or a call already on screen, gets a 0.25s fade
  instead. A device set to reduce motion gets no animation.
- `manifest.webmanifest` keeps `background_color` `#F2F2F7`: the cover's page
  is the same colour, so change both or neither.
- The T is inlined in the page so it is there on the first frame. Code:
  `#sb-open` and `playOpening()` in `app/public/mobile/index.html`.

### Primary (single — Azure)

| Token          | Hex                    | Usage                                  |
| -------------- | ---------------------- | -------------------------------------- |
| `primary`      | `#1B4FD8`              | Brand + accent across every surface    |
| `primary-dark` | `#1440B0`              | Hover / pressed                        |
| `primary-light`| `#3D6FE8`              | Hover bg gradient endpoints            |
| `primary-bg`   | `#EEF2FF`              | Filled-tint badge / active row bg      |
| `primary-bdr`  | `#BED0FF`              | Filled-tint badge border               |
| `primary-glow` | `rgba(27,79,216,.14)`  | Focus ring shadow                      |

### Brand mark (dashboard)

The dashboard shows the Fibonax T, the same picture as the extension, the phone and the landing page: `components/layout/BrandMark.tsx` draws `/landing/leib-tour-icon.png` as a mask in `ink`, so it reads in light and dark. It replaced the SprintBrain "S" square on 2026-11-18 in the topbar, the login and signup pages and the Company branding preview. No new colour. Since 2026-12-10 the login and signup pages show the landing's "Fibonax" wordmark instead of the T and the typed name: `components/layout/BrandWordmark.tsx` draws `/landing/fibonax-wordmark.png` the same way, as a mask in `ink`, 28 px tall. Since 2026-12-28 the topbar (24 px tall) and the Company branding preview (20 px tall) show the wordmark too; the T stays in onboarding, Refer a friend and the Connect app page.

### Bot check box (login and signup)

Cloudflare's "Verify you are human" box appears only when Cloudflare needs a click. It sits right under the button the person just pressed (**Continue**, **Sign in**, **Send link**, **Create account**), centred, 12 px below it, and takes no room until it shows (`components/auth/HumanCheckSlot.tsx`, placed straight after each form's button). Until 2026-11-20 it sat at the foot of the page, under "Create an account", where people missed it. No new tokens.

**v1.1 removes Iris purple `#6C5CE7` entirely.** The `--sb-iris*` aliases in the extension's tokens file still resolve, but they all point at the azure values. Any new code must use `--sb-azure*` / `primary` directly.

### Language palette (must stay identical across all surfaces)

| Lang  | Fg        | Bg        |
| ----- | --------- | --------- |
| EN    | `#1B4FD8` | `#EEF2FF` |
| ES    | `#C2410C` | `#FFF7ED` |
| IT    | `#15803D` | `#F0FDF4` |
| FR    | `#0D9488` | `#F0FDFA` |
| MULTI | `#7C3AED` | `#F5F3FF` |

**FR is a first-class language (re-added v2.88.0)** with its own teal palette — distinct from EN, IT, ES, and MULTI so every language pill stays visually unambiguous. It appears in the create/edit language picker; the `Snippet['language']` union already carries it.

**v1.1 changed IT from red `#DC2626` to green `#15803D`** to remove the false signal that Italian = stop / error.

### Label palette (LABELS-001)

The eight colors a user can pick for a label. Labels are one vocabulary shared by snippets and prompts, so the palette is a **closed set** — the DB stores the key (`labels.color`), never a hex, and each surface resolves it. Same contract as `folders.ico`. The dashboard resolver is `app/src/lib/labelColors.ts`; that module is the only place these values may appear.

| Key      | Fg        | Bg        | Border    | Origin                                       |
| -------- | --------- | --------- | --------- | -------------------------------------------- |
| `azure`  | `#1B4FD8` | `#EEF2FF` | `#BED0FF` | `primary` / `primary-bg` / `primary-bdr`     |
| `violet` | `#7C3AED` | `#F5F3FF` | `#DDD6FE` | MULTI language · ToT strategy chip           |
| `green`  | `#15803D` | `#F0FDF4` | `#BBF7D0` | IT language · Few-shot strategy chip         |
| `orange` | `#C2410C` | `#FFF7ED` | `#FED7AA` | ES language · One-shot strategy chip         |
| `teal`   | `#0F766E` | `#F0FDFA` | `#99F6E4` | FR ground, at the **darkened** fg (see below) |
| `rose`   | `#BE123C` | `#FFF1F2` | `#FECDD3` | RAG strategy chip                            |
| `amber`  | `#D97706` | `#FFFBEB` | `#FDE68A` | `warning-deep` on `warning-bg`               |
| `slate`  | `#475569` | `#F1F5F9` | `#CBD5E1` | New neutral — the "no strong signal" label    |

**Label teal is `#0F766E`, not the FR token's `#0D9488`.** A label badge is text, and `#0D9488` on its tint is ~3.6:1 — it passes the 3:1 UI threshold but misses 4.5:1 for text. `#0F766E` is ≈5.3:1 and is the exact value the open "FR contrast darken" follow-up below targets, so the two converge rather than fork.

Badges keep their light tints in dark mode, matching every shipped chip on the dashboard (language pills, strategy chips, `Badge variant="primary"`).

**Sub-labels (LABELS-002).** A label may nest one level under another (`labels.parent_id`, max depth 2 — see `app/src/lib/labelTree.ts`). Nesting is rendered as a **14 px indent per level**, the same step the folder rail uses, in the label manager, the picker, and the filter menu. No new tokens: a sub-label draws from the same eight-key palette, and a new child defaults to its parent's key so a family reads as one group. The chip itself always shows the **bare child name** — a table row has no room for a path — with the full `Parent / Child` on hover. Selecting a parent in the filter also matches its children, matching how selecting a parent folder lists its subtree.

### Text colour palette (snippet body)

The nine colours of the Text colour menu in the snippet body's formatting bar, in Notion's order after **Default**. A closed set: the editor keeps the key, and the layout an email gets carries the email hex inline (`<span style="color:#…">`), because email clients drop classes and stylesheets. The body box and the editor preview show the dark shade on the dark theme. The dashboard resolver is `app/src/lib/textColors.ts`, the only place in `app/` these values may appear. The extension and the phone draw whatever colour a layout carries and need no copy of the palette.

| Key      | Name   | Email (light) | Dark theme | Origin |
| -------- | ------ | ------------- | ---------- | ------ |
| `grey`   | Grey   | `#6E6E73` | `#AEAEB2` | `ink-muted`, light and dark |
| `brown`  | Brown  | `#8B5E3C` | `#C8A07E` | New |
| `orange` | Orange | `#C2410C` | `#FB923C` | ES language / label orange |
| `yellow` | Yellow | `#A16207` | `#FACC15` | New: `warning-deep` misses 4.5:1 as text on white |
| `green`  | Green  | `#15803D` | `#4ADE80` | IT language / label green |
| `blue`   | Blue   | `#1B4FD8` | `#6E96F0` | `primary`; dark is `--activity-4` |
| `purple` | Purple | `#7C3AED` | `#C084FC` | MULTI language / label violet |
| `pink`   | Pink   | `#BE185D` | `#F472B6` | New |
| `red`    | Red    | `#D70015` | `#F87171` | `danger` |

Every email value holds 4.5:1 on white and every dark value 4.5:1 on the dark `card` (`#2C2C2E`). In the menu each row is an "A" in its colour beside the colour's name, and the button names the colour in use ("Text colour: Red"), so a colour is never told by its shade alone.

### Prompt strategy chips

One label per prompt, shown on the dashboard prompt cards, the `/mobile/` prompt list and the extension popup. It replaced the separate one-shot / few-shot type badge when the editor's Type box was removed, since Strategy already carries both.

| Strategy | Fg        | Bg        | Extension token                                  |
| -------- | --------- | --------- | ------------------------------------------------ |
| CoT      | `#1B4FD8` | `#EEF2FF` | `--sb-azure` / `--sb-azure-bg`                   |
| ToT      | `#7C3AED` | `#F5F3FF` | `--sb-lang-multi` / `--sb-lang-multi-bg`         |
| Few-shot | `#15803D` | `#F0FDF4` | `--sb-lang-it` / `--sb-lang-it-bg`               |
| One-shot | `#C2410C` | `#FFF7ED` | `--sb-lang-es` / `--sb-lang-es-bg`               |
| RAG      | `#BE123C` | `#FFF1F2` | `--sb-strat-rag` / `--sb-strat-rag-bg`           |
| Agentic  | `#F5F5F5` | `#0A0A0B` | `--sb-strat-agentic` / `--sb-strat-agentic-bg`   |

No strategy set means no chip.

### Semantic

| Token          | Hex       | Usage              |
| -------------- | --------- | ------------------ |
| `success`      | `#34C759` | Confirmation, deltas (Apple semantic green) |
| `warning`      | `#FEBC2E` | Caution — a **fill**; too light to read as text or an icon |
| `warning-deep` | `#D97706` | Amber that holds contrast as text/icon on `warning-bg`. Mirrors `--sb-warn` |
| `warning-bg`   | `#FFFBEB` | Amber tint ground. Mirrors `--sb-warn-bg` |
| `danger`       | `#D70015` | Destructive (Apple SF system red — AA-safe as text on `card`) |
| `danger-bg`    | `#FEF2F2` | Red tint ground. Mirrors `--sb-danger-bg` |
| `sand`         | `#F2E6D3` | Beige fill of the **Beta** tag on a sidebar section still being built |
| `sand-ink`     | `#7A5A2B` | Text on `sand` (5:1) |

**Known divergence:** the extension's `--sb-danger` is `#DC2626`, not the canonical `#D70015` above. It predates this table and is used by every danger element in the popup, so status badges inherit it — the wrench reads marginally warmer in the extension than in the dashboard. Aligning the token is a follow-up (below), not a per-component override: hard-coded hexes in component files stay forbidden.

### Activity heatmap scale (Analytics "Activity Overview")

Azure intensity ramp for the GitHub-style contribution graph. Replaces GitHub's green so the heatmap stays on the single azure primary. Defined as CSS variables in `app/src/index.css` (light + dark) — referenced by name, never hard-coded in components.

| Token (light → dark)   | Light       | Dark        | Usage                          |
| ---------------------- | ----------- | ----------- | ------------------------------ |
| `--activity-0`         | `#EBEDF0`   | `#2C2F36`   | No activity (empty cell)       |
| `--activity-1`         | `#C7D8FF`   | `#1E3A6E`   | Low activity                   |
| `--activity-2`         | `#8FAEF6`   | `#2C56A8`   | Moderate activity              |
| `--activity-3`         | `#4E7AEA`   | `#3F74E0`   | High activity                  |
| `--activity-4`         | `#1B4FD8`   | `#6E96F0`   | Peak activity (brand)          |
| `--activity-cell-border` | `rgba(27,31,35,.06)` | `rgba(255,255,255,.06)` | 1px inset cell hairline |

### Radii

| Token         | Value | Usage                                    |
| ------------- | ----- | ---------------------------------------- |
| `r-xs`        | 4 px  | Inner chips, code tokens                 |
| `r-sm`        | 6 px  | Small buttons, icon wells                |
| `r-in`        | 10 px | Inputs                                   |
| `r` (default) | 12 px | Cards (mobile), primary buttons          |
| `r-btn`       | 14 px | Mobile copy button (large hit target)    |
| `r-card`      | 16 px | Cards (dashboard, mockup KPI + table)    |
| `r-card-lg`   | 18 px | Mobile snippet card                      |
| `r-pill`      | 9999  | Pills, chips, count badges               |

### Landing context container (v3.41.1)

The landing groups its three layers, portable context, execution flow and audience
inside one bordered surface. It retains the canonical azure, neutral palette,
16 px card radius and small shadow. This intentionally replaces the four separate
marketing sections; the dashboard, extension and mobile app keep their own shells.

Landing spacing tokens (inline `:root` in `app/public/landing/index.html`):

| Token | Value | Use |
| --- | --- | --- |
| `space-1` | 4 px | Tight text spacing |
| `space-2` | 8 px | Inline gaps |
| `space-3` | 12 px | Text groups |
| `space-4` | 16 px | Card gaps and compact inset |
| `space-6` | 24 px | Card inset |
| `space-8` | 32 px | Container divisions |
| `space-10` | 40 px | Desktop container inset |
| `space-12` | 48 px | Section separation |
| `space-16` | 64 px | Outer section separation |

The flow wraps to two columns on phones, the layer cards stack below 760 px,
and every paragraph stays visible without tabs or accordions.

The portable-context panel uses a neutral split layout and a static node diagram,
inspired by Attio's restrained grids: canonical `card` / `bg` / `line` colors,
6 px small radius, monospaced labels, and a subtle dotted ground. The adjacent
logo grid is stationary, with hairline separators and no visible heading. It
retains the nine existing brands and adds the AWS Startups, NVIDIA Inception
and Google for Startups program marks already present in the footer. Program
names remain complete; these marks must not be relabeled as customer endorsements.
Attio informs the equal-cell structure and GitHub the balanced monochrome marks;
neither site's customer roster is imported. The grid uses four columns on desktop,
three below 960 px and two below 640 px. Cells use the existing spacing tokens,
with optically sized artwork. Airbnb, Marriott, Booking.com, Expedia, Hilton and
Tripadvisor vector marks come from the corresponding icons in the Simple Icons
repository (https://github.com/simple-icons/simple-icons/tree/develop/icons).
Program artwork reuses the local footer assets. The grid adds no JavaScript,
automatic motion, interactive affordances or keyboard stops.

### Shadows

| Token       | Value                                                            |
| ----------- | ---------------------------------------------------------------- |
| `shadow-sm` | `0 1px 3px rgba(0,0,0,.06), 0 4px 14px rgba(0,0,0,.04)`           |
| `shadow-md` | `0 4px 20px rgba(27,79,216,.12), 0 1px 3px rgba(0,0,0,.06)`       |
| `shadow-pill` | `0 1px 2px rgba(20,64,176,.35), 0 3px 8px rgba(27,79,216,.28), inset 0 1px 0 rgba(255,255,255,.28)` |

### Motion & overlay (added v2.97.0)

Registered in `extension/shared/tokens/colors_and_type.css`. The extension popup uses these; other surfaces may adopt them.

| Token           | Value                 | Usage                                          |
| --------------- | --------------------- | ---------------------------------------------- |
| `--sb-toast-bg` | `rgba(24,24,27,.92)`  | Toast pill surface (ink @ 92%) — tokenizes the old inline literal |
| `--sb-scrim`    | `rgba(0,0,0,.5)`      | Modal / auth backdrop                          |
| `--sb-scrim-strong` | `rgba(24,24,27,.98)` | Pomodoro timer break screen: covers the page so it cannot be read or used (ink @ 98%) |
| `--sb-dur-loop` | `1200ms`              | Skeleton shimmer, syncing-dot pulse (looping)  |
| `--sb-stagger`  | `20ms`                | Per-row list entrance delay (capped at 8 rows) |

**FR language token corrected (v2.97.0):** the extension tokens file previously aliased `--sb-lang-fr`/`--sb-lang-fr-bg` to MULTI violet; it now holds the documented teal `#0D9488` / `#F0FDFA` (matching this table and `/mobile/`). The popup and `Sprintbrain.html` `.FR` rules were repointed to the tokens. Contrast of teal on its tint is ~3.6:1 (passes 3:1 UI, misses 4.5:1 text) — a cross-surface darken to `#0F766E` (≈5.3:1) is an open follow-up; do not fork one surface.

### Status badges (STATUS-ICONS-001)

A 20 × 20 pill with a 12 × 12 stroked glyph, rendered beside an asset's name on the dashboard table, the prompt cards, and the extension popup list. In the popup the trophy sits on the second line instead, directly before "Used N times", so it reads with the count that earned it; the wrench stays beside the name. Three states, and only ever one at a time — a fault always outranks a trophy:

| State    | Glyph  | Tint (dashboard)             | Meaning                                                        |
| -------- | ------ | ---------------------------- | -------------------------------------------------------------- |
| `top`    | Trophy | `primary-light` / `primary`  | Expanded ≥ 5 times **and** ≥ 25% of the library leader's count  |
| `broken` | Wrench | `danger-bg` / `danger`       | Template fails structural validation — renders wrong output     |
| `weak`   | Wrench | `warning-bg` / `warning-deep`| Prompt or snippet scoring ≤ 4/10, and not yet used enough to earn a trophy. A snippet's score is its weakest language's |

**Usage means expansions, counted per snippet — not per row.** Counts come from `snippet_events` via the `snippet_usage_counts()` RPC, never from `snippet_stats.uses` (that column only tracks copy-shortcut from the popup). A translated snippet is several rows sharing a base trigger and each is expanded under its own id, so both the badge and the Usage column sum across the group — `time` is 151 expansions across four variants, not four separate small numbers.

Motion is transform/opacity only, so frames stay on the compositor. Timings are identical on both surfaces — the popup mirrors them by hand in `popup.html` since it has no build step:

| Keyframe        | Duration / curve                          | When                                             |
| --------------- | ----------------------------------------- | ------------------------------------------------ |
| `status-pop`    | 260 ms · `--sb-ease-out` (overshoot)      | Entrance, once                                    |
| `status-wobble` | 2400 ms · `--sb-ease` · infinite          | Idle, `broken` + `weak` only — faults nag, trophies rest |
| `status-cheer`  | 520 ms · `--sb-ease`                      | Hover                                             |

Both surfaces drop every animation under `prefers-reduced-motion` and keep the static glyph in the same box, so nothing reflows between modes.

### Tooltip (TOOLTIP-001)

One tooltip for the whole product, matching the Avada element. The values are Avada's own, read off a live theme-fusion tooltip because the Avada documentation publishes the option list and no CSS.

| Property | Value |
| --- | --- |
| Background | `rgba(33, 33, 33, 0.97)` |
| Text | `rgb(209, 209, 210)` |
| Radius | `4 px` |
| Padding | `3 px 8 px` |
| Max width | `200 px` |
| Font size / line height | `12 px` / `1.4` |
| Text align | `center` |
| Opacity when shown | `0.9` |
| Transition | `opacity .3s linear` |
| Arrow | 5 px solid triangle in the background colour |
| z-index | `2030` |

These are deliberately **not** tokenised. They mirror an external design system, and a token would drift from it the first time the palette moves. Do not repoint them at `--ink` or `--card`.

**Placement** defaults to `top` and flips to the opposite side when that side has no room, the way every Bootstrap-derived tooltip behaves. Flipping is what keeps a hint triggered from a header off the element it describes. After flipping the box is clamped into the viewport and the arrow stays on the trigger, so a nudged box still points at the right thing.

**Two implementations, one spec:**

| Surface | Implementation |
| --- | --- |
| Dashboard (React) | `app/src/components/ui/tooltip.tsx`, `<Tooltip label="…" placement="top">`. Portalled, because every panel that hosts one scrolls and would clip it. Tracks the trigger per frame. |
| Popup | `extension/shared/tooltip.js` via `<script src>` |
| `/mobile/`, landing site | the same file, inlined between `SB_TOOLTIP` markers |

`/mobile/` is a single-file app and the landing site is a separate Netlify site rooted at `app/public/landing/`, so neither can reach `extension/` at runtime. Their copies are generated, never hand-edited:

```bash
node scripts/sync-tooltip.js
```

`node scripts/sync-tooltip.js --check` fails if a copy has drifted. Run it after any edit to `extension/shared/tooltip.js`.

**Usage.** On the vanilla surfaces nothing needs tagging: any element carrying a `title` is upgraded on hover, and the attribute is moved to `data-sb-tip` so the browser's own bubble never appears. Elements rendered later work for free, since the listeners are delegated on the document. Force a side with `data-sb-tip-pos`, opt out with `data-sb-tip-skip`. `title` is left alone on `iframe`, `svg`, `link` and `abbr`, where it is an accessibility label rather than a hint.

Keep the text short. Avada centres it inside 200 px, so a sentence or two reads well and a paragraph does not.

**The "i" beside a usage description** (popup snippet and prompt rows): the row shows the note's first four words at most (28 characters), 12 px italic `ink-muted`, then a 14 px info glyph in a 24 px button, `azure` when pointed at. Its tooltip holds the whole note, on hover and on keyboard focus. A note that already fits has no "i". Built once by `noteHtml` in `extension/popup/popup.js`. Clicking it never opens or copies the row.

### Count pill (dashboard sidebar)

The number beside Snippets, Prompts, Brains, Team and Review: one component for every row, `app/src/components/layout/NavCountPill.tsx`. Shown while the count is above 0.

| Part | Value |
| --- | --- |
| Size | 20 px tall (the status badge's height), 20 px wide at least, `r-pill`, 6 px side padding |
| Type | 11 px semibold, tabular figures |
| Page in view | `primary` to `primary-dark` gradient, top to bottom, white digits, `shadow-pill` |
| Other pages | `card` fill, 1 px inset `line` ring, `ink-subtle` digits. While the row is hovered: `primary` digits and a `primary` ring at 40% |
| Digits | Each digit is a strip of 0 to 9 that slides in a 14 px window: 600 ms, `cubic-bezier(.22,1,.36,1)`, each digit 45 ms after the one on its left. A number rolls up from 0 when its pill first appears, and slides again on every change |
| Entrance | `fade-in`, 200 ms |
| Light sweep | One pass of a soft white band over the pill, 800 ms, starting 350 ms after the row becomes the page in view (`count-sheen`) |
| Reduced motion | No roll, no sweep, no entrance: the number shows at once, in the same box |
| Screen readers | The digits are hidden and one line of text gives the number. A pill the row name does not explain says what it counts (Team: "6 shared folders"), and that line is also the shared Tooltip on hover, placed right |

Motion is transform and opacity only, like the status badges.

### Pro badge (2026-12)

How an account shows it is on Pro, after Google One: a ring around the avatar and a small tag beside the name. One component on the dashboard, `app/src/components/shared/ProBadge.tsx` (`ProBadge`, `PRO_RING`, `useAccountPlan`); the phone draws the same mark in `applyProMarks()`. Shown only while `readBilling` says Pro (the server's `is_pro()` rule), never for a free or lapsed account.

| Part | Value |
| --- | --- |
| Avatar ring (dashboard) | `ring-2` `primary`, 2 px offset in the surface colour (`bg-alt`, `card` while the row is hovered) |
| Badge | 18 px tall, `r-pill`, 6 px side padding, `primary` to `primary-dark` gradient top to bottom, white text, `shadow-pill` |
| Badge text | **Pro**, 10 px semibold uppercase, 0.06em tracking, a 10 px sparkle before it, `translate="no"` |
| Sidebar | Badge after the name; the collapsed rail's tooltip reads "Name · Pro" |
| Account menu | A row under the email: the badge, then "Fibonax Pro" over "Until d MMMM yyyy" in 12 px `#8E8E93` (the menu's muted grey), opening Plan & billing. Free accounts get "Upgrade to Pro" with the sparkle in its place |
| Phone, navy bands | Ring as `box-shadow`: 2 px `--navy` gap, then 2 px `--primary-grad` (azure reads poorly on navy) |
| Phone, Profile sheet | 2 px `--card` gap, then 2 px `--primary`; under the email, the badge (`.sb-pro-badge`) and "Fibonax Pro until d Month yyyy" in `--text2` |

No crown, no gold: the brand azure carries the meaning, and the word Pro says it in plain text, so colour is never the only signal.

### Plan & billing page (2027-01)

Settings > Plan & billing on the golden columns (`minmax(0,1.618fr) minmax(0,1fr)` from `xl`, one column below). Main column: `features/settings/PlanBillingPanel.tsx`; second column: the FiboToken Buy window below. Shared parts: `billingParts.tsx`. No new tokens.

| Part | Value |
| --- | --- |
| Plan strip (Free, ended Pro) | Standard card. "Your plan" 12 px semibold uppercase, the plan at 18 px extra-bold, a **Founding Member** tag (`primary` on `primary-light`, `r-pill`), today's free uses. An ended Pro adds its date in `ink`: no red, nothing to blame |
| Pro offer | Card with a `primary` border, 4 px on top, `shadow-md`: PRO badge, headline 21 px, price 34 px, **Upgrade to Pro** 44 px tall (233 px wide at least, full width on a phone), four trust lines at 12 px with 14 px icons, then the two benefit groups: **Unlimited daily use** with an icon per line (infinity, screens, coins), the AI tools with checks |
| Free and Pro side by side | One table, the Pro column on `bg`. Under 640 px each row stacks with its labels |
| Pro membership | Card with the 4 px `primary` top: PRO badge, end date, what is active. **Manage billing** follows as its own card, only with a Stripe customer |
| Azure on a card | `--activity-4` for text and icons, never `primary`: `primary` is about 2:1 on the dark card |
| Errors | `danger` on `danger-bg`, 10 px radius, `role="alert"` |

### FiboToken Buy window (2026-12)

**Your FiboTokens** in Settings > Plan & billing, the second golden column beside **Your plan** (`app/src/features/settings/FiboTokenPanel.tsx`); the phone draws the same block in My Account (`.sb-tokens`, `renderTokenPacks()`).

| Part | Value |
| --- | --- |
| Balance tile | Like the plan tile: `line` border with a 4 px `primary` top, `bg`, `r-btn`+2 (12 px). Label 12 px semibold uppercase `ink-subtle`; number 24 px extra-bold, tabular figures; "FiboTokens" in `ink-muted`, `translate="no"`. Loading: a pulse bar |
| Pack row | One button per pack, 44 px tall at least, `line` border, `bg`, 10 px radius. Price 17 px extra-bold left; FiboTokens right; a trailing arrow. Hover: `primary` border on `bg-alt`, which keeps the text readable on dark. Disabled (before packs open): 60% opacity |
| Bonus chip | `+5%` / `+10%`, `primary` on `primary-light`, 12 px bold, `r-pill` |
| Founding Member | Founding price, the full price struck through in 12 px `ink-subtle`, and a "Founding Member price" line in `--activity-4` |
| Notes | "FiboToken packs go on sale on …" until `packsFrom`; footer "Prices include VAT. FiboTokens never expire." in 12 px `ink-subtle` |
| Phone | Same order inside My Account: balance row (22 px number), three 48 px pack rows (`--border`, 12 px radius, `--primary-lt` on press), founding line, notes |
| Free uses left | "Free uses left today: 12 snippets, 10 prompts, 5 Brains." under the balance, 12 px `ink-subtle`. Hidden on Pro and until counting starts |

### Free uses used up (2026-12)

Shown when a use needs a FiboToken and there is none. The words come from `notice()` in `extension/shared/token-use.js` on every surface.

- **Extension and phone:** the frame of the unfinished-text warning (`#ff-unf`, `openWindow()` in `extension/shared/fill-form-ui.js`) with the class `ff-uses`: a coins icon in `azure` on `azure-bg` instead of the amber warning, because nothing is wrong. **Buy FiboTokens** is the primary button and holds the focus. The second button is **Get Pro**, or **Not now** on the phone, where Pro cannot be bought. Below 480 px the buttons stack, full width.
- **Dashboard:** a `primary-light` band above the footer of the prompt's Use window, `role="alert"`: title 14 px semibold `ink`, text 14 px `ink-muted`, the same two actions, 44 px tall.

## Surface-specific rules (v1.1)

- **Dashboard topbar** spans the full width (60 px) above sidebar + main. Brand square (28 px, `--primary` solid) on the left.
- **Master search bar** (SEARCH-001): the one text search on the dashboard, in the topbar between the brand and the theme toggle. `r-in` (10 px), 36 px tall, `bg-alt` at rest and `--card` on focus, capped at 360 px and allowed to shrink so a long company name never pushes the right-hand cluster off a 1024 px screen. It carries a ⌘K badge. Since the search window (Valentina, 2026-11-25) it takes no text itself: it is a button that looks like the field it always was, and a click, Enter or ⌘K opens the search window below. The same holds for the popup's search box and the phone's three: they keep their place and their look, are read-only, and open the window. Snippets, prompts and memory carry **no search box of their own**. A second one on a page is a defect, not a feature.
- **Search window** ("Search or ask", approved mockup `design_handoff_design_system/mockups/command-palette.html`): one component for the dashboard, the popup and the phone (`extension/shared/command-palette.js` and `.css`, inlined into the phone by `scripts/sync-command-palette.js`). It brings **no colours of its own**: every value is read from the surface's tokens (`--sb-*`, then `--color-*`, then the phone's), with the canonical hex last. On the dashboard's dark theme the two brand tints that would glare on a dark card are `primary` at 24% (highlighted row, a chip that is on) and its border at 45% of `--activity-4`, and marked text uses `--activity-4`. No new tokens.
  - **Size**: 610 by 377 px, two Fibonacci numbers and a golden rectangle, 12 px corners, the soft large shadow, 12vh from the top over a dimmed page (`ink` at 40%, black at 55% on dark). The popup gives it 440 px of height, 55 px down. On a phone it takes the whole screen (below 420 px by itself, below 700 px on the phone app), with a **Close** button, no key hints, and 44 px rows, chips' menus and buttons.
  - **Rows, top to bottom**: the box (55 px, a magnifier, 16 px text, the sparkle button where the surface has FiboChat); the chips (26 px, 8 px corners, wrapping, never scrolling sideways; **Title only**, **Created by**, **In**, a dashed **+ Filter**; one that is on is `primary-bg` with a `primary-bdr` hairline and a cross); the list; the foot (34 px, key hints and a gear).
  - **List**: nothing typed lists what was opened lately under **Today**, **Yesterday**, **Past week**, **Past 30 days**, **Older** (11.5 px semibold, muted; an empty heading is left out). Typed, results with no headings, names first. A row is 34 px: type icon, name (14 px semibold, cut with "…"), then `· Section / Folder or Brain` in the muted colour (a middle dot, never a long dash), the trigger or shortcut in mono at the right. The typed words are marked in the name (bold, primary, no background), and a result found through its text carries the line that says why (below). One highlight serves the keys and the mouse (`primary-bg`).
  - **States**: thin pulsing rows while the very first copy of the library arrives, never a spinner over the page; "No results for …" with **Clear filters** when a filter is on; "Nothing opened yet." before anything was opened.
  - **Motion**: 120 ms fade and a 2% scale on open and close, none when the device asks for less motion.
  - **Access**: `role="dialog"` with `aria-modal`, the box a `combobox` naming the highlighted `option` of the `listbox`; Tab stays inside; Esc clears the text first and closes second; focus returns to what opened it.
- **Dashboard sidebar** active nav: `bg-primary-light` + 3 px primary left bar (painted via `::before`, reserved track so the row doesn't shift on toggle) + count pill when count > 0 (see Count pill).
- **Dashboard sidebar, collapsed** (v3.29.0): the panel control on the WORKSPACE row folds the sidebar into a 64 px icon rail (65 px with its border), cloned from DeepL's. Rows keep their size and place: the label and count pill are clipped, not removed, so no icon moves on toggle and screen readers still read the label. Each icon names itself in a right-side tooltip, the company watermark hides, and the account menu keeps its open width over the canvas. The switch is instant and remembered per browser. It replaces the v3.8.0 hide and the v3.13.0 edge peek.
- **Mobile library pages** (Snippets, Prompts, Brains; v3.91.0) are single-scroll canvases on the home band's template: navy band (`mobile-navy`, greeting + account button, page name with its count pill, translucent search field with the **Filters** pill beside it, the filter panel dropping out of the band as a light card) → floating quick-action bar (overlaps the band by `-26 px`) → section heading → cards (`r-card-lg`, 14 px padding, `mobile-line` hairline, `primary-bg` tint while pressed, lift on hover, visible focus ring) → floating tab bar. The blue gradient hero (`#1B4FD8 → #1440B0`) that these pages carried until v3.90.0 is retired. Filters that are on show as a row of chips on the band, under the search field, while the panel is shut (`.afc`): glass pills 40 px tall (white at 12% with a 24% hairline, the search field's family), each with its icon or label dot, its name, the count its pill carries in the panel, and a cross 40 px wide. The row scrolls sideways past the band's edge, ends in **Clear all** from two chips up, folds away while the panel is out, and is absent when nothing is on. The panel's foot holds **Clear all** and a filled **Show N results** button, both 40 px tall.
- **Extension popup** active folder: light-primary bg + 2 px primary left bar + **filled** azure count pill (not tinted). All Iris purples replaced with `#1B4FD8`.
- **Extension toolbar icon, signed out** (2026-11): Chrome's action badge shows a white **!** on the popup's `--sb-danger` (`#DC2626`, 4.8:1), and the icon's tooltip reads "Fibonax: you're signed out. Click to sign in." Both go the moment a session is saved. The glyph and the tooltip carry the meaning, so it never rests on colour alone. The service worker has no CSS, so `background.js` (`sbUpdateSignInBadge`) names the hex beside the token. No new tokens.
- **Shortcut tag** (dashboard): the trigger and shortcut render as two separate chips — a muted trigger chip (`bg-bg-alt` / `ink-muted`) beside the shortcut chip (`bg-primary-light` / `primary`). Supersedes the single-pill `.sctag` (prefix at `0.45` opacity); the extension popup + mobile still use the inline form pending alignment.
- **Team page cover** (v2.111.0): a Notion-style full-bleed header (`-mx-8 -mt-8`, 210 px) with the org identity card (68 px, `--card` + `shadow-sm`) overlapping its lower edge. One value per organization (`organizations.cover`), chosen by an admin, visible to all members. The value is either a **preset key** — decorative gradient artwork defined in `app/src/index.css` as `.team-cover-<key>` (`azure` / `dusk` / `sea` / `sand` / `night` / `paper`), centralized like the activity-heatmap ramp, **not** design tokens — or the https URL of an uploaded image (`team-covers` bucket, admin-gated writes, 2 MB). Admins get hover controls + a gallery picker; non-admins see it read-only.
- **Team icon** (2026-12-10): the 68 px identity square shows the team's icon (`organizations.icon`), one value per team chosen by an admin, seen by every member. The value is a key from `app/src/lib/teamIcons.ts` (22 ready-made icons, `app/public/team-icons/<key>.webp`, 256 px artwork on a see-through background over the `card` colour, drawn `object-cover` to fill the square) or the https URL of an upload (`team-covers` bucket, `{org}/icon-<ts>`, 1 MB, scaled to 512 px, drawn `object-contain` on white like a logo). Without one, the square keeps the person's company logo, then the initial. Admins get a 28 px pencil on the square's corner (`card` circle, `line` ring, always shown, never hover-only) that opens the **Team icon** window: "1. Pick one", a six-column grid of the icons (`r` 10 px, `line` border, `primary` ring on the chosen one, its name in a tooltip and on a line under the grid), then "2. Or use your own" with **Upload image** and **Remove icon**, the same controls as the cover window. A pick saves and closes the window with a toast; focus returns to the pencil. The dashboard's browser-tab favicon follows the same order (team icon, company logo, Fibonax mark; `app/src/lib/useCompanyFavicon.ts`) and changes with the team switcher; the extension toolbar keeps the company logo. Dashboard only. No new tokens.
- **Team page template** (2026-11-25): under the cover and the Team game, **People** and **Shared folders** sit side by side on the golden ratio, `minmax(0,1.618fr) minmax(0,1fr)` with a 16 px gap, once the page's own width reaches 960 px; below that they stack. The switch is a container query on the page (`[container-type:inline-size]`), not a window breakpoint, so it follows the room left by an open or folded sidebar. Measured: 671 / 414 px at 1440, 939 / 581 px at 1920, one column at 1024 and at 1280 with the sidebar open. Both cards are built from the same parts (`features/org/CardHeading.tsx`): the `CardHeading` row, a `GroupHeading` per group (13 px semibold `ink`, its count in `ink-subtle`: a department, **Invited**, **Shared by you**, **Shared with you**) and a grid of tiles (`TEAM_TILE`: `r` 12 px, `line` hairline, 12 px padding, 12 px gaps, 20 px side inset). The grids fill their card with as many columns as fit (`repeat(auto-fill, minmax(…, 1fr))`: 240 px for a person, 280 px for a folder), so no tile is ever squeezed and nothing scrolls sideways. A **folder tile** is two rows: a 40 px icon well (`r-in`, `primary-light` ground, `primary` glyph) beside the name and what it holds (plus "from" and the owner's name on a folder that is someone else's), then who has it (**Whole team** pill, or up to four faces and the count in words, "3 people") beside the bordered **Manage sharing** / **View access** button, which names its folder for screen readers and takes the keyboard focus back when the sharing window closes. Long names are cut with "…" and carry the full name in a tooltip. No new tokens.
- **Team page People grid** (v3.100.0, tiles since 2026-11-25): members as bordered tiles in the Team page tile grid (columns of at least 240 px), each a 48 px `Avatar` (`lg`), the name, then role and email on one `ink-subtle` line. `Avatar` takes `src`: the photo a person set in Settings → Account, drawn `object-cover` inside the circle; without one (or when it fails to load) the initial on `primary-light`, and the signed-in person's initial on solid `primary`. The same component carries the photo everywhere a teammate appears (People, the faces on a shared folder, the share window), so a photo set once shows in every place.
- **Team page org chart** (2026-11): once a team has departments, the People grid repeats per department, in name order, under a 13 px semibold `ink` heading with its count in `ink-subtle`; the blocks are set apart by spacing alone, the tiles carry the only lines. The department's lead comes first with a **Lead** tag (`r-pill`, `primary-light` ground, `primary` text, 11 px semibold: a word, so the meaning never rests on colour), then everyone else by name. A job title sits on its own `ink-muted` line between the name and the role line. People with no department follow under **No department yet**; the departments nobody sits in close the list as one group, **Empty departments**, shown to admins only: a chip per name (`r-pill`, `line` border, 12 px `ink-muted`) and one line saying how to fill them, so an empty department never opens the page. A 32 px pencil in the tile's top right corner (`ink-subtle`, `primary` on a `bg-alt` ground when hovered, visible focus ring, always shown, never hover-only) opens the person window: admins get it on every tile, everyone else on their own. Admins also get a ghost **Departments** button beside Invite people. Both windows are the standard `Dialog` and hand the keyboard focus back to the button that opened them. In the Departments window, common names are `r-pill` chips (32 px, `line` border) and the remove confirmation is a `danger` tint at 5% over the card, with the sentence in `ink`, so it reads on both themes (`danger-bg` is a fixed light pink and must not carry `ink` text). Settings > Account shows the same Department menu and Job title box (`features/org/PlacementFields.tsx`) under the Team row. Dashboard only. No new tokens.
- **Team game** (2026-11-24): while a team's game is on, a card sits between the cover and People with the shared `CardHeading` ("Team game · last 30 days", a ghost **Turn off** for admins). Two tiles on Fibonacci proportions, `1.618fr` to `1fr`: the **Team Leader** on a `warning` tint at 10% (reads on both themes; `warning-bg` is a fixed light cream and must not carry `ink`), a 48 px face (two overlapping when the crown is shared) under a lucide `Crown` filled `warning` with a `warning-deep` edge that cheers once on hover (`status-cheer`, motion-safe); the **Black Sheep** on `bg-alt` with the sheep artwork (`features/org/BlackSheep.tsx`), which hops once when its tile is pointed at or focused (`team-game-hop`, off under reduced motion). Each tile: a 12 px semibold `ink-muted` label, the name in `ink`, one 13 px `ink-muted` line. Under them, the reader's own line beside a `primary` flag, then a 12 px `ink-subtle` footnote under a `line` hairline saying what counts. In People, the crown or a 20 px sheep sits on the face of whoever holds a title, in a 24 px `card` circle with a `line` ring, named by a tooltip and a screen-reader word, so the title never rests on colour. While the game is off, admins see one row at the bottom of the page (crown and sheep, one sentence, a ghost **Start the team game**). The sheep's colours (`#1c1c1e` wool, `#3a3a3c` face, `#f2f2f7` ground) are artwork in `index.css`, like the team covers, not tokens. Dashboard only. No new tokens.

## Visual references

### Snippets identity icon (approved 2026-10-16)

Snippets use the same outlined text-selection glyph across the landing,
dashboard, mobile companion, extension and documentation. This replaces the
older lightning, document and text-type symbols used as Snippets category icons
in the historical mockup. The approved glyph uses a `0 0 24 24` viewBox, no fill,
`currentColor`, a 1.8 stroke, and round caps and joins. Its path is:

```text
M7 3H5a2 2 0 0 0-2 2v2m14-4h2a2 2 0 0 1 2 2v2m0 10v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 8h10M7 12h10M7 16h6
```

Reuse `SnippetIcon` in React and the shared Snippets SVG value within each
standalone surface. Keep each context's existing size, color and selected state;
do not override the glyph's stroke weight. Decorative instances are hidden from
assistive technology and are not keyboard stops. Preserve actual trigger text,
action icons, user-selected folder icons and intentionally icon-free lists.
All three category glyphs now share the approved 1.8 stroke weight.
Archived screenshots remain historical product captures, not icon definitions.

### Prompts identity icon (approved 2026-10-17)

Prompts use the approved landing command-window glyph (option A). Its closed,
rounded rectangular frame complements the open frame of Snippets. Reuse
`PromptIcon` in React and the matching inline SVG on standalone surfaces:
`viewBox="0 0 24 24"`, no fill, currentColor, 1.8 stroke, round caps and joins.

```svg
<rect x="3" y="4" width="18" height="16" rx="3"/>
<path d="m7 9 3 3-3 3m6 0h4"/>
```

Use it for Prompts navigation, category headings, filters and empty states.
Preserve the existing contextual size, color and selected state. Hide decorative
instances from assistive technology. Keep user-selected folder icons, functional
AI/action symbols and configurable trigger text; unfiled mobile prompts use the
Prompts glyph. Archived raster captures remain historical references.

### Brains identity icon (approved 2026-10-17)

Brains use the three outlined layers from the landing. Reuse `BrainIcon` in
React and `BRAIN_SVG` on mobile. The glyph has a 0 0 24 24 viewBox, no fill,
currentColor, a 1.8 stroke, and round caps and joins:

```text
m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5
```

The stored default key `brain` resolves to this glyph on desktop and mobile;
no stored data or icon keys change. Preserve alternative user-selected space
icons and functional action/status symbols. Category navigation, sources,
review rows, empty states and the default Brain cards use this identity.
Decorative SVGs are hidden from assistive technology and not focusable.
The extension popup Brains tab uses the same layers glyph. Icon-free Context controls remain icon-free.

### Landing pricing page (v3.99.0)

`scripts/templates/pricing.html` carries the hero's 3D T mark (see `scripts/templates/pricing-artwork.md`) in one row (columns at 1 : 1.618) with an exchange-rate card (`card`, `border` with a 4 px `primary` top edge, `r`, `shadow-md`; the rate in `sb-mono`, the euro value in `primary` at display size; a `primary-lt` **Variable rate** chip, the date the rate was set, and a note that a new rate applies to new packs only; the paid currency is called **FiboToken** everywhere a person reads it, `FiboTokens` in the English and Spanish plural, `FiboToken` in Italian, and `credit` survives only in code), a Founding Members panel with the countdown, a **Choose how you pay** heading over the four pricing principles as `card` tiles two by two (a `primary-lt` number badge in `sb-mono`, a bold title and one line of `text2`; one column below 800 px), three plan cards (Free; Pay as you go, a one-time purchase with a `primary-lt` **Never expire** flag beside the price and its €25 / €50 / €100 packs as `bg-alt` rows with `primary-lt` bonus chips; Monthly subscription, unlimited use), the comparison table folded behind a Compare plans button (`aria-expanded`; open without JavaScript, and opened by the third card's button or the `#compare` address), How credits work, the paying FAQ, a closing panel that repeats the countdown, and a Terms and contact dialog. Every number (daily allowance, FiboToken value, top-up, FiboTokens per use, deadline) is the `PRICING` object at the end of the template; the markup repeats them in `data-pricing` slots so the page reads without JavaScript, and `scripts/check-pricing-config.js` fails CI when they disagree.

Tokens only, with one family borrowed: the Founding panels use the mobile home band's navy (`mobile-navy` `#101C39`, `mobile-navy-soft` `#203151`, `mobile-navy-line` `#6B7C9C` and the band copy `#C1CBE0`, declared as `--navy*` on `body.pricing-layout`), with two decorative `primary` glows. Cards are `card`, `border`, `r`, `shadow-sm`; the recommended Pay as you go card takes `primary` as its border, `shadow-md` and a filled `primary` pill. From 1200 px the three plan cards form a Fibonacci rectangle (1.618 : 1): Pay as you go is the large square (its packs left, its ticks right), Free the next square, Monthly (titled PRO) the golden remainder in two columns with its button full width, the same size as Free's, and the Free and Monthly tick lists stay hidden there (Compare plans carries them). One spiral of quarter arcs runs through the three cards as a `primary` line at 16% opacity, with the inner squares at 7%. Below 1200 px the cards are the plain three columns, then one column. The comparison table shows columns on desktop and, below 800 px, one card per row with each cell labelled from `data-label`. The dialog is `card` on the shared contact backdrop values, two `aria-selected` tabs in a `bg-alt` pill, Escape closes and focus returns to the opener. The countdown is the homepage's (`#prompt-access`) in the pricing tokens: `Europe/Madrid`, one second after the deadline both panels swap to their `data-closed` wording, read from the clock on every tick and never stored.

### Landing platforms and security (v3.49.0)

The approved landing composition merges the three platform cards and security section into four tabs: Chrome Extension, Web Dashboard, Mobile Website, and Security. It retains the existing copy and azure palette. `#platforms` scopes the styling; the blue, ink, muted text and paper aliases inherit the landing's `--primary`, `--text`, `--text2` and `--card`. The section registers `--sb-line: #dde2ef`, `--sb-bg: #f7f8fc` and `--sb-radius: 24px`.

Since November 2026 the picture area is flat and quiet, after Attio, Shortcut and Workspace Pro: one `primary-lt` stage with a `--sb-line` hairline and the 24 px radius, holding a picture of the real product, and one card that says what that surface does. The 3D tilt, backplates, cube, pause control and the mobile blueprint scene are retired. The Chrome Extension tab shows the first screenshot of the Chrome Web Store listing, whole and unaltered, filling the stage, with no card: the picture carries its own headline, and its stage keeps the picture's 1.6 shape on narrow screens. The other three tabs each have a frame: the dashboard and the Security settings in a browser window (three neutral dots and the address), the mobile website in a phone bezel (`ink`, 34 px radius). A frame sits 5.3% in from the left and 8.6% down, and runs off the bottom edge; the two browser windows are 138.2% of the stage and run off the right edge too, so the interface stays readable.

From 920 px of section width the copy and the stage are two columns at `1fr 1.618fr`, and the stage is a golden rectangle (`aspect-ratio:1.618`; measured 639.7 x 395.3 px beside a 395.3 px copy column at full width). Below that the stage is 1.28 wide, and 1.12 on phones. The card (`card`, `--sb-line`, `r`, `shadow-md`) holds one line saying where, then what the person does (a `primary-lt` chip in `sb-mono` for typed text, in the page font for a button's name) and what Fibonax does. Chips quote the product's own labels, so they stay in English on the translated pages. From 1100 px the card is 377 px wide and overlaps the stage's lower left corner, 13 px outside it and 55 px below it; under 1100 px it sits below the stage and its two steps stack. Gaps are Fibonacci steps (5, 8, 13, 21, 34, 55 px). No new tokens.

Nothing moves on its own. A tab change runs one short fade on the copy, the capture and the card, off under reduced motion. Tabs support Left/Right, Home/End, visible focus and a labelled panel. Below 590 px the four tabs stay visible above stacked copy and artwork. Without JavaScript, the original platform and security text remains readable.

The four local, content-hashed image assets live in `app/public/landing/assets/platforms/`. Chrome Extension uses the listing's own 1280 x 800 JPEG, byte for byte (the owners' choice, 2026-11-11: the extension's picture comes from the Chrome Web Store, never from a capture of the popup alone). The other three are captures of the shipped product running on sample content (a made-up person, twelve everyday snippets), taken at twice the display size as WebP: the dashboard's Snippets page and Settings, Security (2200 x 1040, framed from below the app's top bar) and the mobile Snippets page (780 x 1400). A throwaway page answers every data request locally, so no account's content appears and nothing reaches the live project. Each image keeps its source link and intrinsic dimensions. Retake all four together when the product's look changes. Update `RELATIVE_ASSETS` in `scripts/build-landing-i18n.js` when replacing an asset, then regenerate IT/ES from the English source and locale maps.

| Surface  | Mockup section                                | Live screenshot                                                       |
| -------- | --------------------------------------------- | --------------------------------------------------------------------- |
| Mobile   | "Landing + mobile home" + "Mobile · states"   | `design_handoff_design_system/screenshots/step-a.png`                 |
| Dashboard| "Dashboard · harmonized"                      | `step-b.png` + `step-b-analytics.png`                                 |
| Extension| "Chrome extension · harmonized"               | `step-c.png`                                                          |

## Open follow-ups (intentional deviations from mockup)

- **Mobile Concept B (light, chosen 2026-10-23):** `/mobile/` uses the light
  palette and navy home band above. The home screen follows the mockup's
  layout, and since v3.91.0 the Snippets, Prompts and Brains pages share the
  same navy band (see **Mobile library pages** above); the snippet page and
  Save to Brain keep their layout in the new colors. Two mockup links point to pages mobile does not
  have yet, so they stay honest: **All pinned** is **Browse** (pinned items
  already sit at the top of the list), and **Find anything in your library** is
  **Search snippets**. Keep the pinned work, bottom navigation, company logo,
  version/update line in the Home band and Snippets/Prompts usage counts in place; Brains do
  not show usage counts. Under the version/update line sits the white Fibonax wordmark
  (`/mobile/fibonax-logo-white.png`, 120 px wide, centred, 18 px above). Behind the title, top right, a
  golden rectangle cut into Fibonacci squares (21, 13, 8, 5, 3, 2, 1, 1) with its spiral
  (`.home-orbit`, `#829BDD` lines at 32%, 230 x 142 px; 300 x 185 px from 700 px wide; it runs on
  behind the white buttons, partly hidden, as the rings did)
  replaced the target rings on 2026-12-19.

- Mobile "Recently used" carousel: omitted from `app/public/mobile/index.html` until we track snippet `last_used_at`. Slot is reserved in the section layout.
- Mobile bottom sheet: Use now / Copy text / Pin to top / Share… / info on snippets and prompts, the same pattern on Brains and their items. Share… goes through one `shareOut()` helper: the phone's Share menu, or a copy with a toast where there is none. On a snippet with fields it opens the snippet page first, so the text is filled in before it leaves.
- Fill form typed values (v3.57.0): on all four fill surfaces (in-page overlay, including the `{{placeholder}}` box; popup detail; editor live preview; `/mobile/`) what the person types into a text or number box is **bold** (700) in the surface's full ink (`#18181B` overlay, `--sb-ink` popup, `text-ink` dashboard, `--text` mobile). The prose around the box stays muted and regular, and the placeholder stays regular, so an empty box never looks filled. Picked values keep their own look: dates (orange on mobile, azure in the overlay) and menu options (azure semibold when checked). On-screen only: inserted, copied and shared text is plain.
- Fill form long text box: a text field set to Long text (`long=yes`) is the surface's own text box drawn three lines tall, across the row's whole width, with the prose around its token above and below like a choice list. Same border, radius, focus ring, bold typed text and regular placeholder as the one-line box; no new tokens. It grows downwards only (a vertical resize handle on the overlay, the popup and the editor preview; on the phone it grows with what is typed and has no handle). Enter starts a new line in it.
- Mobile Read a picture (v3.63.0): one full-width secondary row (`.cap-pic`) under the Text box in Save to Brain, the `.mbrain-act` secondary look (card background, `primary` text, `border`, `r-btn`) on two lines like the Ask row: camera icon, **Read a picture**, and a second line in `text2`. Locked for Pro it follows the Ask row: `opacity:.7`, the lock icon on the right, and the label in plain sight on the second line; under it, a `.sb-cap-note` tip (Live Text / Google Lens). While reading, the second line says **Reading the picture…** and Save waits.
- Mobile copy footer (v3.56.0): the mockup's single full-width **Copy to clipboard** became two equal buttons, **📋 Copy** (primary) and **📤 Share** (secondary: card background, `primary` text, `border`), one `.foot-btn` style on the snippet page and the Brain item page. Both turn `success` green with a tick for two seconds after they act (Copied! / Shared!). Share shows only where the browser has a Share menu (`navigator.share`); without it, Copy takes the whole row. Labels stay one line down to 320 px.
- Mobile quick-action tiles (v2.91.0; Sync tile removed v2.106.0; Brains live v3.53.0; flat since v3.91.0): full-width 3-tile bar (**Prompts · Snippets · Brains**) in one white card, a flat segmented control whose current page is the filled azure tile (`.mqa-tile.on` → `primary` fill, white icon and label); the other two are quiet `mobile-muted` tiles with a `primary-bg` hover. The 3D extruded wells of v2.91.0 are retired. The three act as a segmented current-page nav: the tile of the page in view stays filled. The bar is written once (`mountQuickActions()`) and mounted on all three pages, so it cannot drift between them. The Brains tile uses the dashboard's Brain glyph, the same Lucide icon as the sidebar's Brains entry, and the same name: the interface never says "Memory". The old Folders tile was replaced by Snippets; the cosmetic **Sync** shell (never wired to a handler) was removed.
- Mobile Brains page (v3.53.0): the prompts page shell (band, search, tiles, section heading, `.prompt-card` list, ⋮ sheet, info sheet), with an open Brain's header in the selected-folder header's slot (`.fhead`, a card since v3.91.0; on All Brains, where it holds Paste & save alone, it drops the card). Its long-Brain notice uses `warning-bg` / `warning-deep`, mirrored into the mobile `:root` as `--warn-bg` / `--warn-deep`. Paste & save (v3.54.0) is one full-width secondary `.mbrain-act` (`.is-wide`): alone in that slot on All Brains, on its own row under Copy whole Brain and Add text inside a Brain. Save to Brain is the edit modal's frame (header ✕ / title / Save, Brain select with the suggestion's one-line reason under it, Text box with "host · N words" in the count slot).
- Dashboard "Folders" nav row: mockup shows it; needs a top-level `/folders` route.
- Hero "time saved" stat: shows snippet count instead until we track time-saved telemetry.
- **Extension popup redesign (v2.97.0):** the popup became a single-column launcher (search-first, folder chips, per-language inline detail); it now ships at 540×600 (width widened from the original 480 in v2.110.0). Approved review mock at `design_handoff_design_system/mockups/popup-launcher-v2.html`. The extension section of `harmonized-final.html` and `kits/extension.html` still show the pre-redesign popup (sidebar + 32px sync bar + iris-gradient logo) — update them to this layout so the canonical mockup matches shipped UI.
- **FR contrast darken:** move FR from `#0D9488` to `#0F766E` (≈5.3:1 text) across tokens, `/mobile/`, dashboard, and popup in one change.
- **Danger token alignment:** move the extension's `--sb-danger` from `#DC2626` to the canonical `#D70015` so the two surfaces match. Touches every danger element in the popup, so it wants its own change and a visual pass — not a side effect of the ticket that surfaced it.
- **Status badges on `/mobile/`:** not rendered there yet.


### Landing Expansion Engine (October 2026)

The user-approved motion composition sits directly after the trusted-operator logos and before the feature list. It uses the existing page background and font, with a self-contained pale azure/lilac illustration palette, orbital paths, stable odometer digits and example text cards scoped to `#sb-expansion`. These decorative gradients, borders, radii and shadows preserve the approved prototype; they are not new product status tokens. The main heading and signup link remain stationary. The removed subtitle and numbered step labels must not be restored.

All displayed rates are explicitly marked as simulated, in English, Italian and Spanish. The demo reads no account analytics or private snippet content. A native pause control stops automatic metrics, examples and motion; manual expansion still works without motion. Reduced-motion preferences start the section paused, and offscreen/hidden pages suspend its timer. Locale source and generated pages remain in parity. This changes only the marketing demonstration, not the product expansion behavior or user manual.

### Unified context hero (October 2026)

The homepage combines the original hero and “Stop starting from zero” introduction in one balanced two-column container. The left column carries one h1, concise supporting copy and the existing signup CTA; the right illustrates a reusable context library and lets visitors choose an AI destination in an explicitly labeled local demo. Both columns use the same system font, canonical Azure/neutral palette, 32 px inset and equal grid tracks. The shared footer of the container carries the outcome and extension version. On narrow screens the message and CTA precede the illustration.

The illustration reuses `card`, `bg`, `bg-alt`, `primary`, `primary-lt`, `border`, `r`, `r-btn`, `shadow-sm` and `shadow-md`. Its decorative glow uses the existing primary color with transparency, without introducing product status colors. Interaction triggers one short transition, honors reduced motion and makes no network request. New styles are scoped to `.hero-context`, outside shared pricing-page fragments. The lower Expansion Engine remains unchanged. This is marketing presentation only; application behavior and user documentation are unaffected.


### Search metadata disclosure (v3.64.1)

The approved minimal snippet list omits the decorative document icon. Keep the
name, shortcut and useful status indicators visible; move the complete
label, keyword and language lists behind one **Details** button. `SearchDetails` is shared
with prompt cards for labels (Brains have no labels or alternative queries).
Labels, **Search keywords** and **Languages** have separate headings and wrap without truncation.
Languages use their full names and existing palette. Grouped desktop rows keep
their language selector inside this panel, with 44px targets and a selected ring.
Keep the visible Updated date tied to its language with compact copy such as
“Last edited on Sep 7, 2026”, followed by “English · by Alex” on a secondary line.
Show the existing resolved last editor only when known; never substitute the creator.
Keep the full timestamp and attribution in the existing tooltip. Dates shared by translations in one saved snippet
are labelled “All languages”; a partially shared update names the affected
languages. Mobile retains the language-scope wording in its information sheet;
the Jotform-inspired date and editor layout applies to the dashboard Updated column.
Single-language snippets also expose Details, even without labels or keywords.
On mobile, the information sheet lists languages; the snippet detail page keeps
the existing language selection for copying and sharing.
Hover or keyboard focus previews the panel; click/tap keeps it open. Escape,
Close details and outside click dismiss it. Only one panel is open at a time.
A matching hidden keyword or label is named in the result row. Search semantics
and stored metadata remain intact. Use the existing surface, text and focus tokens.

**The line that says why a result is listed.** One rule on every surface
(`extension/shared/asset-search.js`): every typed word has to be somewhere in the
name, trigger, keywords, labels or text. When the row does not show a word, a
line under it says where it was found: `Keyword: …`, `Label: …`, or the piece of
text around the word, about 40 characters each side, cut at whole words, with `…`
where it was cut. The line is 12 px in the muted text colour and wraps to at most
two lines in the popup and the menu on a page. The found word is semibold in the
primary blue, with no background, so it reads the same on a highlighted row.
Same line for snippets, prompts and Brain items: `.sbcp-w` in the search window
(dashboard, popup and phone alike), written in place in the `::` and `"""` menus.
A field in a text reads as the name it carries, never as its code. The piece of
text carries `translate="no"`. The lists on the pages no longer draw this line:
since v3.163.0 they are narrowed by their filters, never by typed text.

On phones, Details opens the existing information sheet, with full metadata,
a 44px close target and keyboard dismissal. This adapts the approved progressive
disclosure pattern to touch, following Apple popover guidance and WCAG hover/focus
requirements. The private Notion benchmark library was unavailable during review.

### Under-review indicator

`under_review` is a quiet inline clock with muted text, without a filled background or pill border. It distinguishes review state from the blue `formula` capability badge by shape as well as colour. Reuse the existing muted text tokens and 12 px clock on dashboard, mobile and extension. Labels, hints, status rules and actions remain unchanged.


### Long snippet fill forms (v3.75.0)

Owner-approved on 2026-10-20: a near-viewport overlay (1280 px maximum width,
32 px outer margin), fields left and full read-only preview right. At 800 px
and below, Fill in / Preview switches panes. Header and insertion action stay
visible, each on a soft Azure bar (`--sb-azure-bg`, as Gmail's compose window
tints its title bar) so they read apart from the white form. In-page overlay
only; the popup, dashboard preview and phone keep their own chrome. Existing Azure / neutral tokens and 44 px controls remain. Long forms
keep walk order in open, collapsible groups of four; generic numbered headings
avoid assigning an industry to a user's content. Choices collapse into a native
details disclosure retaining the existing radio/checkbox controls and Other.
Date/time adjustment is named Options. The popup adapts the split to 320 px
scroll panels; the dashboard preview can expand within its editor. Mobile has
Fill in / Preview views and an untruncated result; a snippet with no fields
shows its text alone under a Text label, and in the switch's place one line
(`.det-ready-note`: `mobile-primary-bg` ground, `r-in`, 44 px tall, a ticked
circle and a bold "Ready to copy." in `mobile-primary-copy`, then "Nothing to
fill in." in `mobile-muted`, 14 px), so the tick and the words tell a ready
snippet from one to fill in, not the colour. Shared vanilla presentation
is extension/shared/fill-form-ui.{js,css}; mobile copies are generated.


### Fill form progress line (v3.110.0)

A form with five fields or more (`PROGRESS_THRESHOLD` in `extension/shared/fill-form.js`; five, a Fibonacci number) carries one line on all four fill surfaces: a 3 px `r-pill` track in `line`, the filled share in `primary`, one 8 px dot per field at the middle of its share of the track (hollow: `bg` with a 1.5 px `ink-muted` ring; filled: `primary`; each dot is its own field, in form order, from `progress().filled`), and "3 of 8 filled in" beside it at 12 px medium `ink-muted` with tabular figures (11 px on the editor preview, which keeps its own text scale), turning `primary` once every field is filled. No new tokens. What counts as filled is decided once (`progress()`: a box holding an answer with nothing wrong in it; a date that opened on today counts from the start) and drawn by `fill-form-ui.js` on the overlay, the popup and the phone and by `features/snippets/FillProgress.tsx` on the dashboard. The overlay sets it in a full-width `bg` strip right above its `azure-bg` footer, with its own 1 px `line` on top and the footer's line below, at the footer's side padding (`cfg.progressBefore`); a short form shows neither the strip nor its line. The phone keeps it in view while the form scrolls (`position: sticky` at the top of the scrolling pane, on the pane's own background, across its full width); the popup sets it across both columns above the fields; the editor preview puts it under the Fill in header, outside the scrolling fields, like the Link box. The fill and the dots move over 300 ms and not at all under `prefers-reduced-motion`. The track is a `progressbar` whose value text is the same words, so neither colour nor length carries the meaning alone; the dots are hidden from screen readers and differ by shape (ring or solid) as well as colour.

### Seasonal line (2026-11)

A snippet with a seasonal line (`{seasonal}`) prints the sentence of the occasion in season. Existing tokens only; no new colour, radius or shadow.

- **The row on a fill form** (`.ff-season`, drawn by `seasonNote` in `extension/shared/fill-form-ui.js` on the overlay, the popup and the phone), shown only while an occasion is in season: the look of an "Often sent next" row. `azure-bg` ground, 1 px `azure-bdr` border, `r` (12 px), 44 px tall, the words ("Christmas wishes included") 14 px semibold `azure`, and one button on the right (**Leave out**) 36 px tall, `r-in`, 13 px semibold `azure`, `card` ground when pointed at, a 2 px `azure` focus ring. Left out, the row loses its fill, takes a `line` border and says so in regular `ink-muted` ("Christmas wishes left out", **Put back**): the words carry the state, never the colour alone. The row is updated in place, so the button keeps the focus after it is pressed. Overlay: under the fields. Popup: across both columns, above the Copy note. Phone: under both panes, so it shows on Fill in and on Preview.
- **The editor preview** draws the same row at its own text scale (11 px) above "Warn me if it looks unfinished", outside the result's scroll. Out of season it is one 11 px `ink-subtle` line saying when the next occasion starts.
- **Your occasions** (`OccasionsDialog.tsx`) is the Departments window's shape at `max-w-xl`: a status line on `primary-light` with a 25% `primary` border, then rows divided by `line` in an `r` box, each with the standard `Switch`, the name in 14 px medium `ink`, its days in 12 px `ink-muted`, its sentence in 12 px `ink-subtle`, and the row buttons **Edit** and **Remove**. An occasion that is off is drawn at 60% and says **Off**. Edit opens in the row: 36 px boxes (`r-in`), **Save** and **Cancel**. Remove asks first on the 5% `danger` tint. A new occasion is written in its own box under the list, so its Save stays in view.
- **The editor entry** (Logic, Seasonal line) is the standard entry: one sentence, an example on `primary-light`, the link to Your occasions, the lines already in the snippet, the button.
- **Editing one occasion** takes the window's room in place of the list, so every box and Save stay in view; Cancel brings the list back. The sentence is one 36 px box per language, a 40 px `bg-alt` code chip (11 px semibold `ink-muted`) beside each; under them **Add to the sentence:** and four `r-pill` 28 px chips (`line` border, `card`, 12 px medium `ink-muted`, `primary` when pointed at); then one read-back line on `bg-alt`, `r-in`, "Prints in Italian: …" with the result in semibold `ink`. A detail the account lacks adds a 12 px `ink` line with a `warning-deep` alert icon, saying so and where to set it.

### Your details (2026-11)

`{my: name}`, `{my: company}`, `{my: job title}`. Existing tokens only.

- **Editor entry** (Fields, Your details): the standard entry with one primary `sm` button per detail in its footer, the three details listed with what each prints for the person writing (`ink-subtle`, "Not set yet: it prints nothing." where empty), and the list of details already in the snippet (changed in the row, like a greeting).
- **Chip** in the body: the standard field chip, labelled Your name, Company name or Job title.
- **The "i" beside a detail** (`components/shared/AutofillHint.tsx`): a 12 px `Info` icon in `ink-subtle`, `ink` when pointed at, beside the labels of Display name, Company name (Settings and Create your team) and Job title, with the standard Tooltip saying what the detail fills in.
- **Create your team**: Company name first and required, with its "i" and an 11 px `ink-subtle` line under it; Team name follows it until typed in.

### One filter bar for Prompts and Brains (v3.77.0)

The card under the page header of Prompts and Brains is one component, `app/src/components/shared/AssetFilterBar.tsx`, with its chips, menus, Clear and Sort. Scope chips, filter menus and **Clear N filters** sit on the left; **Sort** and anything only one page has (the Brains **Trash**) sit on the right. A page fills the slots it has something for and leaves the rest out: Prompts has the folder chips and Strategy / Intent / Labels, Brains has the count and Contents / Updated. Nothing is restyled per page. The Snippets header keeps its own bar, by the owners' decision.

- Chips are pills (`rounded-full`, 32 px) with the count in a small badge; menus and quiet actions are `FilterButton` (`rounded-[10px]`, 32 px). The active state is the same `primary-light` fill on both.
- Every menu carries an icon, and a lit one names its filter and its value: **Strategy: CoT**, **Updated: Last 7 days**. The arrow keys walk a menu, Enter chooses, Esc closes it and puts focus back on its button.
- The left side wraps onto further lines when it runs out of room; the right side stays beside the first line, so Sort never drops to a row of its own and never moves when a filter is applied. Every control has a visible keyboard focus ring.
- Sort is the same three buttons as on Snippets (Name, Updated, and Usage or Items) with the same click rule (`app/src/lib/sortToggle.ts`). Pinned prompts and the default Brain stay first whichever column is chosen.
- When filters hide everything, the empty state offers **Clear filters**. The gap between the bar and the content is 16 px (`gap-4`). Dashboard only: the phone and the extension keep their own surface conventions.


### Phone edit window (2026-11)

**Edit** on the phone (a snippet, a prompt, a Brain item) and **Add text** and **Save to Brain** share one frame, `.sb-edit-modal`: a `mobile-navy` bar with a 44 px close cross, the title, and the window's one action. Existing tokens only; no new colour, radius or shadow.

- **The action** (`#sb-modal-save`, `#sb-mem-save`, `#sb-cap-save`) is a white pill on the bar: `mobile-card` ground, `mobile-primary-copy` text, `r-pill`, 36 px tall with a 44 px touch target, `mobile-primary-bg` while pressed, 55% opacity while saving. One per window.
- **Fields** stack in one column with the frame's 14 px gap. The error line takes room only when it speaks.
- **Text grows, the window scrolls.** A snippet's text and a prompt's boxes grow with what is written (233 px floor for the main text, 89 px for a prompt part), so there is never a box that scrolls inside a page that scrolls.
- **Field chip** (`.sb-edit-chip`): the dashboard's body chip, `r-sm` (6 px), `mobile-primary-bg` ground, `mobile-primary-copy` text, 13 px bold. Not editable. A prompt's blanks and its Brain are the same chips. The line above the text shows one of the item's own chips beside its words, so the meaning never rests on colour.
- **What stays as it is** (`.sb-edit-note`): one `mobile-primary-bg` line with the Brain icon, `r-in`, 13 px semibold `mobile-primary-copy`. A prompt's Brain above its Context box; an item's Brain and kind at the top of its window, in place of two menus that could not be changed.
- **Removed field** (`.sb-edit-guard`): asked the moment a chip leaves the text, pinned to the top of the window until answered. `mobile-warning-bg` ground, 1 px `mobile-warning` border, the warning triangle beside a bold sentence in `mobile-ink`, a `mobile-muted` line under it, then two 44 px buttons: **Put it back** filled Azure (the safe one), **Leave it out** on `mobile-card`. Icon and words carry the meaning, not the amber.
- **Language** (a snippet in several languages): the snippet page's `.lang-tile` grid under Folder, the open language pressed in its own colour, then one `.sb-edit-hint` line naming the languages changed and not saved yet ("Changed: Italiano, Español. Save keeps them all."), so the state is said in words.
- **Focus**: 2 px `mobile-primary-border` outline on the window's controls, `#D8E3FF` on the bar, as on the library pages.

### Snippet quality (v3.134.0)

The snippet rating (`lib/snippetQuality.ts`) is drawn by the same panel as the prompt editor's Quality row: `components/shared/QualityPanel.tsx`, `tone="light"` in both editors: tokens, so it follows the theme in the snippet editor and the night surface in the prompt editor. No new tokens.

| Part | Value |
| --- | --- |
| Quality button | In the body footer, left of Translate and Clear: the footer chip look (`r-sm`, 1 px `line`, `card`, 11 px medium `ink-subtle`; `primary` on `primary-light` when hovered), a 12 px gauge icon, **Quality** and the score in tabular figures. The word for the score is in its tooltip and its name for screen readers |
| Window | The standard `Dialog` at `max-w-lg`: the ring (`success` / `primary` / `warning` stroke on a `line` track, the number in `ink`), the word, then one row per check with a `success` tick, a `warning-deep` circle or a `danger` cross beside its name, so the state never rests on colour alone |
| Notes | The short-snippet note on `bg-alt`, the "reads a lot like" note in a `line` box, both 12 px `ink-muted` |
| Improve with AI | Under a `line` rule: a `sm` primary button, or the locked Pro control. Each suggestion a `line` box: the area in 10 px uppercase `ink-subtle`, the problem in `ink`, the fix in `ink-muted` |

### Prompt editor panel (2026-11)

The side panel that writes and edits a prompt (`features/prompts/PromptBlockEditor.tsx`), redesigned with Valentina on 2026-11-20 from an approved mockup. On 2026-11-21 she asked for it dark again, in the style of modern AI tools: it is a **night surface** (see Night surface), dark on every theme, and every colour below is the token's night value. Same two widths as before (420 px, 520 px from `2xl`), `bg` ground with the azure glow, fields and menus on `card`, a `line` left border and `shadow-sm` while open.

| Part | Value |
| --- | --- |
| Top | **New prompt** / **Edit prompt** at 16 px semibold `ink`; About, review status and close on the right. A new prompt adds two chips under it: **Draft from text** and **See an example** (h-8, `r-in`, 1 px `line`, `card`, 12 px medium `ink-muted`, `primary` when hovered). A `line` rule closes the top |
| Fields | Labels 13 px semibold `ink`, "· optional" in `ink-subtle`. Inputs and selects are the standard `Input` look (h-10, 12 px radius, `line`, `primary` focus ring); text boxes the same and grow with their text |
| Name and task | **Name**, then **What should the AI do?** (the objective, always on). The only two things every prompt needs, so they come first |
| Blanks to fill in | Under the task box: a 13 px semibold title with "· optional", a 12 px `ink-muted` line, then four chips, **Text**, **Choice**, **Number**, **Date** (h-8, 10 px radius, 1 px `line`, `card`, 12 px medium `ink-muted`, 14 px icon, `primary` when hovered). The blanks in the prompt follow in one `card` list, 12 px radius, a `line` rule between rows: the name in 13 px medium `ink`, what it asks in 12 px `ink-muted`, then a 32 px pencil and bin. The note with **Undo** sits under the list. In a text box a blank is a chip: 6 px radius, `primary-light` ground, `primary` text, 12 px semibold |
| Blank window | The standard `Dialog` at 440 px. **What should it ask for?** first, then **What goes in it?** as a `Segmented` of the four kinds, then only what that kind needs. Errors under their box in `danger`, in words |
| Add more detail | The four optional parts as rows: a 16 px `ink-subtle` icon, the part's name in 14 px `ink`, a 12 px `ink-muted` line saying what it is for, and **+ Add** in 13 px semibold `primary`. Added, a part is its label, a **Remove** ghost button and its text box. Order: Who the AI is, Background (with the Brain menu), An example, Rules |
| Settings | **Ask me questions first** and **Interactive Steps**, each a 14 px label, a 12 px `ink-muted` line and the standard `Switch` |
| Your own questions | Under **Ask me questions first** while it is on, set in by a 1 px `line` rule and 12 px. A 13 px semibold label with "· optional", a 12 px `ink-muted` line, and an icon-only **+** (32 px, 10 px radius, `line`, `card`, `primary` icon) on the right. Each question is a one-line text box that grows, with a 32 px ghost **✕** beside it. Enter opens the next one; a blank box is not saved |
| Your own steps | Under **Interactive Steps** while it is on: the same list (`features/prompts/OwnLineList.tsx`) with a 24 px numbered circle (`primary-light`, `primary`) left of each step and a 2 px line down to the next one, solid `primary` at 40% where the AI stops, dashed `line` where it keeps going. Under each step a 32 px borderless menu in 12 px `ink-muted` says what happens next (wait, 3 versions, keep going), so the line is never the only signal, with a ghost **Move up** arrow beside it. The 12 px line under the title counts the stops. An empty list offers three example chips |
| All prompts | One 12 px `ink-muted` line under Interactive Steps with a `primary` text button, **Turn on for all prompts** / **Turn off for all prompts**: the only part of the section that is about every prompt in this browser |
| Shortcut, Folder, Labels | The shortcut box carries the prompt trigger in front, as the snippet editor's Trigger does; Folder and Labels share one row |
| Quality, More options | Closed rows (`features/prompts/PanelDisclosure.tsx`): icon, title, a 12 px `ink-muted` summary, chevron. Quality shows the score in `primary` and the tips waiting, and opens to `QualityPanel` (its `light` tone, drawn on the night values). More options holds Strategy, Intent and Answer format, and the suggestion box (`primary-light`, `primary/20` border) |
| Footer | `bg-alt` with a `line` rule; standard `Button`s: ghost Use or Preview on the left, ghost History and a danger-text Delete, primary Create prompt / Save changes on the right |

The saved text keeps its `## Role` / `## Objective` / `## Context` / `## Examples` / `## Constraints` headings: the new names are for people, the headings for the AI. The phone's edit window labels each part with the same names.

### Filling in a prompt (2026-12)

A prompt with blanks is filled in with the snippet form's own parts on every surface: same boxes, progress line, warning and buttons, with the noun changed (**Fill in your prompt**, **Insert prompt**, **Copy prompt**). No new tokens.

| Surface | Value |
| --- | --- |
| In-page overlay | The snippet overlay. From the Context button, the button reads **Next** while another prompt is waiting |
| Popup | The row says **2 things to fill in** and its button **Fill in**, as a snippet's does; the form opens under the row |
| Dashboard Use window | 960 px wide instead of 672: **Fill in** on the left, **Your prompt** on the right (5 to 8, `line` rule between), each scrolling by itself up to 480 px. One column on a narrow screen. A prompt with no blanks keeps the narrow window with its text alone |
| Phone | The snippet page, headed **Fill in the blanks**, with **Fill in** / **Preview** |

Where there is no form (a card, a list, a search result, version history), a blank reads as its name in square brackets, `[Topic]`, never as code.

### Language check in the snippet editor

When a save would edit one language and leave the others with the old text, the editor says so while the text is being changed. No new tokens.

| Part | Value |
| --- | --- |
| Language button | A 6 px `warning-deep` dot with a `card` ring replaces the blue dot on each language left behind. The button says why when pointed at, and its name carries it for screen readers: colour is never the only signal |
| Notice | In the footer beside History and Delete: `warning-bg` fill, a 1 px `warning-deep` border at 30%, 12 px `ink` text, a `warning-deep` triangle. `ink` carries the sentence because `warning-deep` on `warning-bg` is too light for text. One line, cut with an ellipsis, the full sentence on hover |
| Update link | `primary`, medium weight, for the first language that can be changed from this editor |
| Save | The first click pauses and the button reads **Save anyway**; the notice border goes to 60% and the sentence ends "Save anyway to keep it." The second click saves. The pause resets when the languages left behind change |

### What does most of your work (80/20, v3.108.0)

The Analytics section that ranks snippets or prompts by uses and splits off the few that reach 80% of them. No new tokens: key bars use `--activity-4`, the rest `--activity-1`; the device split draws Computer in `primary`, Phone in `--activity-2` (on the phone `rgba(27,79,216,.40)`, the heatmap's second step) and Before tracking in `line`. Each part also carries an icon (monitor, phone, history) and its percentage, so colour never carries the meaning alone. The dashboard offers the chart behind **Show chart**; the phone shows the list only.

### Pomodoro timer (v3.111.0)

The extension's Pomodoro timer ("focus" inside the code). **Popup:** the clock is the first header icon (`.ic-btn`); while the timer runs it widens into a pill on `primary-bg` with the time left in `primary` (`24:59`, `Break 4:12`, `Paused`), so the state reads in words, never by colour alone. The **Pomodoro timer** pane uses the Settings pane header, with "The Italian way to boost productivity" under the title in `fs-11` `ink-muted`, and two columns on the golden ratio (`1.618fr 1fr`): the timer card on the left (`r-2xl`, `shadow-sm`, phase eyebrow in `primary`, clock at `fs-32`, 40 px buttons with one `primary` action per state), the counts table and the timer settings (Detox day among them) on the right, and the popup's footer bar (`.lfoot`) with the credit to Francesco Cirillo in `fs-10` `ink-muted`, the saint line's style. The extra-break question sits in a `primary-bg` box under the buttons; the 6 hour and detox day reminder uses the amber ground of the unused-asset notice. **Break screen:** a modal `<dialog>` in a shadow root on every web page, full viewport on `--sb-scrim-strong`, with one white card (`r-2xl`, `shadow-xl`, max 420 px) holding the eyebrow, the clock, the warning, the idea and the **Skip this break** text button. **Detox day pictures:** the Detox day section sits under the timer card, its thumbnail (the first picture) a golden rectangle of 89 x 55 px (two Fibonacci numbers, dashed `line-2` frame while empty) with the count beside it; the picture page (`extension/focus/photo.html`) is one 560 px card with the gallery in a `1.618/1` frame, up to 5 pictures (a Fibonacci number; 8 was tried and was too many). On the detox day the pictures fill the break screen and the popup's Start call behind the same white card. Every picture shows whole (`object-fit:contain`), never cropped, over a blurred copy of itself (`object-fit:cover`, 34 px blur, 55% opacity on the `--sb-ink` ground) that fills the bands it leaves. **Carousel** (`extension/shared/focus-carousel.js`, built once for all three places): with more than one picture, a control pill sits at the bottom centre on `--sb-toast-bg` with white (`--sb-bg`) previous and next arrows (36 px), one dot per picture (24 px target, 8 px dot, `aria-current` at full opacity, the others at 45%) and a pause button; the slides cross-fade in 600 ms and advance every 7 seconds, held while the pill is hovered or focused and off for `prefers-reduced-motion`. One picture shows no controls. Focus rings are white on the pill. No other new tokens. **Phone (`/mobile/`):** one column under the library band, in the mobile tokens: the clock at 55 px, buttons 48 px, every target at least 44 px, gaps of 8, 13 and 21 px, the 89 x 55 px thumbnail and the `1.618/1` picture frame. While the timer runs, the time left floats above the bottom bar in a white pill. The break screen and the detox day call are full-page modal dialogs on the same scrim. The carousel is the generated copy, its token names mapped on `.sbc`, its arrows and dots raised to 44 px for a thumb.

### Context panel: what to add, and search

The extension's Add context panel (`extension/content/memory-picker.js`, drawn in a shadow root on AI chat sites, so its colours are the literal token values) carries two rows between its title and its list. No new tokens.

| Part | Value |
| --- | --- |
| Choice | **Prompts**, **Brains**, **Both**: one track (`#F2F2F7`, 8 px radius, 2 px inset) of three equal 26 px parts. The chosen part is a raised white pill (6 px radius, a 1 px shadow) in bold `primary`; the others are medium `#3A3A3C`. A radio group: the arrow keys move the choice, focus shows a 2 px `primary` ring. The choice never rests on colour alone |
| Search box | 30 px, 1 px `line` border, 8 px radius, 13 px text; `primary` border with a 2 px `primary-bdr` ring when focused. Its placeholder names what the choice searches |
| Usually with | A Brain item ticked because it usually goes in with a prompt carries a pill beside its **Brain** tag: `primary` on `primary-bg`, 9 px bold, `r-pill`, reading **Usually with** and the prompt's name, cut with an ellipsis at 190 px, the full sentence on hover. The reason is in words, never in colour alone |
| Height | 412 px at most (340 for title, list and footer as before, plus the two rows). While the panel is open the list keeps the tallest height it has had, so the search box never moves under the cursor |

### Prompt menu: own prompts first, built-in ones folded (2026-11)

The in-page `"""` menu (`extension/content/content.js`, `#sb-trigger-picker`, shared with the `::` snippet menu) lists the person's own prompts first. No new tokens.

| Part | Value |
| --- | --- |
| Folded row | The last row, under a 1 px `line` rule: **Built-in prompts** in 13 px medium `ink-muted`, then the count and a 14 px chevron down in the heading grey (`#A1A1AA`). It is a row like the others (same padding, hover and `primary-bg` highlight) and is reached with the arrow keys. Shown only when the person has prompts of their own and nothing is typed |
| Hint | The header hint follows the highlighted row: **Tab / Enter to open** on the folded row, **Tab / Enter to insert** on every other |
| Opened | The built-in prompts take the row's place under a **Built-in prompts** heading (10 px bold uppercase, the menu's heading style), the first one highlighted and the heading brought to the top of the list. It stays open until the menu closes |
| Typing | Looks through both lists. Own matches come first, built-in matches under the same heading |
| No own prompts | The built-in prompts are listed directly, with no row and no heading |
| Above the cursor | A menu with no room below is held by its bottom edge, so a short list sits against the line being typed and a list that opens grows upward. Both menus |

### Settings page in the Analytics shell (v3.115.0)

Settings wears the Analytics page's shell. The section switch (**Account**, **Security**, **Integrations**) is the same `Segmented` control as the Analytics period picker, in the `PageHeader` action slot; the header's description names what the open section holds. `?tab=security` still opens on Security. From `xl` the Account section is two columns on the golden ratio (`minmax(0,1.618fr) minmax(0,1fr)`, `items-start`, `gap-5`): who you are and what the dashboard shows on the left (Account, Company branding, Santo del Giorno), how snippets are inserted on the right (Triggers & Prefix, Insert automatically, Unused snippets and prompts), then the FiboToken exchange rate, chosen so the two columns end within about 80 px of each other. Delete account stays last, full width, `mt-6` below, and is the one card in the danger tint: `danger-bg` fill, `danger` border at 30%, footer rule at 20%, and its button a white `card` pill with `danger` text. Security puts Password full width, then Your devices and Recent login activity on the same golden columns. Below `xl` every section is one column in the same order. Card titles carry no icon, like the Analytics section cards. While the profile loads, the Account section shows two `animate-pulse` blocks in the column grid; when it cannot load, `LoadErrorCard` (shared with Analytics) says so with **Try again**. No new tokens.

### Business Intelligence: keyword sphere and Beta tag (v3.117.0)

The Business Intelligence page shows the topics it will cover as a sphere of words above the chess board (`components/shared/KeywordSphere.tsx`). The words sit on a Fibonacci sphere (golden angle spacing) of 180 px radius inside a `1.618/1` box 700 px wide, tilted forward 0.35 rad, and turn once every 34 seconds. Sizes step on the golden ratio through Fibonacci numbers: 13 px medium `ink-muted`, 21 px semibold `ink`, 34 px bold `primary`. Depth scales a word from 0.62 to 1 and fades it from 28% to full opacity, transform and opacity only. Visual only, nothing is clickable; the words stay a labelled list for screen readers. Under `prefers-reduced-motion` the sphere stays still in the same box. In the sidebar the entry carries a **Beta** tag: a `r-pill` in `sand` with `sand-ink` text, 10 px semibold uppercase, pushed to the row's right edge.

### FiboToken exchange rate (2026-11)

The rate shows on five surfaces, in one wording: **Current exchange rate**, a **Variable rate** chip, "1 FiboToken = €0.01" (read aloud as "is worth"), an example ("€25 = 2,500 FiboTokens"), the day the rate was set, the disclaimer, and, until the day packs go on sale, "FiboToken packs go on sale on January 1, 2027."

**One rate file.** `app/src/config/fiboTokenRate.json` holds the rate, the example amount, the day the rate was set and the first day of sale. To change the rate (about every three months), edit that file and run `node scripts/sync-fibotoken-rate.js`: it writes the phone's and the extension's generated `FIBOTOKEN_RATE` blocks, the landing page's `data-rate` slots, the pricing page's `PRICING` values and slots, and the Italian and Spanish spellings in the locale files, then rebuilds the translated pages. `--check` is the CI gate, and it also pins the disclaimer to the dashboard's wording (`app/src/lib/fiboTokenRate.ts`). Never type the rate into a page by hand.

No new tokens on any surface. The chip is the pricing page's: `primary` text on `primary-bg`, `r-pill`, with an up-down arrow so the meaning is never colour alone.

- **Dashboard** (`features/settings/FiboTokenRatePanel.tsx`): a card in Settings > Account, last in the right column (moved out of the sidebar at Valentina's request, 2026-11-11; there it keeps the two columns within 76 px of each other at 1440 px). The standard settings `Card`, then the rate in a `bg` well with a 4 px `primary` top edge (mono, the euro value at 24 px extrabold in `primary`) with the chip on the right, then the example and the date on two lines with a ghost **Rate details** button beside them. It opens one `Dialog` (520 px): the rate at display size in the same well, the example and the date as two `bg-alt` cells on the golden ratio (`1.618fr 1fr`, measured 283 : 175), the disclaimer, and **See the packs** (primary, opens the pricing page in a new tab). Closing hands focus back to Rate details. The sidebar carries nothing of it.
- **Extension popup** (`#cfg-rate` in `extension/popup/popup.html`, drawn by `renderRate()` from the generated `extension/shared/fibotoken-rate.js`): the last section of Settings, above Sign out, in the pane's own row style: the coins icon and **FiboToken exchange rate** at 11 px semibold, the chip on the right, then a `bg-muted` box with a 3 px `azure` top edge holding "1 FiboToken = €0.01" (mono, the value at `fs-20` extrabold in `azure`) and a 32 px **Rate details** button. It opens the rest in place (`aria-expanded`): the example and the date, the disclaimer as a `set-note`, the on-sale line, and a full-width 44 px **See the packs** button that opens the pricing page in a new tab. No new tokens.
- **Phone** (`#home-rate` in `app/public/mobile/index.html`): a pill at the foot of Home, after **Your Brains**: `card`, `border`, 24 px radius, 48 px tall, the rate at 14 px bold with the chip and a chevron. A tap opens it in place over 300 ms (`grid-template-rows`, not at all under `prefers-reduced-motion`): the rate at 55 px mono in `primary`, the example, the date, the disclaimer and a 48 px **See the packs** button, with gaps of 8 and 13 px. Once open it scrolls clear of the bottom bar. Below 350 px the chip drops under the rate.
- **Landing homepage** (`.rate-pill`, `.rd-*`): a white pill (`card`, `border`, `r-pill`, 44 px) under "See the pricing page for allowances and rates" in the dark closing section; it opens a 520 px window (`card`, 4 px `primary` top edge, `r`, the contact window's backdrop and motion) with the same content and **See the packs**. On phones the window sits at the bottom of the screen. Escape and a click outside close it, Tab stays inside, focus returns to the pill.
- **Pricing page**: the rate card gains a **Rate details** button (`r-pill`, `border`, `primary` text, 44 px) that opens the same window, taken from the homepage as the shared `rate`, `rate-css` and `rate-js` fragments; a click anywhere on the card does the same. There **See the packs** scrolls to the plans.

### Language choice (2026-11)

The globe in the dashboard's top bar, left of the theme switch, and the Language card in Settings > Account.

| Part | Rule |
|---|---|
| Trigger | 32 px high, 10 px radius, 1 px `line` border on `bg-alt`, a 14 px globe and the language code in 12 px semibold (`EN`, `IT`); `ink-muted` in English, `primary` once another language is on. In Settings the same trigger shows the language's own name. While Google loads, the globe is a spinner |
| Menu | 288 px wide, up to 420 px high, 12 px radius, `card` with a 1 px `line` border, under the trigger and right-aligned, above it when the room below is short |
| List | Search box first. English ("Original") on top, then the browser's own languages, a hairline, then every language A to Z. Each row shows the language's own name with the English name in `ink-subtle` beside it; the chosen one is `primary` on `primary-light` with a check. Names are never translated |
| Footer | 11 px `ink-subtle`: "Translated by Google. Your snippets, prompts and Brains stay as you wrote them." A failure shows above it in `danger` |

### Refer a friend (2026-11)

A row near the foot of the dashboard sidebar, between the rotating sentence and the account block, in the nav row style: a gift icon and **Refer a friend**. It opens one `Dialog` (640 px, `features/referral/ReferFriendDialog.tsx`). While the feature is switched off the row is dimmed to 60%, carries a 12 px lock on its right edge and the tooltip "Available soon", and opens nothing (the locked-control pattern of `components/shared/ProSoon.tsx`). Collapsed, the rail shows the icon alone and the tooltip names the row.

- **Gift card and steps.** One row split as a golden rectangle beside a square (`minmax(0,1.618fr) minmax(0,1fr)`, measured 352 by 218 beside 218): the card on the left, **How it works** on the right. The card is `aspect-ratio:1.618/1`, `r-card`, a `primary` to `primary-dark` gradient with `shadow-md`, white text: the Fibonax T, the wordmark at 26 px bold, a white **Pro** tag with `primary` text, "FULL ACCESS FOR 1 MONTH" at 11 px semibold uppercase, and a "Gifted by" pill (white at 16%). Behind it runs the Fibonacci spiral: quarter arcs through squares of 21, 13, 8, 5, 3, 2 and 1, a white line at 16% opacity. The three steps are numbered in 20 px `primary-light` circles with `primary` digits.
- **Link.** A read-only box in mono 13 px that selects itself on focus, and a primary **Copy** button that reads **Copied** with a tick for 2 seconds. A line under it says when all 3 places are taken, or how to copy by hand when the browser refuses.
- **Friends who joined.** A bordered list, one row per friend: a 28 px round icon (a tick on `primary-light` when the free month was earned, a clock while there is time, a cross when the time ran out), the masked address, and one line of plain words, so the meaning is never the colour or the icon alone. The count on the right reads "2 of 3 places taken". With nobody yet: one `bg-alt` line.
- **A friend's code.** Offered only to a new account that has not joined through a link: a text link, **Did a friend invite you?**, opens a labelled box and a ghost **Add** button; what the server answers shows under it in `danger`.
- **Sign-up page.** A visitor who arrived through a link reads one line above the method tabs: a gift icon and the rule, on `primary-light`, `r`.

Loading shows the card and the steps at once, with a spinner where the link will be; a failed read says so in a `danger-bg` box with **Try again**. Closing hands focus back to the sidebar row. No new tokens.

### Brain Atlas (2026-11)

The Brains page can show its Brains in orbit in place of the cards (`app/src/features/memory/atlas/`): a head seen from the front, the brain inside it as a glowing mesh, the Fibonax hub at its centre and each Brain circling it like a planet with its items as moons. Valentina designed it as a concept page and asked for it in the dashboard on 2026-11-22, dark as in the concept on every theme. It is the second **night surface**: the block carries `data-surface="night"` and the class `brain-atlas`, which swaps the night black for a deep navy and defines the colours the canvas draws with (`app/src/index.css`). The canvas reads them through `readAtlasPalette`; no component names a colour.

| Token | Value | Usage |
| --- | --- | --- |
| `bg` | `#050912` | The stage's ground, lit by `bg-alt` in a soft radial light |
| `bg-alt` | `#0A1222` | Hovered row |
| `card` | `#08101E` | The panel, the Pause button, the tooltip |
| `line` | `#0C2A33` | Hairlines (the glow at 14% on the ground) |
| `ink` | `#DBE8F5` | Text (15.3:1 on `card`) |
| `ink-muted` | `#8FA3BF` | Secondary text (7.4:1) |
| `ink-subtle` | `#7F95B3` | Eyebrows, hints, counts (6.2:1) |
| `--atlas-ground` | `5, 9, 18` | The strip behind a label, the rim around a planet or a moon |
| `--atlas-glow` | `55, 243, 255` | Mesh lines, the light inside the lobes, the grid |
| `--atlas-spark` | `150, 245, 255` | Lit mesh, the brain's outline, moons and their rings |
| `--atlas-mesh` | `205, 246, 255` | Mesh points |
| `--atlas-fibre` | `232, 246, 255` | The hub and the head's outline |
| `--atlas-gold` | `255, 194, 75` | Brains, orbits, links to the hub, the dot before a Brain's name, focus rings (11.8:1 on `card`) |
| `--atlas-gold-light` | `255, 222, 155` | The golden spiral, far points, trails, Brain names (15.3:1 on the ground) |
| `--atlas-muted` | `143, 163, 191` | The item count under a Brain's name (7.7:1) |

The `--atlas-*` values are written as `r, g, b`, so one token serves every opacity, on the canvas and in a class (`rgb(var(--atlas-gold))`). Gold is the atlas's second colour on purpose: it is the golden ratio's, and it marks what a person made (the Brains) against the cyan of the brain itself.

- **Atlas button.** A `FilterButton` on the right of the Brains bar, between Sort and Trash: the orbit icon and **Atlas**, `aria-pressed`, the bar's active look (`primary` on `primary-light`) while on. Sort is left out while the atlas is on, because the orbits have their own order. The choice is kept per device (`brainAtlasOn` in `uiStore`). Only Brains have it: snippets and prompts do not orbit a hub.
- **Shape.** One block, `r-card` (16 px), 1 px `line`, in the slot of the card grid. Two columns on the golden ratio, `minmax(0,1.618fr) minmax(0,1fr)` (measured 679 : 420 at 1440 px, 422 : 261 at 1024 px): the picture on the left, the panel on the right. At least `clamp(440px, 100vh - 176px, 987px)` tall (724 px at 1440 × 900), and taller when the panel needs it: the panel never scrolls (Valentina, 2026-11-22: "delete the small scroll bar", "make it bigger"). As the atlas appears, the page scrolls it fully into view (`scroll-margin-bottom` 24 px), with the Brains bar and its Atlas button still showing above it at every size from 1280 × 720. The canvas is absolute inside its box: its pixel size must never feed back into the block's height.
- **Geometry.** Each orbit is a Kepler ellipse with the hub at one focus (eccentricity 0.16), quicker near the hub, its lap time by the third law. The far point of every orbit lies on a golden spiral that grows 1.618 times with each quarter turn, with the numerals 8, 13, 21, 34 at the quarter turns. The first Brain made keeps the closest orbit. Up to 13 Brains (a Fibonacci number) are in orbit; with more, the 13 updated last. Items are moons: seven on a first ring, nine on a second turning the other way, a dotted belt for the rest. `src/__tests__/brainAtlas.test.ts` pins these rules.
- **Labels on the picture.** The dashboard's mono stack: a Brain's name at 12 px in capitals with its item count at 10 px under it, both on a strip of the ground. With more than 8 Brains, or on a stage under three quarters of full size, the name stands alone. A label sits under its planet and moves above or beside it when that spot is taken; with no side free it fades out until there is room, so labels never cover each other. The Brain in play always shows its name.
- **Panel.** `card` with a `line` left edge, 20 px inset, 12 px gaps. Eyebrows at 11 px semibold uppercase `ink-subtle`, the title at 16 px semibold `ink`, text at 12 px `ink-muted`. Brains are rows: a gold dot, the name, the count in `ink-subtle`, `bg-alt` when pointed at. A Brain's items carry a `--atlas-spark` dot; the list stops at 13 with "and N more". Actions sit at the foot: **Open Brain** (primary, `sm`) and **Back** (ghost, `sm`). The panel has no scroll bar: when it is longer, the whole block grows.
- **Opening.** Each time the atlas appears it opens in about 3.4 seconds (Valentina asked for "a wow effect" on the first visit, after Obsidian): the hub lights up with a flash and a ring of light leaves it, a wave runs out from the hub through the brain, the camera pulls back from the hub to the whole head, the golden spiral draws itself outwards, then the Brains fly out to their orbits one after another, closest first, each running a little past its orbit, settling back and sending out a ripple, its items flying out after it and its name last. The panel's lines rise into place in step (`atlas-rise`, 520 ms), each row as its Brain lands. The timing lives in `atlasIntro.ts` and is pinned by the tests. Under `prefers-reduced-motion` the atlas opens already in place.
- **Highlight.** As in a graph of notes: pointing at a Brain lights it, its orbit, its line to the hub and a line to each of its items, while every other Brain fades back. The fades ease in and out (`FADE_RATE`, about a tenth of a second) instead of jumping, even while paused. The pointer turns into a hand over anything that can be clicked.
- **Motion.** The orbits turn, the mesh fires and gold packets leave the hub. Pointing at the picture holds the orbits still. **Pause** and **Play** (ghost `sm` on `card`, top right of the picture) stop and start everything, the opening included; under `prefers-reduced-motion` the atlas starts paused.
- **Access.** The canvas is `role="img"` with a description that names the Brains in orbit. Everything it shows is reachable from the panel, whose rows are buttons. Focus rings are 2 px `--atlas-gold`: `primary` is under 3:1 on the navy. Every name and description carries `translate="no"`. Escape puts the panel back on its overview.
