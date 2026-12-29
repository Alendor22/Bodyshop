"use client";
import { useEffect, useState } from "react";

export function StaffAccessNotice() {
  const [state, setState] = useState("checking");
  const [userId, setUserId] = useState("");
  useEffect(() => {
    let active = true;
    fetch("/api/staff/status", { cache: "no-store" }).then(r => r.json()).then(p => {
      if (active) { setState(p.state || "auth_error"); setUserId(p.userId || ""); }
    }).catch(() => { if (active) setState("auth_error"); });
    return () => { active = false; };
  }, []);
  const messages: Record<string, [string, string]> = {
    checking: ["Checking access", "Checking your staff session."],
    signed_out: ["Staff sign-in required", "Sign in with your Bodyshop staff account."],
    not_allowed: ["Staff access required", "You are signed in, but this account is not on the staff allowlist."],
    unconfigured: ["Staff sign-in is not configured", "Ask the administrator to configure Clerk in Vercel."],
    auth_error: ["Could not verify sign-in", "Refresh or sign in again. The administrator can check Clerk configuration."],
    authorized: ["Work orders could not load", "Your staff session is authorized. Refresh to retry or check the database connection."]
  };
  const [title, message] = messages[state] || messages.auth_error;
  return <div className="empty-state" role="status"><strong>{title}</strong>{message}
    {state === "not_allowed" && <p>Administrator: add this Clerk user ID to STAFF_USER_IDS: <code>{userId}</code></p>}
    {state === "signed_out" && <div className="top-actions"><a className="button-primary" href="/sign-in?redirect_url=/">Sign in</a></div>}
    {state === "authorized" && <button className="button-secondary" onClick={() => window.location.reload()}>Retry</button>}
  </div>;
}
