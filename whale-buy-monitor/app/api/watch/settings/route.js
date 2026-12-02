export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { handleWatchSettingsGet, handleWatchSettingsPost } from "../../../../api_handlers.js";

export async function GET(request) {
  return handleWatchSettingsGet(request);
}

export async function POST(request) {
  return handleWatchSettingsPost(request);
}
