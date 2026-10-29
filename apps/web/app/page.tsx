import { cookies } from "next/headers";
import { authUserSchema, healthResponseSchema, type AuthUser } from "@munshi/contracts";
import { LogoutButton } from "./logout-button";

export const dynamic = "force-dynamic";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api/v1";

async function getApiStatus(): Promise<"up" | "down"> {
  try {
    const res = await fetch(`${API}/health/ready`, { cache: "no-store" });
    return healthResponseSchema.parse(await res.json()).status === "ok" ? "up" : "down";
  } catch {
    return "down";
  }
}

async function getUser(): Promise<AuthUser | null> {
  const cookie = (await cookies()).toString();
  if (!cookie) return null;
  try {
    const res = await fetch(`${API}/auth/me`, { cache: "no-store", headers: { cookie } });
    return res.ok ? authUserSchema.parse(await res.json()) : null;
  } catch {
    return null;
  }
}

export default async function Home() {
  const [api, user] = await Promise.all([getApiStatus(), getUser()]);
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 px-4">
      <h1 className="text-4xl font-semibold tracking-tight">Munshi</h1>
      <p className="text-stone-600">Your WhatsApp-first personal scribe.</p>
      {user ? (
        <div className="flex items-center gap-3">
          <span className="text-sm">Signed in as {user.name ?? user.email}</span>
          <LogoutButton apiUrl={API} />
        </div>
      ) : (
        <a
          href={`${API}/auth/google`}
          className="w-fit rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700"
        >
          Sign in with Google
        </a>
      )}
      <p className="text-sm">
        API: <span className={api === "up" ? "text-emerald-700" : "text-red-700"}>{api}</span>
      </p>
    </main>
  );
}
