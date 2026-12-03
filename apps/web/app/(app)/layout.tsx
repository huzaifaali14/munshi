import { authUserSchema } from "@munshi/contracts";
import { Shell } from "../../components/shell";
import { API, apiGet } from "../../lib/api";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await apiGet("/auth/me", authUserSchema);
  return (
    <Shell name={user.name} email={user.email} apiUrl={API}>
      {children}
    </Shell>
  );
}
