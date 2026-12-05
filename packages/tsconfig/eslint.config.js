// Shared flat ESLint config. Each workspace imports this and adds its own globals.
// `import/no-extraneous-dependencies` is an error: npm workspaces hoist packages, so a
// workspace could import a package it did not declare. This rule fails the build (research R1).
const js = require('@eslint/js');
const tseslint = require('typescript-eslint');
const importPlugin = require('eslint-plugin-import');
const prettier = require('eslint-config-prettier');
const globals = require('globals');

/** @param {{ tsconfigRootDir: string, devDependencyGlobs?: string[] }} opts */
function createConfig(opts) {
  return tseslint.config(
    { ignores: ['dist/**', 'build/**', 'coverage/**', 'node_modules/**', 'src/generated/**', '**/*.min.js'] },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
      plugins: { import: importPlugin },
      settings: { 'import/resolver': { node: true } },
      rules: {
        'import/no-extraneous-dependencies': [
          'error',
          {
            packageDir: [opts.tsconfigRootDir],
            devDependencies: opts.devDependencyGlobs ?? [
              '**/test/**',
              '**/tests/**',
              '**/*.test.ts',
              '**/*.test.tsx',
              '**/*.spec.ts',
              '**/*.config.*',
              '**/scripts/**',
              '**/test-setup.ts',
              '**/spikes/**',
            ],
          },
        ],
        '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      },
    },
    {
      // Config files and build scripts run in Node and may use CommonJS.
      files: ['**/*.js', '**/*.cjs', '**/*.mjs'],
      languageOptions: { globals: { ...globals.node } },
      rules: { '@typescript-eslint/no-require-imports': 'off' },
    },
    prettier,
  );
}

module.exports = { createConfig };
