const globals = require('globals');
const { createConfig } = require('@dictation/tsconfig/eslint');
module.exports = [
  ...createConfig({ tsconfigRootDir: __dirname }),
  { languageOptions: { globals: { ...globals.node, ...globals.jest } } },
];
