import { checkOrigin, errorResponse, requestJson } from "@/lib/http";
import { intakeInput, submitInquiry } from "@/lib/intake";

export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const input = intakeInput.parse(await requestJson(request));
    const address = process.env.VERCEL === "1" ? request.headers.get("x-vercel-forwarded-for") : null;
    return Response.json(await submitInquiry(input, address));
  } catch (error) { return errorResponse(error); }
}
