import { CalendarCheck, Coins, Infinity as InfinityIcon, Lock, MonitorSmartphone, Receipt, Zap } from 'lucide-react';
import { ProBadge } from '@/components/shared/ProBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { BILLING_OPEN, BILLING_TEXT, PRO_AI_TOOLS, PRO_PRICE_TEXT } from '@/lib/billing';
import { CheckItem, Named } from '@/features/settings/billingParts';

const TRUST = [
  { icon: Lock, text: BILLING_TEXT.trust.secure },
  { icon: Zap, text: BILLING_TEXT.trust.instant },
  { icon: Receipt, text: BILLING_TEXT.trust.invoice },
  { icon: CalendarCheck, text: BILLING_TEXT.trust.cancel },
] as const;

const UNLIMITED = [
  { icon: InfinityIcon, text: BILLING_TEXT.unlimited.uses },
  { icon: MonitorSmartphone, text: BILLING_TEXT.unlimited.places },
  { icon: Coins, text: BILLING_TEXT.unlimited.fiboTokens },
] as const;

interface ProUpgradeCardProps {
  /** The payment page is being fetched. */
  opening: boolean;
  /** Any billing page is being fetched: no second click. */
  disabled: boolean;
  onUpgrade: () => void;
}

/** The Pro offer a Free or lapsed account sees: price, button, what to expect, what Pro gives. */
export function ProUpgradeCard({ opening, disabled, onUpgrade }: ProUpgradeCardProps) {
  return (
    <Card className="border-t-4 border-primary border-t-primary shadow-md">
      <div className="grid gap-5 p-6">
        <div>
          <ProBadge />
          <h3 className="mt-3 text-[21px] font-extrabold leading-tight tracking-tight text-ink">
            <Named text={BILLING_TEXT.proHeadline} />
          </h3>
          <p className="mt-1 text-sm text-ink-muted">
            <Named text={BILLING_TEXT.proLead} />
          </p>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="flex items-baseline gap-1.5">
              <span className="text-[34px] font-extrabold leading-none tabular-nums tracking-tight text-ink">
                {PRO_PRICE_TEXT}
              </span>
              <span className="text-sm text-ink-muted">{BILLING_TEXT.perMonth}</span>
            </p>
            <p className="mt-1.5 text-sm text-ink-muted">{BILLING_TEXT.priceNote}</p>
          </div>
          <Button
            type="button"
            size="lg"
            disabled={!BILLING_OPEN || disabled}
            onClick={onUpgrade}
            className="w-full focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-card sm:w-auto sm:min-w-[233px]"
          >
            {opening ? (
              BILLING_TEXT.opening
            ) : (
              <span>
                <Named text={BILLING_OPEN ? BILLING_TEXT.upgrade : BILLING_TEXT.upgradeSoon} />
              </span>
            )}
          </Button>
        </div>

        <ul aria-label={BILLING_TEXT.trustLabel} className="grid gap-x-5 gap-y-2 sm:grid-cols-2">
          {TRUST.map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-start gap-2 text-xs text-ink-muted">
              <Icon className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="min-w-0">
                <Named text={text} />
              </span>
            </li>
          ))}
        </ul>

        <ProBenefits />
      </div>
    </Card>
  );
}

/** What Pro gives, in two groups. The offer and the Pro membership card show the same list. */
export function ProBenefits() {
  return (
    <div className="grid gap-5 border-t border-line pt-5">
      <section>
        <h4 className="text-sm font-semibold text-ink">{BILLING_TEXT.unlimitedTitle}</h4>
        <ul className="mt-2 grid gap-2">
          {UNLIMITED.map(({ icon, text }) => (
            <CheckItem key={text} icon={icon}>
              <Named text={text} />
            </CheckItem>
          ))}
        </ul>
      </section>
      <section>
        <h4 className="text-sm font-semibold text-ink">{BILLING_TEXT.aiTitle}</h4>
        <ul className="mt-2 grid gap-x-5 gap-y-3 sm:grid-cols-2">
          {PRO_AI_TOOLS.map((tool) => (
            <CheckItem key={tool.name}>
              <span className="block font-semibold">
                <Named text={tool.name} />
              </span>
              <span className="block text-ink-muted">
                <Named text={tool.help} />
              </span>
            </CheckItem>
          ))}
        </ul>
      </section>
    </div>
  );
}
