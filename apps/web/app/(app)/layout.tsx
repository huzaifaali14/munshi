import Link from "next/link";
import { authUserSchema } from "@munshi/contracts";
import { LogoutButton } from "../../components/logout-button";
import { API, apiGet } from "../../lib/api";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await apiGet("/auth/me", authUserSchema);

  return (
    <div className="mx-auto min-h-screen max-w-4xl px-4 pb-16">
      <header className="print:hidden flex flex-wrap items-center justify-between gap-3 py-5">
        <nav className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <Link href="/overview" className="text-lg font-semibold tracking-tight">
            Munshi
          </Link>
          {[
            ["/overview", "Overview"],
            ["/expenses", "Expenses"],
            ["/income", "Income"],
            ["/notes", "Notes"],
            ["/documents", "Documents"],
            ["/tasks", "Tasks"],
            ["/budgets", "Budgets"],
            ["/reports", "Statement"],
            ["/search", "Search"],
            ["/settings", "Settings"],
          ].map(([href, label]) => (
            <Link key={href} href={href!} className="text-sm text-stone-600 hover:text-stone-900">
              {label}
            </Link>
          ))}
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
