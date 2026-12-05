import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createConfig } = require('@dictation/tsconfig/eslint');

export default [
  ...createConfig({ tsconfigRootDir: import.meta.dirname }),
  { ignores: ['dev-dist/**', 'test-results/**', 'playwright-report/**'] },
  {
    plugins: { 'react-hooks': reactHooks },
    rules: { ...reactHooks.configs.recommended.rules },
    languageOptions: { globals: { ...globals.browser } },
    settings: { 'import/core-modules': ['virtual:pwa-register'] },
  },
];
