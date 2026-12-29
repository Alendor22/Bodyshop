import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";

export const dynamic = "force-dynamic";
export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  if (!process.env.CLERK_SECRET_KEY || !process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY)
    return NextResponse.json({ state: "unconfigured" }, { headers });
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ state: "signed_out" }, { headers });
    const allowed = (process.env.STAFF_USER_IDS || "").split(",").map(x => x.trim()).filter(Boolean);
    return NextResponse.json({ state: allowed.includes(userId) ? "authorized" : "not_allowed", userId }, { headers });
  } catch {
    return NextResponse.json({ state: "auth_error" }, { headers });
  }
}
