import { startTransition, StrictMode } from "react";
import { hydrateRoot } from "react-dom/client";
import { HydratedRouter } from "react-router/dom";
import { installBrowserErrorReporter, reportBrowserError } from "@zp-shared/observability/browser";
import { CLIENT_ERRORS_PATH, CLIENT_ERROR_SURFACE } from "../shared/client-errors";

// The page sits behind Cloudflare Access, so the report must carry its cookie.
installBrowserErrorReporter({ endpoint: CLIENT_ERRORS_PATH, surface: CLIENT_ERROR_SURFACE, credentials: "same-origin" });

startTransition(() => {
	hydrateRoot(
		document,
		<StrictMode>
			<HydratedRouter />
		</StrictMode>,
		{
			onUncaughtError: (error) => {
				reportBrowserError("app.uncaught", error, { captureMechanism: "react", handled: false, severity: "fatal" });
			},
			onCaughtError: (error) => {
				reportBrowserError("app.render", error, { captureMechanism: "react", handled: true });
			},
		},
	);
});
