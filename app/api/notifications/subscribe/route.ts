import { eq } from "drizzle-orm";
import { Expo } from "expo-server-sdk";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { pushSubscriptions } from "@/db/schema";
import {
  subscribePushSchema,
  unsubscribePushSchema,
  zodErrorMessage,
} from "@/lib/validators";

export const POST = async (req: Request) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = subscribePushSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: zodErrorMessage(parsed.error) },
      { status: 400 },
    );
  }

  const input = parsed.data;
  if (input.channel === "expo" && !Expo.isExpoPushToken(input.target)) {
    return NextResponse.json(
      { error: "Invalid Expo push token format." },
      { status: 400 },
    );
  }

  const values = {
    channel: input.channel,
    platform: input.platform,
    target: input.target,
    p256dh: input.channel === "web_push" ? input.p256dh : null,
    auth: input.channel === "web_push" ? input.auth : null,
    updatedAt: new Date(),
  };

  const [saved] = await db
    .insert(pushSubscriptions)
    .values(values)
    .onConflictDoUpdate({
      target: pushSubscriptions.target,
      set: values,
    })
    .returning({
      id: pushSubscriptions.id,
      channel: pushSubscriptions.channel,
      platform: pushSubscriptions.platform,
    });

  return NextResponse.json({ subscription: saved }, { status: 201 });
};

export const DELETE = async (req: Request) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = unsubscribePushSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: zodErrorMessage(parsed.error) },
      { status: 400 },
    );
  }

  await db
    .delete(pushSubscriptions)
    .where(eq(pushSubscriptions.target, parsed.data.target));

  return NextResponse.json({ ok: true });
};
