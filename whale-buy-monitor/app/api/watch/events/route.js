import { handleWatchEvents } from "../../../../api_handlers.js";

export async function GET(request) {
  return handleWatchEvents(request);
}
