import type { Instrumentation } from "next";

/** Unexpected server errors (not redirects, not-found, or errors we return to the user as messages) go to the error tracker. */
export const onRequestError: Instrumentation.onRequestError = async (error, request) => {
  // The reporter uses Node modules; this app runs only on the Node.js runtime, and the check keeps the Edge bundle from loading it.
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { reportError } = await import("./server/report-error");
  reportError(error, { path: request.path, method: request.method, source: "web" });
};
