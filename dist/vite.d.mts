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
 *   import { tinypagefind } from 'tinypagefind/vite';
 *   export default { plugins: [tinypagefind()] };
 */
export declare function tinypagefind(opts?: PluginOptions): {
  name: string;
  apply: "build";
  configResolved(config: ResolvedConfig): void;
  closeBundle(): void;
};
export { tinypagefind as default };
