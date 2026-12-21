import { AppShell } from "@/components/layout/app-shell";

const AppLayout = ({ children }: { children: React.ReactNode }) => {
  return <AppShell>{children}</AppShell>;
};

export default AppLayout;
