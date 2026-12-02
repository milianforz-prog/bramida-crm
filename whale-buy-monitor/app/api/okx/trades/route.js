import { handleOkxTrades } from "../../../../api_handlers.js";

export async function GET(request) {
  return handleOkxTrades(request);
}
