import { connection, NextResponse } from "next/server";
import { getDashboardData } from "@/lib/queries/dashboard";

export const GET = async () => {
  await connection();
  const data = await getDashboardData();
  return NextResponse.json(data);
};
