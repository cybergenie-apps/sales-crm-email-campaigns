import { redirect } from "next/navigation";
import { currentMember } from "@/lib/auth";
import { demoMode } from "@/lib/config";
import { SignIn } from "@/components/public-forms";

export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  if (await currentMember()) redirect("/workspace/today");
  const query = await searchParams;
  return <SignIn demo={demoMode()} google={process.env.GOOGLE_SIGN_IN_ENABLED === "true"}
    oauthError={query.error === "membership" ? "Ask the owner to add your account to the workspace."
            : query.error === "credentials" ? "Check your email address and password."
      : query.error ? "Sign-in could not be completed. Try again." : ""} />;
}
