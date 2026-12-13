import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import vitest from '@vitest/eslint-plugin';
import testingLibrary from 'eslint-plugin-testing-library';
import playwright from 'eslint-plugin-playwright';
import jestDom from 'eslint-plugin-jest-dom';
import reactHooks from 'eslint-plugin-react-hooks';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import globals from 'globals';

export default tseslint.config(
  // 1. Global Ignores
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/.vite-temp/**',
      '**/test-results/**',
      '**/*.d.ts',
    ],
  },

  // 2. Base TypeScript / JavaScript Source Configuration
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}', 'e2e/**/*.{ts,tsx}'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-expect-error': 'allow-with-description',
          'ts-ignore': true,
          'ts-nocheck': true,
          'ts-check': false,
          minimumDescriptionLength: 10,
        },
      ],
    },
  },

  // Source: hooks, accessibility, no console, type-aware promise and switch checks.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/__tests__/**'],
    plugins: { 'react-hooks': reactHooks },
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      'no-console': ['error', { allow: ['warn', 'error'] }],
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
    },
  },
  { ...jsxA11y.flatConfigs.recommended, files: ['src/**/*.{tsx,jsx}'], ignores: ['src/__tests__/**'] },

  // Root config files run in Node.
  {
    files: ['*.config.js', '*.config.cjs', 'scripts/**/*.mjs'],
    languageOptions: { globals: globals.node },
  },

  // 3. Unit & Integration Test Configuration (Vitest, Testing Library, Jest-DOM)
  {
    files: ['src/__tests__/**/*.{ts,tsx}'],
    plugins: {
      vitest,
      'testing-library': testingLibrary,
      'jest-dom': jestDom,
    },
    rules: {
      // Vitest Core Test Rules
      'vitest/no-focused-tests': 'error',
      'vitest/no-disabled-tests': 'error',
      'vitest/expect-expect': 'error',
      'vitest/no-identical-title': 'error',
      'vitest/valid-expect': 'error',
      'vitest/no-conditional-expect': 'error',

      // Testing Library Accessibility & Anti-Pattern Rules
      'testing-library/no-node-access': 'warn',
      'testing-library/no-container': 'warn',
      'testing-library/prefer-screen-queries': 'warn',
      'testing-library/await-async-queries': 'error',
      'testing-library/await-async-utils': 'error',
      'testing-library/no-wait-for-multiple-assertions': 'error',
      'testing-library/no-wait-for-side-effects': 'error',

      // Jest DOM Semantic Matchers
      'jest-dom/prefer-in-document': 'warn',
      'jest-dom/prefer-to-have-style': 'warn',

      // Relax certain strict TS rules in tests for mock flexibility
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-unused-vars': 'warn',
    },
  },

  // 4b. Structural DOM suites: they assert on stacking contexts, wrapper chains and animation containers, which have no accessible role to query
  {
    files: [
      'src/__tests__/components/cards/CardBackgroundAndSequentialCarousel.test.tsx',
      'src/__tests__/components/cards/DrawerRequirementsAndToggles.test.tsx',
      'src/__tests__/components/cards/RecentItemsParityAndMotion.test.tsx',
      'src/__tests__/components/drawers/DrawerFadesAndSearchClear.test.tsx',
      'src/__tests__/components/drawers/RecentItemsDrawer.test.tsx',
      'src/__tests__/components/modals/Modal.test.tsx',
      'src/__tests__/components/recent/CollapsedPreviewBlur.test.tsx',
      'src/__tests__/components/study/FlashcardDeck.test.tsx',
      'src/__tests__/components/transitions/BackdropBlurPreservation.test.tsx',
      'src/__tests__/components/transitions/EntranceCoverage.test.tsx',
      'src/__tests__/components/transitions/TabCrossfade.test.tsx',
      'src/__tests__/components/transitions/TabCrossfadeHeight.test.tsx',
      'src/__tests__/components/tutor/SelectionAsk.test.tsx',
      'src/__tests__/integration/appleModalPopupsTransitions.test.tsx',
      'src/__tests__/integration/universalPagesAndSurfacesCompliance.test.tsx',
      'src/__tests__/pages/AnimationsAndStartup.test.tsx'
    ],
    rules: {
      'testing-library/no-node-access': 'off',
    },
  },

  // 4. Meta-Test & Standards AST Suite Custom Overrides
  {
    files: ['src/__tests__/standards/**/*.{ts,tsx}'],
    rules: {
      // Standards tests inspect mock/adversarial AST code strings, so relax specific query and expect rules here
      'testing-library/no-node-access': 'off',
      'testing-library/no-container': 'off',
      'testing-library/prefer-screen-queries': 'off',
      'vitest/expect-expect': 'off',
      'vitest/no-conditional-expect': 'off',
    },
  },

  // 5. Playwright E2E Test Configuration
  {
    files: ['e2e/**/*.{ts,tsx}'],
    plugins: {
      playwright,
    },
    rules: {
      'playwright/no-focused-test': 'error',
      'playwright/no-skipped-test': 'error',
      'playwright/no-wait-for-timeout': 'error',
      'playwright/valid-expect': 'error',
      'playwright/missing-playwright-await': 'error',
      'playwright/expect-expect': 'error',
    },
  }
);
