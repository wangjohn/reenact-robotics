import { connection } from "next/server";
import { Suspense } from "react";
import { SignInForm } from "@/components/SignInForm";

/** Which sign-in buttons to show is read from the server's settings on each request, not at build time. */
async function Form() {
  await connection();
  const has = (name: string) => !!process.env[`${name}_CLIENT_ID`] && !!process.env[`${name}_CLIENT_SECRET`];
  return <SignInForm github={has("GITHUB")} google={has("GOOGLE")} />;
}

export default function SignInPage() {
  return (
    <Suspense>
      <Form />
    </Suspense>
  );
}
