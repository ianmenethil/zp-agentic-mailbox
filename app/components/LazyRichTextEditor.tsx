import { Loader } from "@cloudflare/kumo";
import { type ComponentProps, lazy, Suspense } from "react";

// The editor's libraries are large, so they load when someone first composes.
const RichTextEditor = lazy(() => import("./RichTextEditor"));

export default function LazyRichTextEditor(props: ComponentProps<typeof RichTextEditor>) {
	return (
		<Suspense
			fallback={
				<div className="flex min-h-[180px] items-center justify-center">
					<Loader size="base" />
				</div>
			}
		>
			<RichTextEditor {...props} />
		</Suspense>
	);
}
