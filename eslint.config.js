import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const FIREBASE_HINT =
  'Import the Firebase SDK only from apps/web/src/auth/firebasePhone.ts (loaded lazily); other modules go through ../../auth/phoneAuthClient.';

const FIREBASE_ANALYTICS_HINT = 'Firebase Analytics is not used in BiteMap.';

export default tseslint.config(
  {
    ignores: [
      'design/**',
      '.claude/**',
      '**/dist/**',
      '**/node_modules/**',
      '**/*.tsbuildinfo',
      'apps/web/.vite-cache/**',
      'e2e/test-results/**',
      'e2e/playwright-report/**',
      '.ds-worktrees/**',
      '.dev-review/**',
      '.eslintcache',
      '.prettiercache',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    // Plain JS/MJS config files are not part of any tsconfig: lint them untyped.
    files: ['**/*.js', '**/*.mjs'],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: { projectService: false },
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    languageOptions: {
      globals: { ...globals.browser },
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      // The Firebase SDK must stay behind the lazy loader in
      // `src/auth/firebasePhone.ts` so OTP deployments never download it.
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'firebase', message: FIREBASE_HINT },
            { name: '@firebase/analytics', message: FIREBASE_HINT },
            { name: 'firebase/analytics', message: FIREBASE_HINT },
          ],
          patterns: [{ group: ['@firebase/*', 'firebase/*'], message: FIREBASE_HINT }],
        },
      ],
    },
  },
  {
    // The lazy chunk itself may import the SDK, but never analytics.
    files: ['apps/web/src/auth/firebasePhone.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'firebase', message: FIREBASE_HINT },
            { name: '@firebase/analytics', message: FIREBASE_ANALYTICS_HINT },
            { name: 'firebase/analytics', message: FIREBASE_ANALYTICS_HINT },
          ],
          patterns: [{ group: ['firebase/*'], message: FIREBASE_HINT }],
        },
      ],
    },
  },
  {
    files: ['apps/server/**/*.ts', 'e2e/**/*.ts', '**/*.config.ts', 'packages/**/*.ts'],
    languageOptions: {
      globals: { ...globals.node },
    },
  },
  prettier,
);
