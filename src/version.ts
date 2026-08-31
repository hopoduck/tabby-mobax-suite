// webpack's DefinePlugin inlines package.json's `version` here at build time, so the value shown in
// the settings tab can never drift from the manifest. Bundling package.json itself would work too,
// but ts-loader downlevels the import to a `require`, which defeats webpack's JSON tree-shaking and
// ships the whole manifest (devDependencies included) inside dist/index.js.
declare const __PLUGIN_VERSION__: string;

// The guard keeps non-webpack contexts (vitest, a bare tsc run) from throwing on the undefined
// global; only a real build ever renders a concrete number.
export const PLUGIN_VERSION: string =
  typeof __PLUGIN_VERSION__ === 'string' ? __PLUGIN_VERSION__ : 'dev';
