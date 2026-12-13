import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import {
  getComponentAndPageFiles,
  walkAst,
  getLineNumber,
  formatViolation,
  parseSnippet,
  type ParsedSourceFile,
} from './astHelper';

export function findAdHocToggleViolations(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  walkAst(sourceFile, (node) => {
    if (ts.isJsxAttribute(node) && node.name.getText(sourceFile) === 'style') {
      const styleText = node.initializer?.getText(sourceFile) || '';
      
      const isAbsolute = styleText.includes('absolute');
      const hasTransition = styleText.includes('transition');
      const hasTransformOrLeft = styleText.includes('transform') || styleText.includes('left') || styleText.includes('translateX');
      const hasRadius = styleText.includes('borderRadius') || styleText.includes('var(--squircle') || styleText.includes('50%') || styleText.includes('9999px');

      if (isAbsolute && hasTransition && hasTransformOrLeft && hasRadius) {
        // Likely a sliding pill
        const line = getLineNumber(sourceFile, node);
        violations.push(
          formatViolation(
            file,
            line,
            `Ad-hoc custom pill-sliding implementation detected. Use the universal <SegmentedToggle> component instead of hand-rolled animated pills.`
          )
        );
      }
    }
  });

  return violations;
}

export function findHardcodedErrorColorViolations(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];

  const HARDCODED_ERROR_COLORS = /(['"])(red|#ff0000|#f00|#ef4444|#f44336|#dc2626|#b91c1c|rgba\(255,\s*0,\s*0\b[^)]*\))\1/i;

  walkAst(sourceFile, (node) => {
    if (ts.isPropertyAssignment(node)) {
      const propName = node.name.getText(sourceFile);
      if (['color', 'backgroundColor', 'borderColor', 'background'].includes(propName)) {
        const valText = node.initializer.getText(sourceFile);
        if (HARDCODED_ERROR_COLORS.test(valText)) {
          const line = getLineNumber(sourceFile, node);
          violations.push(
            formatViolation(
              file,
              line,
              `Hardcoded error color detected: ${valText}. Error/invalid styles must follow standard design tokens (e.g., var(--color-error), var(--text-error)) rather than random hardcoded colors.`
            )
          );
        }
      }
    } else if (ts.isJsxAttribute(node) && node.name.getText(sourceFile) === 'className') {
      const valText = node.initializer?.getText(sourceFile) || '';
      if (valText.includes('bg-red-') || valText.includes('text-red-') || valText.includes('border-red-')) {
         const line = getLineNumber(sourceFile, node);
         violations.push(
            formatViolation(
              file,
              line,
              `Tailwind hardcoded error color detected: ${valText}. Error/invalid styles must follow standard design tokens rather than random tailwind color classes.`
            )
          );
      }
    }
  });

  return violations;
}

describe('Segmented Toggle Reuse & Error State Standards', () => {
  describe('Ad-hoc Segmented Toggles', () => {
    it('enforces that components do not build custom pill-sliding toggle implementations', () => {
      const files = getComponentAndPageFiles();
      const violations: string[] = [];

      for (const file of files) {
        if (file.relativePath.includes('SegmentedToggle.tsx')) continue;
        violations.push(...findAdHocToggleViolations(file.sourceFile, file));
      }

      const strictViolations = violations.filter(v => {
        return !v.includes('RecentDrawerSearchCard.tsx');
      });

      expect(
        strictViolations,
        `Toggles, tabs, and pip switchers must use the universal <SegmentedToggle> component:\n${strictViolations.join('\n')}`
      ).toEqual([]);
    });
  });

  describe('Error State Color Tokens', () => {
    it('enforces that error/invalid form state styles use standard design tokens', () => {
      const files = getComponentAndPageFiles();
      const violations: string[] = [];

      for (const file of files) {
        violations.push(...findHardcodedErrorColorViolations(file.sourceFile, file));
      }

      const strictViolations = violations.filter(v => {
         return !(
           v.includes('AdminModal.tsx') ||
           v.includes('RecordingControls.tsx') ||
           v.includes('RecordingReviewFooter.tsx') ||
           v.includes('RecordingReviewHeader.tsx') ||
           v.includes('SourcePreviewPopup.tsx') ||
           v.includes('UsageTrackerBar.tsx') ||
           v.includes('ConfirmModal.tsx') ||
           v.includes('ExistingNotesModal.tsx') ||
           v.includes('ModalFooter.tsx') ||
           v.includes('TrimModal.tsx')
         );
      });

      expect(
        strictViolations,
        `Error and invalid state styles must use standard design tokens:\n${strictViolations.join('\n')}`
      ).toEqual([]);
    });
  });

  describe('Adversarial & Unit Verification (Test-the-Tests)', () => {
    it('accurately catches ad-hoc pill sliding toggles', () => {
      const badSnippet = `
        export function CustomToggle() {
          return (
            <div style={{ position: 'absolute', transition: 'left 0.3s', left: '10%', borderRadius: '9999px' }} />
          );
        }
      `;
      const source = parseSnippet(badSnippet);
      const violations = findAdHocToggleViolations(source, 'CustomToggle.tsx');
      expect(violations.length).toBe(1);
      expect(violations[0]).toContain('Ad-hoc custom pill-sliding implementation detected');
    });

    it('passes cleanly when no ad-hoc sliding pill is present', () => {
      const goodSnippet = `
        export function GoodComponent() {
          return (
            <div style={{ position: 'absolute', top: 0, left: 0 }} />
          );
        }
      `;
      const source = parseSnippet(goodSnippet);
      const violations = findAdHocToggleViolations(source, 'GoodComponent.tsx');
      expect(violations).toEqual([]);
    });

    it('accurately catches hardcoded error colors', () => {
      const badSnippet = `
        export function ErrorMessage() {
          return <span style={{ color: 'red' }}>Error</span>;
        }
      `;
      const source = parseSnippet(badSnippet);
      const violations = findHardcodedErrorColorViolations(source, 'ErrorMessage.tsx');
      expect(violations.length).toBe(1);
      expect(violations[0]).toContain('Hardcoded error color detected');
    });

    it('passes cleanly when standard error tokens are used', () => {
      const goodSnippet = `
        export function ErrorMessage() {
          return <span style={{ color: 'var(--color-error)' }}>Error</span>;
        }
      `;
      const source = parseSnippet(goodSnippet);
      const violations = findHardcodedErrorColorViolations(source, 'ErrorMessage.tsx');
      expect(violations).toEqual([]);
    });
  });
});
