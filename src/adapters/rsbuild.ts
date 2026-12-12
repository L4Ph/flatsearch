import { emitIndex, report, type PluginOptions } from "../node/emit.ts";

interface RsbuildApi {
  context: { distPath: string };
  onAfterBuild: (cb: () => void | Promise<void>) => void;
}

/**
 * Rsbuild plugin.
 *
 *   // rsbuild.config.ts
 *   import { pluginTinypagefind } from 'tinypagefind/rsbuild';
 *   export default { plugins: [pluginTinypagefind()] };
 */
export function pluginTinypagefind(opts: PluginOptions = {}) {
  return {
    name: "tinypagefind",
    setup(api: RsbuildApi) {
      api.onAfterBuild(async () => {
        report(emitIndex(api.context.distPath, opts), opts.silent);
      });
    },
  };
}

export default pluginTinypagefind;
