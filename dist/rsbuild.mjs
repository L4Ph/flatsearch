import { n as report, t as emitIndex } from "./emit-5271a61a.mjs";
// src/host/rsbuild.ts
/**
* Rsbuild plugin.
*
*   // rsbuild.config.ts
*   import { pluginFlatsearch } from 'flatsearch/rsbuild';
*   export default { plugins: [pluginFlatsearch()] };
*/
function pluginFlatsearch(opts = {}) {
	return {
		name: "flatsearch",
		setup(api) {
			api.onAfterBuild(() => {
				report(emitIndex(api.context.distPath, opts), opts.silent);
			});
		}
	};
}
export { pluginFlatsearch as default, pluginFlatsearch };

//# sourceMappingURL=rsbuild.mjs.map