// Preload for `node --test` runs that import `@zp-shared/observability/mcp` or `/tracing`: Node cannot resolve the Workers-only
// `cloudflare:workers` module they import for `tracing`, so a resolve hook points it at a stub with the same shape
// (`tracing.enterSpan`, `tracing.getActiveSpan`) whose spans are never traced. Used as `tsx --import <this file> --test ...`.
import { registerHooks } from "node:module";

const STUB = `
const span = { isTraced: false, setAttribute() {}, setStatus() {} };
export const tracing = { enterSpan: (name, callback) => callback(span), getActiveSpan: () => undefined };
`;

registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier === "cloudflare:workers") {
			return { url: `data:text/javascript,${encodeURIComponent(STUB)}`, shortCircuit: true };
		}
		return nextResolve(specifier, context);
	},
});
