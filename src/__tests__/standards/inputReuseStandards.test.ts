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

const ALLOWED_TEXTAREA_FILES = [
  'TextInputPanel.tsx',
  'ModalFormField.tsx',
  'FeedbackSupportTab.tsx',
  'ItemInputBar.tsx',
  'common/TextField.tsx',
];

export function findAdHocTextareaViolations(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];
  const relPath = typeof file === 'string' ? file : file.relativePath;

  if (ALLOWED_TEXTAREA_FILES.some((allowed) => relPath.endsWith(allowed))) {
    return [];
  }

  walkAst(sourceFile, (node) => {
    let tagName = '';
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      tagName = node.tagName.getText(sourceFile);
    }

    if (tagName === 'textarea') {
      const line = getLineNumber(sourceFile, node);
      violations.push(
        formatViolation(
          file,
          line,
          `Ad-hoc <textarea> detected. Modals, wizard steps, and input areas must reuse universal <TextInputPanel> or <SourceInputPopup> instead of hand-rolling inline textareas.`
        )
      );
    }
  });

  return violations;
}

export function findAdHocUploadButtonViolations(
  sourceFile: ts.SourceFile,
  file: ParsedSourceFile | string
): string[] {
  const violations: string[] = [];
  const relPath = typeof file === 'string' ? file : file.relativePath;

  // Verify that any file inputs use standard hidden/ref patterns rather than unstyled file inputs
  walkAst(sourceFile, (node) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node;
      if (opening.tagName.getText(sourceFile) === 'input') {
        let isFileInput = false;
        let isHidden = false;

        opening.attributes.properties.forEach((prop) => {
          if (ts.isJsxAttribute(prop) && prop.name.getText(sourceFile) === 'type') {
            const val = prop.initializer?.getText(sourceFile) || '';
            if (val.includes('file')) isFileInput = true;
          }
          if (ts.isJsxAttribute(prop) && (prop.name.getText(sourceFile) === 'hidden' || prop.name.getText(sourceFile) === 'style')) {
            const val = prop.initializer?.getText(sourceFile) || '';
            if (prop.name.getText(sourceFile) === 'hidden' || val.includes('display: \'none\'') || val.includes('none')) {
              isHidden = true;
            }
          }
        });

        if (isFileInput && !isHidden && !relPath.includes('__tests__')) {
          const line = getLineNumber(sourceFile, node);
          violations.push(
            formatViolation(
              file,
              line,
              `Unstyled native <input type="file" /> detected. File pickers must be cleanly hidden and triggered via standard action buttons.`
            )
          );
        }
      }
    }
  });

  return violations;
}

describe('Universal Input & Materials Reuse Standards', () => {
  describe('Ad-hoc Textarea Prevention', () => {
    it('enforces that components and wizard steps do not implement ad-hoc inline textareas', () => {
      const files = getComponentAndPageFiles();
      const violations: string[] = [];

      for (const file of files) {
        violations.push(...findAdHocTextareaViolations(file.sourceFile, file));
      }

      expect(
        violations,
        `Components must reuse universal <TextInputPanel> / <SourceInputPopup> instead of hand-rolled textareas:\n${violations.join('\n')}`
      ).toEqual([]);
    });
  });

  describe('File Upload Styling Standards', () => {
    it('enforces that file inputs follow standard hidden picker patterns', () => {
      const files = getComponentAndPageFiles();
      const violations: string[] = [];

      for (const file of files) {
        violations.push(...findAdHocUploadButtonViolations(file.sourceFile, file));
      }

      expect(
        violations,
        `File pickers must follow standard hidden trigger architecture:\n${violations.join('\n')}`
      ).toEqual([]);
    });
  });

  describe('Adversarial & Unit Verification (Test-the-Tests)', () => {
    it('accurately catches ad-hoc inline textarea snippets', () => {
      const badSnippet = `
        export function CustomNotesStep() {
          return (
            <div>
              <textarea placeholder="Paste notes here..." />
            </div>
          );
        }
      `;
      const source = parseSnippet(badSnippet, 'src/components/CustomNotesStep.tsx');
      const violations = findAdHocTextareaViolations(source, 'CustomNotesStep.tsx');
      expect(violations.length).toBe(1);
      expect(violations[0]).toContain('Ad-hoc <textarea> detected');
    });

    it('passes cleanly when universal TextInputPanel is composed', () => {
      const goodSnippet = `
        import { TextInputPanel } from '../input/TextInputPanel';
        export function GoodNotesStep() {
          return (
            <TextInputPanel onConfirm={() => {}} buttonLabel="Attach Notes" />
          );
        }
      `;
      const source = parseSnippet(goodSnippet, 'src/components/GoodNotesStep.tsx');
      const violations = findAdHocTextareaViolations(source, 'GoodNotesStep.tsx');
      expect(violations).toEqual([]);
    });

    it('accurately catches visible unstyled input type="file"', () => {
      const badUploadSnippet = `
        export function RawUpload() {
          return <input type="file" />;
        }
      `;
      const source = parseSnippet(badUploadSnippet, 'src/components/RawUpload.tsx');
      const violations = findAdHocUploadButtonViolations(source, 'RawUpload.tsx');
      expect(violations.length).toBe(1);
      expect(violations[0]).toContain('Unstyled native <input type="file" /> detected');
    });

    it('passes cleanly when file picker is properly hidden with trigger button', () => {
      const goodUploadSnippet = `
        export function CleanUpload() {
          return <input type="file" hidden onChange={() => {}} />;
        }
      `;
      const source = parseSnippet(goodUploadSnippet, 'src/components/CleanUpload.tsx');
      const violations = findAdHocUploadButtonViolations(source, 'CleanUpload.tsx');
      expect(violations).toEqual([]);
    });
  });
});
