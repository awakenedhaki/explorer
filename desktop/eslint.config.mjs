import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'playwright-report', 'test-results', 'prototypes'] },
  { extends: [js.configs.recommended, ...tseslint.configs.strict], files: ['**/*.ts'] },
);
