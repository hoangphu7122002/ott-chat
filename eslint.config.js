import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    // .claude/ is the agent-harness's own tooling, dropped into every clone by
    // Servant — not part of this repo (untracked, no git history) and not owned
    // by any ticket. Without this, `make lint` is red in every clone before any
    // ticket writes a line of code.
    ignores: ['**/dist/**', '**/node_modules/**', '**/.terraform/**', 'infra/**', 'docs/**', '.claude/**'],
  },
  // CommonJS config files: dependency-cruiser loads them with require().
  {
    files: ['**/*.cjs'],
    languageOptions: { globals: { module: 'writable', require: 'readonly', __dirname: 'readonly' } },
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // The handler maps errors to a transport code; nothing throws across a layer.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': ['error', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'always'],
    },
  },
  {
    files: ['**/tests/**/*.ts', '**/*.test.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off', 'no-console': 'off' },
  },
);
