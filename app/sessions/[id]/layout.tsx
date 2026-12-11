import { TrialShell } from "@/components/Shell";

/** This page fills the window. The trial layout (?preview=sidebar) puts it beside the sidebar instead. */
export default function Layout({ children }: { children: React.ReactNode }) {
  return <TrialShell>{children}</TrialShell>;
}
