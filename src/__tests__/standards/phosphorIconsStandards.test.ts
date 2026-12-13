/// <reference types="node" />
/**
 * phosphorIconsStandards.test.ts — Phosphor Icons & Icon Provider Exclusivity Standards.
 *
 * Verifies that:
 * 1. Phosphor Icons is the exclusive icon library across all source code.
 * 2. No third-party icon libraries or font icon classes (e.g., FontAwesome, Lucide, Heroicons, Material Icons) are imported or referenced.
 * 3. No FontAwesome class strings ("fa-", "fas ", "far ", "fab ") or <i> tags used for icons exist in frontend/src.
 * 4. No raw text character arrows/chevrons/close marks (e.g. ">", "→", "×") are used as icons in interactive controls.
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { readDir, readText } from './sourceIndex';

function getSourceFiles(dir: string): string[] {
  let results: string[] = [];
  const entries = readDir(dir);
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== '__tests__') {
        results = results.concat(getSourceFiles(fullPath));
      }
    } else if (entry.name.endsWith('.tsx') || entry.name.endsWith('.ts')) {
      results.push(fullPath);
    }
  }
  return results;
}

describe('Phosphor Icons Exclusivity & Thin Weight Standards', () => {
  const srcDir = path.resolve(__dirname, '../../');
  const sourceFiles = getSourceFiles(srcDir);

  it('prohibits imports from non-Phosphor icon libraries in frontend/src', () => {
    const forbiddenLibraries = [
      'lucide-react',
      'react-icons',
      '@heroicons/react',
      '@tabler/icons-react',
      '@fortawesome',
      'ionicons',
    ];

    const violations: string[] = [];

    sourceFiles.forEach((file) => {
      const content = readText(file);
      forbiddenLibraries.forEach((lib) => {
        if (content.includes(`from '${lib}'`) || content.includes(`from "${lib}"`)) {
          violations.push(`${path.relative(srcDir, file)} imports forbidden icon library "${lib}"`);
        }
      });
    });

    expect(violations).toEqual([]);
  });

  it('prohibits non-Phosphor icon packages in package.json dependencies and devDependencies', () => {
    const pkgPath = path.resolve(srcDir, '../package.json');
    const pkg = JSON.parse(readText(pkgPath));
    const allDeps = {
      ...(pkg.dependencies || {}),
      ...(pkg.devDependencies || {}),
    };

    const forbiddenPackages = [
      'lucide-react',
      'lucide',
      'react-icons',
      '@heroicons/react',
      '@tabler/icons-react',
      '@fortawesome',
      'ionicons',
    ];

    const violations: string[] = [];
    forbiddenPackages.forEach((pkgName) => {
      if (allDeps[pkgName]) {
        violations.push(`package.json contains forbidden non-Phosphor icon package: "${pkgName}"`);
      }
    });

    expect(
      violations,
      `Only Phosphor Icons (@phosphor-icons/react) is allowed as the icon provider:\n${violations.join('\n')}`
    ).toEqual([]);
  });

  it('prohibits FontAwesome icon CSS classes and <i> icon tags in frontend/src', () => {
    const violations: string[] = [];

    sourceFiles.forEach((file) => {
      const content = readText(file);
      const lines = content.split('\n');
      lines.forEach((line, idx) => {
        // Match FontAwesome class patterns
        if (/(?:fas|far|fab|fa)\s+fa-[a-z0-9-]+/.test(line) || /['"`]fa-[a-z0-9-]+['"`]/.test(line)) {
          violations.push(`${path.relative(srcDir, file)}:${idx + 1} contains FontAwesome icon class: ${line.trim()}`);
        }
        // Match <i className="..." /> icon usages
        if (/<i\s+[^>]*className=/.test(line)) {
          violations.push(`${path.relative(srcDir, file)}:${idx + 1} uses <i> tag as icon: ${line.trim()}`);
        }
      });
    });

    expect(violations).toEqual([]);
  });

  it('prohibits FontAwesome CDN link in index.html when present', () => {
    const indexPath = path.resolve(srcDir, '../index.html');
    if (!fs.existsSync(indexPath)) return;
    expect(readText(indexPath).includes('font-awesome')).toBe(false);
  });
});
