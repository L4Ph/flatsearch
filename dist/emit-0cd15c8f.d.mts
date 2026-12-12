import { t as BuildOptions } from "./build-838dadfd.mjs";
interface PluginOptions extends BuildOptions {
  /** File name inside the output directory. */
  outFile?: string;
  /** Log what was written. */
  silent?: boolean;
  /** Also write `<file>.gz` for hosts that do not compress responses. */
  pregzip?: boolean;
}
export { PluginOptions as t };
