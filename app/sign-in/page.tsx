import { connection } from "next/server";
import { Suspense } from "react";
import { SignInForm } from "@/components/SignInForm";
import { Logo } from "@/components/ui";

/** Which sign-in buttons to show is read from the server's settings on each request, not at build time. */
async function Form() {
  await connection();
  const has = (name: string) => !!process.env[`${name}_CLIENT_ID`] && !!process.env[`${name}_CLIENT_SECRET`];
  return <SignInForm github={has("GITHUB")} google={has("GOOGLE")} />;
}

export default function SignInPage() {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-col gap-6 px-6 py-16">
      <Logo />
      <Suspense>
        <Form />
      </Suspense>
    </main>
  );
}
