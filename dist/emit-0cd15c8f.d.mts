import { t as BuildOptions } from "./build-838dadfd.mjs";
interface PluginOptions extends BuildOptions {
  /** File name inside the output directory. */
  outFile?: string;
  /** Log what was written. */
  silent?: boolean;
  /** Also write `<file>.gz` for hosts that do not compress responses. */
  pregzip?: boolean;
  /**
   * What `astro dev` serves. "dist" (default) serves the last production build,
   * which is what Pagefind does and costs nothing; "crawl" indexes the running
   * dev server so search follows edits, at the price of a full crawl.
   */
  devIndex?: "dist" | "crawl";
}
export { PluginOptions as t };