export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { handleWatchTestPush } from "../../../../api_handlers.js";

export async function POST(request) {
  return handleWatchTestPush(request);
}
