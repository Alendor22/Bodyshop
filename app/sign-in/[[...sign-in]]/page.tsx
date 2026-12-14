import { SignIn } from "@clerk/nextjs";

export default function SignInPage() {
  if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY || !process.env.CLERK_SECRET_KEY) {
    return <main style={{ padding: 40 }}>Staff sign-in is not configured yet.</main>;
  }
  return <main style={{ display: "grid", placeItems: "center", minHeight: "100vh" }}><SignIn /></main>;
}
