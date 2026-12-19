import { sql } from "drizzle-orm";
import { connection, NextResponse } from "next/server";
import { db } from "@/db";

export const GET = async () => {
  await connection();
  const result = await db.execute(
    sql`SELECT current_database() AS database, now() AS server_time`,
  );
  return NextResponse.json({ ok: true, row: result.rows[0] });
};
