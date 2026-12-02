export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { handleOkxTrades } from "../../../../api_handlers.js";

export async function GET(request) {
  return handleOkxTrades(request);
}
