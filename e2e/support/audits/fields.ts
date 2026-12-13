import type { Page } from '@playwright/test';

/**
 * Rendered input-field audit: reads every visible text input / textarea, and for each one inside a squircle host
 * (an ancestor clipped by a `path()` clip-path) focuses it and reports a rectangular focus ring. A CSS outline or
 * border follows a rectangle, so the squircle clips it into cut-off corners. Placeholder text is read too.
 */

const NON_TEXT_TYPES = ['checkbox', 'radio', 'range', 'file', 'hidden', 'button', 'submit', 'reset', 'image', 'color', 'date', 'time', 'datetime-local', 'month', 'week'];

export interface FieldReport { label: string; missingPlaceholder: boolean; rectOutline: string | null; cls: string }

/** Reads every visible text field; focuses each one that is inside a squircle host and reports what its focus ring looks like. */
export async function auditFields(page: Page): Promise<FieldReport[]> {
  return page.evaluate((nonText) => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0;
    };
    const drawn = (s: CSSStyleDeclaration) => s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 && !/rgba\(\d+, \d+, \d+, 0\)|transparent/.test(s.outlineColor);
    const out: { label: string; missingPlaceholder: boolean; rectOutline: string | null; cls: string }[] = [];
    const fields = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')]
      .filter((el) => !nonText.includes((el as HTMLInputElement).type ?? '') && !el.readOnly && !el.disabled && visible(el));
    for (const el of fields) {
      const label = `${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''}${el.getAttribute('aria-label') ? ` "${el.getAttribute('aria-label')}"` : ''} (${el.closest('[role=dialog]')?.getAttribute('aria-label') ?? el.closest('[role=dialog]')?.getAttribute('aria-labelledby') ?? 'page'}: ${el.closest('label,form,section')?.textContent?.trim().slice(0, 40) ?? ''})`;
      const missingPlaceholder = !el.placeholder.trim();
      let rectOutline: string | null = null;
      let host: Element | null = null;
      for (let p: Element | null = el; p; p = p.parentElement) {
        if (p !== el && /^path\(/.test(getComputedStyle(p).clipPath)) { host = p; break; }
      }
      if (host) {
        el.focus({ preventScroll: true });
        for (let p: Element | null = el; p && p !== host.parentElement; p = p.parentElement) {
          const s = getComputedStyle(p);
          if (drawn(s)) { rectOutline = `outline ${s.outlineWidth} ${s.outlineStyle} on <${p.tagName.toLowerCase()} class="${p.className}">`; break; }
        }
        const own = getComputedStyle(el);
        const borderW = parseFloat(own.borderTopWidth);
        if (!rectOutline && borderW > 0 && own.borderTopStyle !== 'none' && !/rgba\(\d+, \d+, \d+, 0\)|transparent/.test(own.borderTopColor)) {
          rectOutline = `CSS border ${own.borderTopWidth} on the input inside a squircle host`;
        }
        el.blur();
      }
      out.push({ label, missingPlaceholder, rectOutline, cls: String(el.className) });
    }
    return out;
  }, NON_TEXT_TYPES);
}
