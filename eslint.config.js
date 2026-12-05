// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    // Node scripts (audio generator).
    files: ['tools/**/*.mjs'],
    languageOptions: { globals: { Buffer: 'readonly', process: 'readonly', console: 'readonly' } },
  },
  {
    ignores: ['dist/*', 'ios/*', 'android/*', 'modules/walkup/core-tests/*', 'modules/walkup/ios-core-tests/*'],
  },
]);
