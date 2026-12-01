import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { lockWorkspace, database, transaction } from "../lib/db";
import { id, name } from "../lib/domain";

if (existsSync(".env.local")) loadEnvFile(".env.local");
const user = id.safeParse(process.argv[2]);
const label = name.safeParse(process.argv[3]);
if (!user.success || !label.success) throw new Error('Usage: npm run owner:setup -- <Supabase user UUID> "Owner Name"');
try {
  await transaction(async (sql) => {
    await lockWorkspace(sql);
    const [owner] = await sql`select id from crm.members where role = 'owner'`;
    if (owner) {
      if (owner.id === user.data) return;
      throw new Error("This CRM already has an owner.");
    }
    await sql`insert into crm.members (id, name, role) values (${user.data}, ${label.data}, 'owner')`;
  });
  console.log("Owner linked. Sign in using this Supabase Auth account.");
} catch (error) {
  if (typeof error === "object" && error && "code" in error && error.code === "23503") {
    throw new Error("Create the Supabase Auth user before linking the owner.");
  }
  throw error;
} finally {
  await database().end();
}
