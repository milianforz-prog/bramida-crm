#!/usr/bin/env node
/**
 * Custom Next server so Cursor runtime secrets in process.env are visible
 * to SSR and API routes (same long-lived Node process).
 */
import { createServer } from "node:http";
import { parse } from "node:url";
import next from "next";
import { okxEnvFlags } from "./secrets.js";

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOST || "0.0.0.0";
const port = Number(process.env.PORT || 3000);

const flags = okxEnvFlags();
console.log(
  JSON.stringify({
    msg: "whale-monitor-boot",
    host: hostname,
    port,
    secrets: {
      hasApiKey: flags.hasApiKey,
      hasSecretKey: flags.hasSecretKey,
      hasPassphrase: flags.hasPassphrase,
      hasNtfy: flags.hasNtfy,
      hasCursorAppId: flags.hasCursorAppId,
      envNames: flags.envNames,
    },
  })
);

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

await app.prepare();

createServer(async (req, res) => {
  try {
    const parsedUrl = parse(req.url, true);
    await handle(req, res, parsedUrl);
  } catch (err) {
    console.error("request error", err);
    res.statusCode = 500;
    res.end("internal server error");
  }
}).listen(port, hostname, () => {
  console.log(`Whale Buy Monitor (next) → http://${hostname}:${port}`);
});
