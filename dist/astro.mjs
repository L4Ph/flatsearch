import { fileURLToPath } from "node:url";
import { n as report, t as emitIndex } from "./emit-5271a61a.mjs";
// src/host/astro.ts
/**
* Astro integration. Astro emits HTML through Vite but its `astro:build:done`
* hook hands you the final output directory, which is more reliable than
* guessing at Vite's `closeBundle` ordering.
*
*   // astro.config.mjs
*   import { flatsearch } from 'flatsearch/astro';
*   export default { integrations: [flatsearch()] };
*/
function flatsearch(opts = {}) {
	return {
		name: "flatsearch",
		hooks: { "astro:build:done": ({ dir }) => {
			report(emitIndex(fileURLToPath(dir), opts), opts.silent);
		} }
	};
}
export { flatsearch as default, flatsearch };

//# sourceMappingURL=astro.mjs.map