interface RsbuildApi {
  context: {
    distPath: string;
  };
  onAfterBuild: (cb: () => void | Promise<void>) => void;
}
/**
 * Rsbuild plugin.
 *
 *   // rsbuild.config.ts
 *   import { pluginFlatsearch } from 'flatsearch/rsbuild';
 *   export default { plugins: [pluginFlatsearch()] };
 */
export declare function pluginFlatsearch(): {
  name: string;
  setup(api: RsbuildApi): void;
};
export { pluginFlatsearch as default };