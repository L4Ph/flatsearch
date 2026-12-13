import { n as emitIndex, r as report } from "./emit-5271a61a.mjs";
// src/host/rsbuild.ts
/**
* Rsbuild plugin.
*
*   // rsbuild.config.ts
*   import { pluginFlatsearch } from 'flatsearch/rsbuild';
*   export default { plugins: [pluginFlatsearch()] };
*/
function pluginFlatsearch() {
	return {
		name: "flatsearch",
		setup(api) {
			api.onAfterBuild(() => {
				report(emitIndex(api.context.distPath));
			});
		}
	};
}
export { pluginFlatsearch as default, pluginFlatsearch };

//# sourceMappingURL=rsbuild.mjs.map