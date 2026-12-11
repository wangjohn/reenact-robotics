import { TrialShell } from "@/components/Shell";

/** This page sits beside the sidebar. With ?preview=off it fills the window, as it used to. */
export default function Layout({ children }: { children: React.ReactNode }) {
  return <TrialShell>{children}</TrialShell>;
}
