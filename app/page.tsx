import { Dashboard } from "@/components/dashboard";

export default function HomePage() {
  // Clerk's components only work inside its provider, which the layout adds only when configured.
  const clerkEnabled = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY);
  return <Dashboard clerkEnabled={clerkEnabled} />;
}
