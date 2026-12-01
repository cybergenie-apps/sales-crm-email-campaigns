import { z } from "zod";
import { appOrigin, UserError } from "./config";

export function checkOrigin(request: Request) {
  const expected = appOrigin();
  const origin = request.headers.get("origin");
  if (origin === expected) return;
  // Native form navigation can omit Origin under a no-referrer policy.
  if ((origin === "null" || origin === null) && request.headers.get("sec-fetch-site") === "same-origin"
    && new URL(request.url).origin === expected) return;
  throw new UserError("Reload the app and try again.", 403);
}

export async function requestText(request: Request, limit = 700_000) {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let result = "";
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return result + decoder.decode();
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new UserError("This request exceeds the size limit.", 413);
    }
    result += decoder.decode(value, { stream: true });
  }
}

export async function requestJson(request: Request) {
  const body = await requestText(request);
  try { return JSON.parse(body) as unknown; }
  catch { throw new UserError("The request was not valid JSON."); }
}

export function errorResponse(error: unknown) {
  if (error instanceof UserError) return Response.json({ error: error.message }, { status: error.status });
  if (error instanceof z.ZodError) {
    const issue = error.issues[0];
    return Response.json({ error: `${issue.path.join(".") || "Input"}: ${issue.message}` }, { status: 400 });
  }
  const code = typeof error === "object" && error && "code" in error ? error.code : "unknown";
  if (code === "23505") return Response.json({ error: "A record with that value already exists." }, { status: 409 });
  if (code === "23503") return Response.json({ error: "That record is missing or is used by another record." }, { status: 409 });
  console.error("Sales CRM request failed", { type: error instanceof Error ? error.name : "unknown", code });
  return Response.json({ error: "Could not complete this request. Try again or contact your workspace owner." }, { status: 500 });
}
