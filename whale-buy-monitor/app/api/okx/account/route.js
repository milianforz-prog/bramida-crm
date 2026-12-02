export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { handleOkxAccount } from "../../../../api_handlers.js";

export async function GET(request) {
  return handleOkxAccount(request);
}
