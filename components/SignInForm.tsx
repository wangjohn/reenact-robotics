"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";
import { Button, Card, inputClass } from "./ui";

/** Where to go after signing in: the asked-for page if it is on this site, otherwise the front page. */
function samePage(asked: string | null): string {
  if (!asked || typeof window === "undefined") return "/";
  const url = new URL(asked, window.location.origin);
  // A path that starts with two slashes would be read as another site.
  return url.origin === window.location.origin && !/^\/[/\\]/.test(url.pathname) ? url.pathname + url.search + url.hash : "/";
}

type Mode = "Sign in" | "Create account" | "Enter your code" | "Reset password" | "Choose a new password";

/** Sign in or create an account with GitHub, Google or email. Also handles a forgotten password. */
export function SignInForm({ github, google }: { github: boolean; google: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  const token = params.get("token"); // present when arriving from a password reset email
  const next = samePage(params.get("next"));
  const [mode, setMode] = useState<Mode>(token ? "Choose a new password" : "Sign in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    const result =
      mode === "Sign in"
        ? await authClient.signIn.email({ email, password })
        : mode === "Create account"
          ? await authClient.signUp.email({ name, email, password })
          : mode === "Enter your code"
            ? await authClient.emailOtp.verifyEmail({ email, otp: code.trim() })
            : mode === "Reset password"
              ? await authClient.requestPasswordReset({ email, redirectTo: "/sign-in" })
              : await authClient.resetPassword({ newPassword: password, token: token! });
    setBusy(false);
    const unconfirmed = mode === "Sign in" && result.error?.status === 403;
    if (mode === "Create account" ? !result.error : unconfirmed) {
      setMode("Enter your code");
      setNotice(
        unconfirmed
          ? `Confirm your email first. We sent a code to ${email}.`
          : `We sent a code to ${email}. Reenact is invite-only for now, so no code arrives unless this address was invited. If it was and nothing comes, go back to Sign in and reset your password.`,
      );
    } else if (result.error) setError(mode === "Enter your code" ? "That code is wrong or too old. Sign in again to get a new one." : (result.error.message ?? "Something went wrong."));
    else if (mode === "Sign in" || mode === "Enter your code") router.push(next);
    else if (mode === "Reset password") setNotice(`If ${email} has an account, a reset link is on its way.`);
    else {
      setMode("Sign in");
      setPassword("");
      setNotice("Password changed. Sign in with the new one.");
    }
  };

  const social = (provider: "github" | "google") => void authClient.signIn.social({ provider, callbackURL: next });
  const wantsEmail = mode !== "Choose a new password" && mode !== "Enter your code";
  const wantsPassword = mode !== "Reset password" && mode !== "Enter your code";
  const switchTo = (to: Mode) => (
    <button type="button" className="font-medium text-primary hover:underline" onClick={() => (setMode(to), setError(null), setNotice(null))}>
      {to}
    </button>
  );

  return (
    <Card className="flex flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">{mode}</h1>
      {(mode === "Sign in" || mode === "Create account") && (github || google) && (
        <>
          {github && <Button onClick={() => social("github")}>Continue with GitHub</Button>}
          {google && <Button onClick={() => social("google")}>Continue with Google</Button>}
          <p className="text-center text-xs text-muted">or use your email</p>
        </>
      )}
      <form className="flex flex-col gap-3" onSubmit={(e) => void submit(e)}>
        {mode === "Create account" && (
          <input className={`${inputClass} h-11`} placeholder="Your name" aria-label="Your name" autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} />
        )}
        {wantsEmail && (
          <input className={`${inputClass} h-11`} type="email" placeholder="Email" aria-label="Email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        )}
        {mode === "Enter your code" && (
          <input className={`${inputClass} h-11`} inputMode="numeric" placeholder="Code from the email" aria-label="Code" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} />
        )}
        {wantsPassword && (
          <input
            className={`${inputClass} h-11`}
            type="password"
            placeholder={mode === "Sign in" ? "Password" : "Password, 8 characters or more"}
            aria-label="Password"
            autoComplete={mode === "Sign in" ? "current-password" : "new-password"}
            minLength={8}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        )}
        <Button variant="primary" type="submit" disabled={busy}>
          {busy ? "One moment…" : mode === "Reset password" ? "Send reset link" : mode === "Enter your code" ? "Confirm" : mode}
        </Button>
      </form>
      {error && <p className="rounded-control bg-fail-soft px-3 py-2 text-sm text-fail">{error}</p>}
      {notice && <p className="rounded-control bg-primary-soft px-3 py-2 text-sm text-primary-ink">{notice}</p>}
      <p className="flex justify-between text-sm text-muted">
        {mode === "Sign in" ? (
          <>
            <span>New here? {switchTo("Create account")}</span>
            {switchTo("Reset password")}
          </>
        ) : (
          <span>Have an account? {switchTo("Sign in")}</span>
        )}
      </p>
    </Card>
  );
}
