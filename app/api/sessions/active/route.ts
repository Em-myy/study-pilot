import { getActiveSessionRow, serializeSessions } from "@/lib/queries/sessions";
import { connection, NextResponse } from "next/server";

export const GET = async () => {
  await connection();
  const now = new Date();
  const row = await getActiveSessionRow();
  const [session] = row ? await serializeSessions([row], now) : [];

  return NextResponse.json({
    session: session ?? null,
    serverNow: now.toISOString(),
  });
};
