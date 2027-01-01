import { Card, CardContent } from '@/components/ui/card';
import { BILLING_TEXT } from '@/lib/billing';
import { cn } from '@/lib/utils';
import { BillingHeader, Named } from '@/features/settings/billingParts';

const CELL = 'flex justify-between gap-4 pt-2 sm:table-cell sm:px-4 sm:py-3 sm:align-top';

/** Names the column of a stacked cell on a narrow screen, where the heading row is out of sight. */
function StackedLabel({ text }: { text: string }) {
  return (
    <span className="shrink-0 text-ink-subtle sm:hidden" aria-hidden>
      <Named text={text} />
    </span>
  );
}

/**
 * Free and Pro side by side. One table: below 640 px each row becomes a short
 * block with its name on top. The roles keep it a table for screen readers
 * there, since `display: block` would drop them.
 */
export function PlanComparison() {
  return (
    <Card>
      <BillingHeader title={BILLING_TEXT.compareTitle} />
      <CardContent>
        <table role="table" aria-label={BILLING_TEXT.compareTitle} className="block w-full text-sm sm:table sm:table-fixed">
          <thead role="rowgroup" className="sr-only sm:not-sr-only sm:table-header-group">
            <tr role="row" className="sm:border-b sm:border-line">
              <th role="columnheader" scope="col" className="w-[40%] py-2 pr-4 text-left text-xs font-semibold text-ink-subtle">
                {BILLING_TEXT.compareFeature}
              </th>
              <th role="columnheader" scope="col" className="px-4 py-2 text-left font-semibold text-ink">
                {BILLING_TEXT.freePlan}
              </th>
              <th
                role="columnheader"
                scope="col"
                className="rounded-t-[10px] bg-bg px-4 py-2 text-left font-semibold text-ink"
                translate="no"
              >
                {BILLING_TEXT.proPlan}
              </th>
            </tr>
          </thead>
          <tbody role="rowgroup" className="block sm:table-row-group">
            {BILLING_TEXT.compare.map((row) => (
              <tr
                key={row.label}
                role="row"
                className="block border-t border-line py-3 first:border-t-0 first:pt-0 sm:table-row sm:first:border-t-0"
              >
                <th role="rowheader" scope="row" className="block text-left font-semibold text-ink sm:table-cell sm:py-3 sm:pr-4 sm:align-top">
                  {row.label}
                  {row.help ? (
                    <span className="mt-0.5 block text-xs font-normal text-ink-subtle">
                      <Named text={row.help} />
                    </span>
                  ) : null}
                </th>
                <td role="cell" className={cn(CELL, 'text-ink-muted')}>
                  <StackedLabel text={BILLING_TEXT.freePlan} />
                  <span className="text-right sm:text-left">
                    <Named text={row.free} />
                  </span>
                </td>
                <td role="cell" className={cn(CELL, 'font-semibold text-ink sm:bg-bg sm:[tr:last-child>&]:rounded-b-[10px]')}>
                  <StackedLabel text={BILLING_TEXT.proPlan} />
                  <span className="text-right sm:text-left">{row.pro}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}
