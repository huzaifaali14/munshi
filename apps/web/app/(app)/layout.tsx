import Link from "next/link";
import { authUserSchema } from "@munshi/contracts";
import { LogoutButton } from "../../components/logout-button";
import { API, apiGet } from "../../lib/api";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await apiGet("/auth/me", authUserSchema);

  return (
    <div className="mx-auto min-h-screen max-w-4xl px-4 pb-16">
      <header className="flex flex-wrap items-center justify-between gap-3 py-5">
        <nav className="flex items-center gap-5">
          <Link href="/expenses" className="text-lg font-semibold tracking-tight">
            Munshi
          </Link>
          <Link href="/expenses" className="text-sm text-stone-600 hover:text-stone-900">
            Expenses
          </Link>
          <Link href="/settings" className="text-sm text-stone-600 hover:text-stone-900">
            Settings
          </Link>
        </nav>
        <div className="flex items-center gap-3">
          <span className="hidden text-sm text-stone-600 sm:inline">{user.name ?? user.email}</span>
          <LogoutButton apiUrl={API} />
        </div>
      </header>
      {children}
    </div>
  );
}
