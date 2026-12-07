"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowDownLeft, FileText, LayoutGrid, ListTodo, LogOut, Menu, Monitor, Moon, NotebookPen, PiggyBank, Receipt, ScrollText, Search, Settings, Sun, Trash2, X, type LucideIcon } from "lucide-react";
import { cn } from "../lib/cn";
import { applyTheme, nextTheme, saveTheme, storedTheme, type Theme } from "../lib/theme";
import { Mark } from "./brand";
import { ConfirmProvider } from "./dialog";

const NAV: Array<{ title?: string; items: Array<{ href: string; label: string; icon: LucideIcon }> }> = [
  {
    items: [
      { href: "/overview", label: "Overview", icon: LayoutGrid },
      { href: "/search", label: "Search", icon: Search },
    ],
  },
  {
    title: "Money",
    items: [
      { href: "/expenses", label: "Expenses", icon: Receipt },
      { href: "/income", label: "Income", icon: ArrowDownLeft },
      { href: "/budgets", label: "Budgets and goals", icon: PiggyBank },
      { href: "/reports", label: "Statement", icon: ScrollText },
    ],
  },
  {
    title: "Organizer",
    items: [
      { href: "/tasks", label: "Tasks and reminders", icon: ListTodo },
      { href: "/notes", label: "Notes", icon: NotebookPen },
      { href: "/documents", label: "Documents", icon: FileText },
      { href: "/trash", label: "Trash", icon: Trash2 },
    ],
  },
  { title: "Account", items: [{ href: "/settings", label: "Settings", icon: Settings }] },
];

const THEME: Record<Theme, { label: string; icon: LucideIcon }> = {
  system: { label: "Theme: device", icon: Monitor },
  light: { label: "Theme: light", icon: Sun },
  dark: { label: "Theme: dark", icon: Moon },
};

const row = "flex h-9 w-full items-center gap-2.5 rounded-md px-2 text-left text-sm font-medium transition-colors md:h-8";
const idle = "text-ink-muted hover:bg-surface-hover hover:text-ink";

export function Shell({ name, email, apiUrl, children }: { name: string | null; email: string; apiUrl: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  // The stored choice is only known in the browser, so the first render always says "device".
  const [theme, setTheme] = useState<Theme>("system");

  useEffect(() => setTheme(storedTheme()), []);
  useEffect(() => setMenuOpen(false), [pathname]);

  // While following the device, switch with it.
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme(storedTheme());
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  async function signOut() {
    try {
      await fetch(`${apiUrl}/auth/logout`, { method: "POST", credentials: "include" });
    } finally {
      router.push("/");
      router.refresh();
    }
  }

  function cycleTheme() {
    const next = nextTheme(theme);
    setTheme(next);
    saveTheme(next);
  }

  const ThemeIcon = THEME[theme].icon;

  return (
    <ConfirmProvider>
      <div className="min-h-screen md:flex print:block">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2 focus:shadow-overlay">
          Skip to content
        </a>

        <header className="sticky top-0 z-30 flex h-[53px] items-center justify-between border-b bg-surface px-4 md:hidden print:hidden">
          <Link href="/overview" className="flex items-center gap-2.5 font-semibold">
            <Mark />
            Munshi
          </Link>
          <button
            type="button"
            onClick={() => setMenuOpen(!menuOpen)}
            aria-expanded={menuOpen}
            aria-controls="app-nav"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            className="-mr-2 grid size-control-lg place-items-center rounded-md text-ink-muted hover:bg-surface-hover hover:text-ink"
          >
            {menuOpen ? <X aria-hidden="true" className="size-4" /> : <Menu aria-hidden="true" className="size-4" />}
          </button>
        </header>

        <aside
          id="app-nav"
          className={cn(
            menuOpen ? "flex" : "hidden",
            "fixed inset-x-0 top-[53px] bottom-0 z-20 flex-col overflow-y-auto bg-surface md:sticky md:top-0 md:flex md:h-screen md:w-sidebar md:flex-none md:border-r print:hidden",
          )}
        >
          <Link href="/overview" className="hidden h-14 flex-none items-center gap-2.5 border-b px-4 font-semibold md:flex">
            <Mark />
            Munshi
          </Link>

          <nav aria-label="Main" className="flex flex-1 flex-col gap-5 px-2 py-4">
            {NAV.map((group, i) => (
              <div key={group.title ?? i}>
                {group.title && <p className="px-2 pb-1 text-xs font-medium text-ink-subtle">{group.title}</p>}
                <ul className="flex flex-col gap-0.5">
                  {group.items.map(({ href, label, icon: Icon }) => {
                    const active = pathname === href || pathname.startsWith(`${href}/`);
                    return (
                      <li key={href}>
                        <Link href={href} aria-current={active ? "page" : undefined} className={cn(row, active ? "bg-accent-subtle text-accent-ink" : idle)}>
                          <Icon aria-hidden="true" className="size-4 flex-none" />
                          {label}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>

          <div className="flex flex-col gap-0.5 border-t p-2">
            <p className="truncate px-2 py-1.5 text-xs text-ink-subtle" title={email}>
              {name ?? email}
            </p>
            <button type="button" onClick={cycleTheme} className={cn(row, idle)}>
              <ThemeIcon aria-hidden="true" className="size-4 flex-none" />
              {THEME[theme].label}
            </button>
            <button type="button" onClick={signOut} className={cn(row, idle)}>
              <LogOut aria-hidden="true" className="size-4 flex-none" />
              Sign out
            </button>
          </div>
        </aside>

        <div id="main" tabIndex={-1} className="min-w-0 flex-1 px-4 py-6 outline-none md:px-8 md:py-10 print:p-0">
          <div className="mx-auto max-w-[1120px]">{children}</div>
        </div>
      </div>
    </ConfirmProvider>
  );
}
