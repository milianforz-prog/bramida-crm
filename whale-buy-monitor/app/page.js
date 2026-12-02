import { readFileSync } from "node:fs";
import path from "node:path";
import Script from "next/script";

export const dynamic = "force-dynamic";

function readIndexBody() {
  const file = path.join(process.cwd(), "public", "index.html");
  const raw = readFileSync(file, "utf8");
  const bodyMatch = raw.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  const body = bodyMatch ? bodyMatch[1] : raw;
  // Scripts must be loaded via next/script so they actually run.
  return body.replace(/<script\b[\s\S]*?<\/script>/gi, "").trim();
}

export default function Page() {
  const bodyHtml = readIndexBody();
  return (
    <>
      <div dangerouslySetInnerHTML={{ __html: bodyHtml }} />
      <Script src="/app.js?v=1.8" strategy="afterInteractive" />
    </>
  );
}
