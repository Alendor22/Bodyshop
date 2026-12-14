import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";

// Staff-only API surface. POST /api/jobs (customer intake) stays public on purpose;
// so is POST /api/jobs/:id/photos (token-checked). Staff routes still check the staff allowlist in the route itself.
const staffRoute = createRouteMatcher(["/api/jobs(.*)", "/api/estimates(.*)"]);

// Customer-facing endpoints: create a request, and attach photos with the token it returned.
function isPublicIntake(request: NextRequest) {
  if (request.method !== "POST") return false;
  const path = request.nextUrl.pathname.replace(/\/$/, "");
  return path === "/api/jobs" || /^\/api\/jobs\/[^/]+\/photos(\/complete)?$/.test(path);
}

const clerkHandler = clerkMiddleware(async (auth, request) => {
  if (staffRoute(request) && !isPublicIntake(request)) await auth.protect();
});

export default function middleware(request: NextRequest, event: NextFetchEvent) {
  if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY || !process.env.CLERK_SECRET_KEY) {
    // Without Clerk, staff routes fail closed in requireStaff(); intake stays reachable.
    return NextResponse.next();
  }
  return clerkHandler(request, event);
}

export const config = {
  matcher: ["/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)", "/(api|trpc)(.*)"]
};
