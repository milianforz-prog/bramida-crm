import { handleOkxStatus } from "../../../../api_handlers.js";

export async function GET(request) {
  return handleOkxStatus(request);
}
