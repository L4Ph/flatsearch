import { t as PluginOptions } from "./emit-0cd15c8f.mjs";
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
 *   import { pluginTinypagefind } from 'tinypagefind/rsbuild';
 *   export default { plugins: [pluginTinypagefind()] };
 */
export declare function pluginTinypagefind(opts?: PluginOptions): {
  name: string;
  setup(api: RsbuildApi): void;
};
export { pluginTinypagefind as default };
