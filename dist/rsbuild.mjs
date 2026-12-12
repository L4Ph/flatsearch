import { n as report, t as emitIndex } from "./emit-5271a61a.mjs";
// src/host/rsbuild.ts
/**
* Rsbuild plugin.
*
*   // rsbuild.config.ts
*   import { pluginTinypagefind } from 'flatsearch/rsbuild';
*   export default { plugins: [pluginTinypagefind()] };
*/
function pluginTinypagefind(opts = {}) {
	return {
		name: "flatsearch",
		setup(api) {
			api.onAfterBuild(() => {
				report(emitIndex(api.context.distPath, opts), opts.silent);
			});
		}
	};
}
export { pluginTinypagefind as default, pluginTinypagefind };

//# sourceMappingURL=rsbuild.mjs.map