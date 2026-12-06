import { Shell } from "@/components/Shell";

/** Pages that sit beside the sidebar: Home, Skills and Teach. Claude works and Review fill the window. */
export default function ShellLayout({ children }: { children: React.ReactNode }) {
  return <Shell>{children}</Shell>;
}
