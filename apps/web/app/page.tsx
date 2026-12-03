import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { authUserSchema, healthResponseSchema } from "@munshi/contracts";
import { Bell, FileText, NotebookPen, Receipt } from "lucide-react";
import { Mark } from "../components/brand";
import { Alert, buttonCls } from "../components/ui";
import { API, SERVER_API } from "../lib/api";

const EXAMPLES = [
  { icon: Receipt, said: "Spent 1,250 on lunch", kept: "An expense in your records, with a category" },
  { icon: Bell, said: "Remind me to pay rent on the 1st", kept: "A reminder sent to you on WhatsApp" },
  { icon: NotebookPen, said: "Note: gate code is at the front desk", kept: "A note you can search" },
  { icon: FileText, said: "Save this as my ID card", kept: "A private document you can ask for later" },
];

export const dynamic = "force-dynamic";

async function isSignedIn(): Promise<boolean> {
  const cookie = (await cookies()).toString();
  if (!cookie) return false;
  try {
    const res = await fetch(`${SERVER_API}/auth/me`, { cache: "no-store", headers: { cookie } });
    return res.ok && authUserSchema.safeParse(await res.json()).success;
  } catch {
    return false;
  }
}

async function apiIsUp(): Promise<boolean> {
  try {
    const res = await fetch(`${SERVER_API}/health/ready`, { cache: "no-store" });
    return healthResponseSchema.parse(await res.json()).status === "ok";
  } catch {
    return false;
  }
}

export default async function Home({ searchParams }: { searchParams: Promise<{ auth_error?: string }> }) {
  if (await isSignedIn()) redirect("/overview");
  const [{ auth_error }, up] = await Promise.all([searchParams, apiIsUp()]);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex h-14 items-center gap-2.5 border-b bg-surface px-4 font-semibold md:px-8">
        <Mark />
        Munshi
      </header>
      <main className="mx-auto grid grid-cols-1 w-full max-w-[1120px] flex-1 items-center gap-12 px-4 py-12 md:grid-cols-2 md:px-8">
        <div className="space-y-5">
          <h1 className="text-4xl leading-tight font-semibold tracking-[-0.025em] text-balance">Your money, notes and reminders, kept in order from WhatsApp.</h1>
          <p className="max-w-md text-base text-ink-muted">Send a receipt, a note or a reminder to Munshi on WhatsApp. It lands here, organized.</p>
          {auth_error && <Alert tone="danger" title="Sign-in failed">Please try again.</Alert>}
          {!up && <Alert tone="danger" title="The service is unavailable right now">Please try again in a few minutes.</Alert>}
          <a href={`${API}/auth/google`} className={buttonCls("primary", "lg")}>
            Sign in with Google
          </a>
        </div>
        <figure aria-label="Example messages to Munshi" className="rounded-lg border bg-surface">
          <figcaption className="border-b px-5 py-3 text-xs font-medium text-ink-muted">What you send, and what Munshi keeps</figcaption>
          <ul className="divide-y divide-line">
            {EXAMPLES.map(({ icon: Icon, said, kept }) => (
              <li key={said} className="flex items-start gap-3 px-5 py-4">
                <span className="grid size-8 flex-none place-items-center rounded-md border bg-surface-subtle text-ink-muted">
                  <Icon aria-hidden="true" className="size-4" />
                </span>
                <div className="min-w-0">
                  <p className="font-medium">&ldquo;{said}&rdquo;</p>
                  <p className="mt-0.5 text-[13px] text-ink-muted">{kept}</p>
                </div>
              </li>
            ))}
          </ul>
        </figure>
      </main>
    </div>
  );
}
