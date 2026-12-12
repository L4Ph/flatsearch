import { t as PluginOptions } from "./emit-0cd15c8f.mjs";
interface ResolvedConfig {
  root: string;
  build: {
    outDir: string;
  };
  logLevel?: string;
}
/**
 * Vite plugin. Runs after the bundle is written, reads the emitted HTML and
 * writes the index next to it.
 *
 *   // vite.config.ts
 *   import { flatsearch } from 'flatsearch/vite';
 *   export default { plugins: [flatsearch()] };
 */
export declare function flatsearch(opts?: PluginOptions): {
  name: string;
  apply: "build";
  configResolved(config: ResolvedConfig): void;
  closeBundle(): void;
};
export { flatsearch as default };