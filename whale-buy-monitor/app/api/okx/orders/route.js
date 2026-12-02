import { handleOkxOrders } from "../../../../api_handlers.js";

export async function GET(request) {
  return handleOkxOrders(request);
}
