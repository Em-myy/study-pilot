import { connection, NextResponse } from "next/server";
import { db } from "@/db";
import { appSettings } from "@/db/schema";
import { getAppSettings } from "@/lib/settings";
import { appSettingsSchema, zodErrorMessage } from "@/lib/validators";

export const GET = async () => {
  await connection();
  const settings = await getAppSettings();
  return NextResponse.json({ settings });
};

export const PATCH = async (req: Request) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = appSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: zodErrorMessage(parsed.error) },
      { status: 400 },
    );
  }

  const [saved] = await db
    .insert(appSettings)
    .values({
      id: 1,
      ...parsed.data,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: appSettings.id,
      set: {
        ...parsed.data,
        updatedAt: new Date(),
      },
    })
    .returning();

  return NextResponse.json({ settings: saved });
};
