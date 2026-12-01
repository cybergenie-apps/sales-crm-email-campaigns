import { requireManager, requireMember } from "@/lib/auth";
import { campaignAction } from "@/lib/campaigns";
import { demoMode, UserError } from "@/lib/config";
import { crmAction } from "@/lib/crm";
import { transaction, lockWorkspace } from "@/lib/db";
import { action } from "@/lib/domain";
import { checkOrigin, errorResponse, requestJson } from "@/lib/http";
import { runWorker } from "@/lib/journey-worker";

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const member = await requireMember();
    const input = action.parse(await requestJson(request));
    if (input.action === "demo.tick") {
      if (!demoMode()) throw new UserError("The simulator is only available locally.", 404);
      requireManager(member);
      return Response.json(await runWorker());
    }
    const result = await transaction(async (sql) => {
      await lockWorkspace(sql);
      const [active] = await sql<typeof member[]>`select id, name, role from crm.members where id = ${member.id} and active`;
      if (!active) throw new UserError("Your workspace access changed.", 403);
      const handled = await crmAction(sql, active, input);
      return handled ?? await campaignAction(sql, active, input);
    });
    if (!result) throw new UserError("This action is unavailable.");
    return Response.json(result);
  } catch (error) { return errorResponse(error); }
}
