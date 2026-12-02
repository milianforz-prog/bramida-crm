export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { handleOkxPositions } from "../../../../api_handlers.js";

export async function GET(request) {
  return handleOkxPositions(request);
}
