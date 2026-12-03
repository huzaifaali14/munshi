import Link from "next/link";
import { Mark } from "../components/brand";
import { buttonCls } from "../components/ui";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[70vh] max-w-sm flex-col items-center justify-center gap-3 px-4 text-center">
      <Mark className="size-10" />
      <h1 className="mt-2 text-2xl font-semibold tracking-[-0.015em]">Page not found</h1>
      <p className="text-ink-muted">This record may have been deleted, or the address is wrong.</p>
      <Link href="/overview" className={buttonCls("secondary", "md", "mt-2")}>
        Go to overview
      </Link>
    </main>
  );
}
