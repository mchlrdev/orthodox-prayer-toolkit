/** The outcome of a call that did not end in time. */
import * as s from "../schema";
import { defineTool, READ_ONLY } from "../tool";

/** Long enough to spare polling, short enough for any client. */
const WAIT_MS = 30_000;

const requestResult = defineTool({
  name: "request_result",
  title: "Result of a waiting call",
  description:
    'When a call answered {"status":"waiting"}, it is not finished: a question may be open in the app, or it is still running. This waits up to 30 s for the outcome. Do not repeat the original call.',
  input: s.object({ request: s.string() }),
  output: s.object(
    { status: s.oneOfStrings(["waiting", "done", "failed"]), result: s.optional(s.anyObject()), error: s.optional(s.string()) },
    { open: true },
  ),
  annotations: READ_ONLY,
  async run(context, args) {
    return { ...(await context.request(args.request, WAIT_MS)) };
  },
});

export const requestTools = [requestResult];
