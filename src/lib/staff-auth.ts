import { auth } from "@clerk/nextjs/server";

export async function requireStaff() {
  if (!process.env.CLERK_SECRET_KEY || !process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) return null;
  const { userId } = await auth();
  if (!userId) return null;
  const allowed = (process.env.STAFF_USER_IDS || "").split(",").map((value) => value.trim()).filter(Boolean);
  return allowed.includes(userId) ? userId : null;
}
