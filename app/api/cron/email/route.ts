import { secretEqual } from "@/lib/config";
import { errorResponse } from "@/lib/http";
import { runWorker } from "@/lib/journey-worker";

export const maxDuration = 60;
export async function GET(request: Request) {
  const value = request.headers.get("authorization") ?? "";
  if (!value.startsWith("Bearer ") || !secretEqual(value.slice(7), process.env.CRON_SECRET)) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  try { return Response.json(await runWorker()); }
  catch (error) { return errorResponse(error); }
}
