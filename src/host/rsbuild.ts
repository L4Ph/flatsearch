import { emitIndex, report, type PluginOptions } from "./emit.ts";

interface RsbuildApi {
  context: { distPath: string };
  onAfterBuild: (cb: () => void | Promise<void>) => void;
}

/**
 * Rsbuild plugin.
 *
 *   // rsbuild.config.ts
 *   import { pluginFlatsearch } from 'flatsearch/rsbuild';
 *   export default { plugins: [pluginFlatsearch()] };
 */
export function pluginFlatsearch(opts: PluginOptions = {}) {
  return {
    name: "flatsearch",
    setup(api: RsbuildApi) {
      api.onAfterBuild(() => {
        report(emitIndex(api.context.distPath, opts), opts.silent);
      });
    },
  };
}

export default pluginFlatsearch;
