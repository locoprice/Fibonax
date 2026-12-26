// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  UsageDescriptionField,
  type UsageDescriptionNoun,
} from '@/components/shared/UsageDescriptionField';

// React 18 act() flag so jsdom renders without warnings.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Harness({ noun, initial = null }: { noun: UsageDescriptionNoun; initial?: string | null }) {
  const [value, setValue] = useState<string | null>(initial);
  return (
    <UsageDescriptionField
      noun={noun}
      value={value}
      onChange={setValue}
      labelClassName="block text-xs font-medium text-ink-muted mb-1.5"
    />
  );
}

describe('UsageDescriptionField tooltip', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    document.body.innerHTML = '';
  });

  for (const noun of ['snippet', 'prompt'] as const) {
    const expected = `A short note on when to use this ${noun}. It shows on the ${noun} for you and your team.`;

    it(`shows the ${noun} description in a tooltip on hover and focus instead of an inline paragraph`, () => {
      act(() => {
        root.render(<Harness noun={noun} />);
      });

      // No inline visible paragraph under the label.
      expect(host.querySelector('p')).toBeNull();

      // Screen-reader description stays wired to the switch.
      const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]');
      expect(toggle).not.toBeNull();
      const describedBy = toggle!.getAttribute('aria-describedby');
      expect(describedBy).toBeTruthy();
      const srHint = document.getElementById(describedBy!);
      expect(srHint?.className).toContain('sr-only');
      expect(srHint?.textContent).toBe(expected);

      // Hovering the info button reveals the shared tooltip.
      const infoBtn = host.querySelector<HTMLButtonElement>('button[aria-label="About usage description"]');
      expect(infoBtn).not.toBeNull();
      expect(document.querySelector('[role="tooltip"]')).toBeNull();

      act(() => {
        infoBtn!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      });

      const tip = document.querySelector<HTMLDivElement>('[role="tooltip"]');
      expect(tip).not.toBeNull();
      expect(tip!.textContent).toBe(expected);
      expect(tip!.style.opacity).toBe('0.9');

      // Moving the mouse away hides the tooltip.
      act(() => {
        infoBtn!.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
      });
      expect(tip!.style.opacity).toBe('0');

      // Focusing the info button also reveals it for keyboard users.
      act(() => {
        infoBtn!.focus();
      });
      expect(tip!.style.opacity).toBe('0.9');

      act(() => {
        infoBtn!.blur();
      });
      expect(tip!.style.opacity).toBe('0');
    });
  }

  it('keeps the switch and textarea behaviour intact without toggling on info click', () => {
    act(() => {
      root.render(<Harness noun="snippet" />);
    });

    const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]')!;
    const infoBtn = host.querySelector<HTMLButtonElement>('button[aria-label="About usage description"]')!;

    // Clicking the info icon must not toggle the switch.
    act(() => {
      infoBtn.click();
    });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(host.querySelector('textarea')).toBeNull();

    // Toggling the switch opens the protected textarea.
    act(() => {
      toggle.click();
    });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    const area = host.querySelector('textarea');
    expect(area).not.toBeNull();
    expect(area!.getAttribute('translate')).toBe('no');
  });
});
