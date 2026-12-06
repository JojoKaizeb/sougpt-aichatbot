import { sql, auth } from "./core";
export async function expireConversations() {
  if (!auth) return;
  const candidates =
    await sql`select c.id,c.owner from conversations c join profiles p on p.id=c.owner where p.retention_days is not null and c.updated_at<now()-p.retention_days*interval '1 day' order by c.updated_at limit 100`;
  for (const row of candidates)
    await sql.begin(async (tx) => {
      const [locked] =
        await tx`select c.id from conversations c join profiles p on p.id=c.owner where c.id=${row.id} and c.updated_at<now()-p.retention_days*interval '1 day' for update of c`;
      if (!locked) return;
      const files =
        await tx`select object_key from attachments where conversation=${row.id}`;
      for (let i = 0; i < files.length; i += 100) {
        const r = await auth!.storage
          .from("sougpt-private")
          .remove(files.slice(i, i + 100).map((f) => f.object_key));
        if (r.error) throw Error("Storage unavailable");
      }
      await tx`delete from conversations where id=${row.id}`;
    });
}
