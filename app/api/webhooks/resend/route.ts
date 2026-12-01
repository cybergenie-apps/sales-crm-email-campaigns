import { errorResponse, requestText } from "@/lib/http";
import { handleResendEvent, verifiedEvent } from "@/lib/resend-events";

export async function POST(request: Request) {
  try {
    const envelope = verifiedEvent(await requestText(request, 256_000), request.headers);
    if (envelope) await handleResendEvent(envelope.id, envelope.event);
    return Response.json({ received: true });
  } catch (error) { return errorResponse(error); }
}
