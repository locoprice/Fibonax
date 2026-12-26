import { create } from 'zustand';
import { applyTheme, getStoredTheme, type ThemePreference } from '@/lib/theme';
import { loadSaintEnabled, saveSaintEnabled } from '@/lib/saintOfDay';
import type { LibrarySection } from '@/features/library/catalogue';
import type { PromptSeed } from '@/lib/joinItems';
import type { SnippetLanguage } from '@/types/database';
import type { SnippetFormValues } from '@/types/schemas';

// Cross-cutting UI state. Kept separate from feature stores to avoid coupling
// the snippet panel state with global modals or theme toggles in the future.

/** The one button a toast can carry, such as Undo. */
export interface ToastAction {
  label: string;
  onClick: () => void;
}

interface UiStore {
  // Create-snippet dialog (triggered by the header "New snippet" button)
  newSnippetOpen: boolean;
  openNewSnippet: () => void;
  closeNewSnippet: () => void;
  /**
   * What the create dialog opens with instead of an empty form, unsaved: a
   * joined snippet from the Suggestions on Analytics. The dialog takes it once.
   */
  newSnippetSeed: SnippetFormValues | null;
  openNewSnippetFrom: (seed: SnippetFormValues) => void;

  // Edit-snippet dialog (triggered by clicking a table row)
  editSnippetId: string | null;
  /** The language the editor opens on; null opens the row's own language. */
  editSnippetLanguage: SnippetLanguage | null;
  openEditSnippet: (id: string, language?: SnippetLanguage) => void;
  closeEditSnippet: () => void;

  // Create-prompt dialog (triggered by the header "New prompt" button)
  newPromptOpen: boolean;
  openNewPrompt: () => void;
  closeNewPrompt: () => void;
  /** The prompt twin of `newSnippetSeed`. */
  newPromptSeed: PromptSeed | null;
  openNewPromptFrom: (seed: PromptSeed) => void;

  // Edit-prompt dialog (triggered by clicking a prompt card)
  editPromptId: string | null;
  openEditPrompt: (id: string) => void;
  closeEditPrompt: () => void;

  // Prompt preview modal — shows assembled blocks + copy button
  promptPreviewId: string | null;
  openPromptPreview: (id: string) => void;
  closePromptPreview: () => void;

  // Draft preview — assembles blocks without requiring a saved prompt (create mode)
  promptDraftContent: string | null;
  openPromptDraftPreview: (content: string) => void;
  closePromptDraftPreview: () => void;

  // Version history panel — opened by clicking History on any snippet row
  historySnippetId: string | null;
  openHistory: (id: string) => void;
  closeHistory: () => void;

  // Label manager dialog — opened from the label filter on Snippets or Prompts
  labelManagerOpen: boolean;
  openLabelManager: () => void;
  closeLabelManager: () => void;

  // "Getting Started" onboarding modal (sidebar button + auto-shown once)
  onboardingOpen: boolean;
  openOnboarding: () => void;
  closeOnboarding: () => void;

  // Starter library window, opened for one section from its page header or
  // its empty state. Each page mounts one window, so this holds which asked.
  libraryOpen: LibrarySection | null;
  openLibrary: (section: LibrarySection) => void;
  closeLibrary: () => void;

  // Transient toast notification (auto-dismissed by the Toast component).
  // `action` adds one button, such as Undo, and keeps the toast up longer.
  toast: { message: string; type: 'success' | 'error'; action?: ToastAction } | null;
  showToast: (message: string, type?: 'success' | 'error', action?: ToastAction) => void;
  clearToast: () => void;

  // Theme preference — persisted to localStorage, applied to <html data-theme>
  theme: ThemePreference;
  setTheme: (pref: ThemePreference) => void;

  // Snippet editor's live preview panel — a per-device layout preference, so a
  // narrow screen can put it away and keep it away.
  snippetPreviewOpen: boolean;
  setSnippetPreviewOpen: (open: boolean) => void;

  // Snippets folder rail — same kind of per-device preference. The rail costs
  // the table 272px, which a 1024px screen cannot spare, so it starts closed
  // on a narrow one and open on a wide one until the user says otherwise.
  foldersRailOpen: boolean;
  setFoldersRailOpen: (open: boolean) => void;

  // Workspace sidebar, collapsed to a rail of icons to give the canvas more
  // width. Same kind of per-device layout preference as the folder rail;
  // persisted so a screen that needs the room keeps it. Starts expanded.
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;

  // The "Santo del Giorno" line in the footer. A per-device switch in Settings,
  // on until turned off. It lives here so the footer and the Settings switch
  // follow each other live. The Christmas countdown beside it has no switch.
  saintOfDayEnabled: boolean;
  setSaintOfDayEnabled: (on: boolean) => void;

  // The Brains page shows its Brains as cards, or in orbit as the Brain Atlas.
  // A per-device choice made with the Atlas button in the page's bar, kept so
  // the page opens the way it was left. Cards until someone asks for the atlas.
  brainAtlasOn: boolean;
  setBrainAtlasOn: (on: boolean) => void;
}

const BRAIN_ATLAS_KEY = 'fibonax-brain-atlas';

// Same storage guard as the helpers below: a blocked store throws on access
// and the vitest 'node' environment has no localStorage.
function getStoredBrainAtlasOn(): boolean {
  try {
    return localStorage.getItem(BRAIN_ATLAS_KEY) === 'on';
  } catch {
    return false;
  }
}

function storeBrainAtlasOn(on: boolean): void {
  try {
    localStorage.setItem(BRAIN_ATLAS_KEY, on ? 'on' : 'off');
  } catch {
    // Storage unavailable: the preference is per-device convenience only.
  }
}

const PREVIEW_KEY = 'sprintbrain-snippet-preview';

// Same storage guard as getStoredTheme: a browser with site data blocked throws
// on access, and the vitest 'node' environment has no localStorage at all.
// Open is the default, since the preview is the reason the panel exists.
function getStoredPreviewOpen(): boolean {
  try {
    return localStorage.getItem(PREVIEW_KEY) !== 'closed';
  } catch {
    return true;
  }
}

function storePreviewOpen(open: boolean): void {
  try {
    localStorage.setItem(PREVIEW_KEY, open ? 'open' : 'closed');
  } catch {
    // Storage unavailable — the preference is per-device convenience only.
  }
}

const FOLDERS_RAIL_KEY = 'sprintbrain-folders-rail';

// The width below which the rail costs more than it gives: the snippets table
// needs ~967px and a 1280px window leaves it 667px with the rail open.
const FOLDERS_RAIL_MIN_WIDTH = 1280;

// No stored answer means no opinion yet, so the viewport decides. Once the user
// toggles it the stored value wins at every width — a deliberate choice should
// not be undone by resizing a window.
function getStoredFoldersRailOpen(): boolean {
  try {
    const stored = localStorage.getItem(FOLDERS_RAIL_KEY);
    if (stored === 'open') return true;
    if (stored === 'closed') return false;
  } catch {
    // fall through to the viewport default
  }
  try {
    return window.matchMedia(`(min-width: ${FOLDERS_RAIL_MIN_WIDTH}px)`).matches;
  } catch {
    return true;
  }
}

function storeFoldersRailOpen(open: boolean): void {
  try {
    localStorage.setItem(FOLDERS_RAIL_KEY, open ? 'open' : 'closed');
  } catch {
    // Storage unavailable — the preference is per-device convenience only.
  }
}

const SIDEBAR_KEY = 'sprintbrain-sidebar-collapsed';

// Mirrors the folder-rail helpers: a blocked store throws on access and the
// vitest 'node' environment has no localStorage. Expanded is the default.
function getStoredSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === 'collapsed';
  } catch {
    return false;
  }
}

function storeSidebarCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(SIDEBAR_KEY, collapsed ? 'collapsed' : 'expanded');
  } catch {
    // Storage unavailable: the preference is per-device convenience only.
  }
}

export const useUiStore = create<UiStore>((set) => ({
  newSnippetOpen: false,
  openNewSnippet: () => set({ newSnippetOpen: true, newSnippetSeed: null }),
  closeNewSnippet: () => set({ newSnippetOpen: false, newSnippetSeed: null }),
  newSnippetSeed: null,
  openNewSnippetFrom: (seed) => set({ newSnippetOpen: true, newSnippetSeed: seed }),

  editSnippetId: null,
  editSnippetLanguage: null,
  openEditSnippet: (id, language) =>
    set({ editSnippetId: id, editSnippetLanguage: language ?? null }),
  closeEditSnippet: () => set({ editSnippetId: null, editSnippetLanguage: null }),

  newPromptOpen: false,
  openNewPrompt: () => set({ newPromptOpen: true, newPromptSeed: null }),
  closeNewPrompt: () => set({ newPromptOpen: false, newPromptSeed: null }),
  newPromptSeed: null,
  openNewPromptFrom: (seed) => set({ newPromptOpen: true, newPromptSeed: seed }),

  editPromptId: null,
  openEditPrompt: (id) => set({ editPromptId: id }),
  closeEditPrompt: () => set({ editPromptId: null }),

  promptPreviewId: null,
  openPromptPreview: (id) => set({ promptPreviewId: id }),
  closePromptPreview: () => set({ promptPreviewId: null }),

  promptDraftContent: null,
  openPromptDraftPreview: (content) => set({ promptDraftContent: content }),
  closePromptDraftPreview: () => set({ promptDraftContent: null }),

  historySnippetId: null,
  openHistory: (id) => set({ historySnippetId: id }),
  closeHistory: () => set({ historySnippetId: null }),

  labelManagerOpen: false,
  openLabelManager: () => set({ labelManagerOpen: true }),
  closeLabelManager: () => set({ labelManagerOpen: false }),

  onboardingOpen: false,
  openOnboarding: () => set({ onboardingOpen: true }),
  closeOnboarding: () => set({ onboardingOpen: false }),

  libraryOpen: null,
  openLibrary: (section) => set({ libraryOpen: section }),
  closeLibrary: () => set({ libraryOpen: null }),

  toast: null,
  showToast: (message, type = 'success', action) => set({ toast: { message, type, action } }),
  clearToast: () => set({ toast: null }),

  theme: getStoredTheme(),
  setTheme: (pref) => {
    applyTheme(pref);
    set({ theme: pref });
  },

  snippetPreviewOpen: getStoredPreviewOpen(),
  setSnippetPreviewOpen: (open) => {
    storePreviewOpen(open);
    set({ snippetPreviewOpen: open });
  },

  foldersRailOpen: getStoredFoldersRailOpen(),
  setFoldersRailOpen: (open) => {
    storeFoldersRailOpen(open);
    set({ foldersRailOpen: open });
  },

  sidebarCollapsed: getStoredSidebarCollapsed(),
  setSidebarCollapsed: (collapsed) => {
    storeSidebarCollapsed(collapsed);
    set({ sidebarCollapsed: collapsed });
  },

  saintOfDayEnabled: loadSaintEnabled(),
  setSaintOfDayEnabled: (on) => {
    // A browser that refuses the write still follows the switch for this visit.
    saveSaintEnabled(on);
    set({ saintOfDayEnabled: on });
  },

  brainAtlasOn: getStoredBrainAtlasOn(),
  setBrainAtlasOn: (on) => {
    storeBrainAtlasOn(on);
    set({ brainAtlasOn: on });
  },
}));
