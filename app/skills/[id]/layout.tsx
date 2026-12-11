import { TrialShell } from "@/components/Shell";

/** This page fills the window. The trial layout (components/LookPicker.tsx) puts it beside the sidebar instead. */
export default function Layout({ children }: { children: React.ReactNode }) {
  return <TrialShell>{children}</TrialShell>;
}
