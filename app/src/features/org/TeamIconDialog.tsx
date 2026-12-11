import { useRef, useState } from 'react';
import { AlertCircle, UploadCloud } from 'lucide-react';
import { cn } from '@/lib/utils';
import { COVER_INPUT_ACCEPT, validateCoverSource } from '@/lib/branding';
import { findTeamIcon, isUploadedTeamIcon, TEAM_ICONS, teamIconPath } from '@/lib/teamIcons';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useOrgStore } from '@/stores/orgStore';
import { useUiStore } from '@/stores/uiStore';

interface TeamIconDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where the keyboard focus goes back to when the window closes. */
  opener: React.RefObject<HTMLButtonElement | null>;
}

/**
 * The team icon window (TEAM-ICON-001), admins only: pick one of the
 * ready-made icons, or upload the team's own picture. One value per team,
 * so everyone in the team sees the same icon.
 */
export function TeamIconDialog({ open, onOpenChange, opener }: TeamIconDialogProps) {
  const icon = useOrgStore((s) => s.activeOrg?.icon ?? null);
  const setIcon = useOrgStore((s) => s.setIcon);
  const uploadIcon = useOrgStore((s) => s.uploadIcon);
  const showToast = useUiStore((s) => s.showToast);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const picked = findTeamIcon(icon);
  const uploaded = isUploadedTeamIcon(icon);

  /** Run one change; close with a note when it lands, say why when it does not. */
  async function run(change: () => Promise<void>, done: string) {
    setBusy(true);
    setError(null);
    try {
      await change();
      onOpenChange(false);
      showToast(done);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change the team icon.');
    } finally {
      setBusy(false);
    }
  }

  function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const invalid = validateCoverSource(file);
    if (invalid) {
      setError(invalid);
      return;
    }
    void run(() => uploadIcon(file), 'Team icon updated');
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        if (next) setError(null);
        onOpenChange(next);
      }}
    >
      <DialogContent
        className="max-w-md"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          opener.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Team icon</DialogTitle>
          <DialogDescription>Everyone in the team sees the same icon.</DialogDescription>
        </DialogHeader>

        <div>
          <p className="mb-2 text-[13px] font-semibold text-ink">1. Pick one</p>
          <div className="grid grid-cols-6 gap-2">
            {TEAM_ICONS.map((i) => {
              const active = icon === i.key;
              return (
                <button
                  key={i.key}
                  type="button"
                  onClick={() => void run(() => setIcon(i.key), 'Team icon updated')}
                  disabled={busy}
                  aria-pressed={active}
                  aria-label={i.label}
                  title={i.label}
                  className={cn(
                    'aspect-square overflow-hidden rounded-[10px] border border-line transition-transform hover:scale-[1.04] disabled:opacity-60',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ring-offset-2 ring-offset-card',
                    active && 'ring-2 ring-primary',
                  )}
                >
                  <img
                    src={teamIconPath(i.key)}
                    alt=""
                    draggable={false}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                </button>
              );
            })}
          </div>
          <p className="mt-2 min-h-[18px] text-xs text-ink-subtle">
            {picked
              ? `Chosen: ${picked.label}`
              : uploaded
                ? 'Chosen: your own picture'
                : 'Point at an icon to see its name.'}
          </p>
        </div>

        <div className="border-t border-line pt-4">
          <p className="mb-2 text-[13px] font-semibold text-ink">2. Or use your own</p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-[10px] border border-dashed border-line px-3 py-2 text-[12.5px] font-medium text-ink-muted transition-colors hover:border-primary hover:text-primary disabled:opacity-60"
            >
              <UploadCloud className="h-4 w-4" aria-hidden="true" />
              {busy ? 'Working…' : 'Upload image'}
              <span className="text-[11px] font-normal text-ink-subtle">PNG/JPG/WebP · 1 MB</span>
            </button>
            {icon !== null && (
              <button
                type="button"
                onClick={() => void run(() => setIcon(null), 'Team icon removed')}
                disabled={busy}
                className="ml-auto rounded-[8px] px-2 py-1.5 text-[12.5px] font-semibold text-ink-subtle transition-colors hover:text-danger disabled:opacity-60"
              >
                Remove icon
              </button>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept={COVER_INPUT_ACCEPT}
            onChange={onPickFile}
            className="hidden"
            aria-label="Upload team icon"
          />
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-[10px] border border-danger/30 bg-danger/5 p-3 text-xs text-danger">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
