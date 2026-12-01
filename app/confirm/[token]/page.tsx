import { readToken } from "@/lib/content";
import { Brand, PublicFrame } from "@/components/public-forms";

export default async function ConfirmPage({ params }: PageProps<"/confirm/[token]">) {
  const { token } = await params;
  if (token === "done") return <PublicFrame><Brand /><h1>Email preference saved</h1><p>You’ll receive updates from this business.</p></PublicFrame>;
  try { readToken(token, "confirm"); }
  catch { return <PublicFrame><Brand /><h1>This link expired</h1><p>Request a fresh email from the business if you’d like to subscribe.</p></PublicFrame>; }
  return <PublicFrame><Brand /><h1>Confirm your email preferences</h1><p>Choose to receive occasional updates from this business.</p>
    <form method="post" action="/api/preferences/confirm">
      <input type="hidden" name="token" value={token} /><button className="button primary">Confirm subscription</button>
    </form></PublicFrame>;
}
