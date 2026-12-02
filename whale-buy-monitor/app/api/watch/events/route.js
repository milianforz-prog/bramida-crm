export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { handleWatchEvents } from "../../../../api_handlers.js";

export async function GET(request) {
  return handleWatchEvents(request);
}
