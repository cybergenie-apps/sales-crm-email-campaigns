import { authClient } from "@/lib/auth";
import { appOrigin } from "@/lib/config";
import { checkOrigin, errorResponse } from "@/lib/http";

export async function POST(request: Request) {
  try {
    checkOrigin(request);
    if (process.env.GOOGLE_SIGN_IN_ENABLED !== "true") return Response.redirect(appOrigin() + "/sign-in", 303);
    const client = await authClient();
    const { data, error } = await client.auth.signInWithOAuth({
      provider: "google", options: { redirectTo: appOrigin() + "/auth/callback" },
    });
    if (error || !data.url) return Response.redirect(appOrigin() + "/sign-in?error=oauth", 303);
    return Response.redirect(data.url, 303);
  } catch (error) { return errorResponse(error); }
}
