import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { authUserSchema, healthResponseSchema } from "@munshi/contracts";
import { API, SERVER_API } from "../lib/api";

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
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-5 px-4">
      <h1 className="text-4xl font-semibold tracking-tight">Munshi</h1>
      <p className="text-stone-600">Send receipts, notes and reminders on WhatsApp. They land here, organized.</p>
      {auth_error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">Sign-in failed. Please try again.</p>}
      <a
        href={`${API}/auth/google`}
        className="w-fit rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700"
      >
        Sign in with Google
      </a>
      {!up && <p className="text-sm text-red-700">The service is unavailable right now.</p>}
    </main>
  );
}
