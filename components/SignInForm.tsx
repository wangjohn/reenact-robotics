"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";
import { ArrowRight } from "lucide-react";
import { Entry } from "./Entry";
import { Button, Input, Note } from "./ui";

/** Where to go after signing in: the asked-for page if it is on this site, otherwise the front page. */
function samePage(asked: string | null): string {
  if (!asked || typeof window === "undefined") return "/";
  const url = new URL(asked, window.location.origin);
  // A path that starts with two slashes would be read as another site.
  return url.origin === window.location.origin && !/^\/[/\\]/.test(url.pathname) ? url.pathname + url.search + url.hash : "/";
}

/** Keeps an access code where the server's sign-up check reads it (lib/auth.ts), so it also covers GitHub and Google. */
function keepAccessCode(code: string) {
  if (!code.trim()) return;
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  document.cookie = `reenact_access=${encodeURIComponent(code.trim())}; path=/; max-age=86400; samesite=lax${secure}`;
}

type Mode = "Sign in" | "Create account" | "Enter your code" | "Reset password" | "Choose a new password";

/** Sign in or create an account with GitHub, Google or email. Also handles a forgotten password. */
export function SignInForm({ github, google }: { github: boolean; google: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  const token = params.get("token"); // present when arriving from a password reset email
  const next = samePage(params.get("next"));
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const linked = params.get("code") ?? ""; // a reviewer's link: /sign-in?code=...
  const [access, setAccess] = useState(linked);
  const [mode, setMode] = useState<Mode>(token ? "Choose a new password" : linked ? "Create account" : "Sign in");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    if (mode === "Create account") keepAccessCode(access);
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
          : `We sent a code to ${email}. Reenact is invite-only for now, so no code arrives unless this address was invited or you gave a valid access code. If nothing comes, check the access code, or go back to Sign in and reset your password.`,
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

  const social = (provider: "github" | "google") => {
    keepAccessCode(access);
    void authClient.signIn.social({ provider, callbackURL: next });
  };
  const wantsEmail = mode !== "Choose a new password" && mode !== "Enter your code";
  const wantsPassword = mode !== "Reset password" && mode !== "Enter your code";
  const switchTo = (to: Mode) => (
    <button type="button" className="font-medium text-ink hover:underline" onClick={() => (setMode(to), setError(null), setNotice(null))}>
      {to}
    </button>
  );

  return (
    <Entry title={mode} line={mode === "Sign in" ? "Reenact is invite-only for now." : undefined}>
      {mode === "Create account" &&
        // Above the GitHub and Google buttons, because a code also lets those create an account.
        (linked ? (
          <Note tone="ok">Your access code is ready. Create an account any way below.</Note>
        ) : (
          <Input placeholder="Access code, if you have one" aria-label="Access code" autoComplete="off" value={access} onChange={(e) => setAccess(e.target.value)} />
        ))}
      {(mode === "Sign in" || mode === "Create account") && (github || google) && (
        <>
          <div className="flex flex-col gap-3">
            {github && (
              <Button onClick={() => social("github")}>
                <GitHubMark /> Continue with GitHub
              </Button>
            )}
            {google && (
              <Button onClick={() => social("google")}>
                <GoogleMark /> Continue with Google
              </Button>
            )}
          </div>
          <div className="flex items-center gap-3 text-xs text-muted">
            <span className="h-px flex-1 bg-ink/10" />
            Or
            <span className="h-px flex-1 bg-ink/10" />
          </div>
        </>
      )}
      <form className="flex flex-col gap-3" onSubmit={(e) => void submit(e)}>
        {mode === "Create account" && (
          <Input placeholder="Your name" aria-label="Your name" autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} />
        )}
        {wantsEmail && (
          <Input type="email" placeholder="Email" aria-label="Email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        )}
        {mode === "Enter your code" && (
          <Input inputMode="numeric" placeholder="Code from the email" aria-label="Code" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} />
        )}
        {wantsPassword && (
          <Input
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
        <Button variant="ink" type="submit" disabled={busy} className="mt-1">
          {busy ? "One moment…" : mode === "Reset password" ? "Send reset link" : mode === "Enter your code" ? "Confirm" : mode}
          {!busy && <ArrowRight size={16} aria-hidden />}
        </Button>
      </form>
      {error && <Note>{error}</Note>}
      {notice && <Note tone="ok">{notice}</Note>}
      <p className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm text-muted">
        {mode === "Sign in" ? (
          <>
            <span>New here? {switchTo("Create account")}</span>
            {switchTo("Reset password")}
          </>
        ) : (
          <span>Have an account? {switchTo("Sign in")}</span>
        )}
      </p>
    </Entry>
  );
}

/** The GitHub and Google marks, drawn as each company asks for its sign-in buttons. */
function GitHubMark() {
  return (
    <svg viewBox="0 0 16 16" className="size-4" fill="currentColor" aria-hidden>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 18 18" className="size-4" aria-hidden>
      <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.91c1.7-1.57 2.69-3.88 2.69-6.62z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.47-.81 5.96-2.18l-2.91-2.26c-.81.54-1.84.86-3.05.86-2.34 0-4.33-1.58-5.04-3.71H.96v2.33A9 9 0 0 0 9 18z" />
      <path fill="#FBBC05" d="M3.96 10.71A5.41 5.41 0 0 1 3.68 9c0-.59.1-1.17.28-1.71V4.96H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.04l3-2.33z" />
      <path fill="#EA4335" d="M9 3.58c1.32 0 2.51.45 3.44 1.35l2.58-2.58A8.65 8.65 0 0 0 9 0 9 9 0 0 0 .96 4.96l3 2.33C4.67 5.16 6.66 3.58 9 3.58z" />
    </svg>
  );
}
