import { emitIndex, report } from "./emit.ts";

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
export function pluginFlatsearch() {
  return {
    name: "flatsearch",
    setup(api: RsbuildApi) {
      api.onAfterBuild(() => {
        report(emitIndex(api.context.distPath));
      });
    },
  };
}

export default pluginFlatsearch;
