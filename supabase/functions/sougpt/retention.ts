import { sql, auth } from "./core.ts";
export async function expireConversations(deadline: number) {
  if (!auth) return;
  await sql`update sougpt.messages set state='failed' where state='streaming' and created_at<now()-interval '3 minutes'`;
  const candidates =
    await sql`select c.id,c.owner from sougpt.conversations c join sougpt.profiles p on p.id=c.owner where p.retention_days is not null and c.updated_at<now()-p.retention_days*interval '1 day' order by c.updated_at limit 100`;
  for (const row of candidates) {
    if (deadline - Date.now() < 20_000) return;
    await sql.begin(async (tx) => {
      const [locked] =
        await tx`select c.id from sougpt.conversations c join sougpt.profiles p on p.id=c.owner where c.id=${row.id} and c.updated_at<now()-p.retention_days*interval '1 day' for update of c skip locked`;
      if (!locked) return;
      const files =
        await tx`select id, object_key from sougpt.attachments where conversation=${row.id}`;
      for (let i = 0; i < files.length; i += 100) {
        if (deadline - Date.now() < 20_000) return;
        const r = await auth!.storage
          .from("sougpt-private")
          .remove(files.slice(i, i + 100).map((f) => f.object_key));
        if (r.error) throw Error("Storage unavailable");
        await tx`delete from sougpt.attachments where id = any(${tx.array(files.slice(i, i + 100).map((f) => f.id))}::uuid[])`;
      }
      await tx`delete from sougpt.conversations where id=${row.id}`;
    });
  }
}
