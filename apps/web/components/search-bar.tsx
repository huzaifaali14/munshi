import type { ReactNode } from "react";
import { Search } from "lucide-react";
import { Button, Input } from "./ui";

export function SearchBar({ q, placeholder, autoFocus, children }: { q?: string; placeholder: string; autoFocus?: boolean; children?: ReactNode }) {
  return (
    <form method="get" role="search" className="flex max-w-2xl flex-wrap gap-2 sm:flex-nowrap">
      <Input name="q" type="search" defaultValue={q} placeholder={placeholder} aria-label={placeholder} maxLength={200} autoFocus={autoFocus} />
      {children}
      <Button type="submit">
        <Search aria-hidden="true" />
        Search
      </Button>
    </form>
  );
}
