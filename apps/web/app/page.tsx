import { healthResponseSchema } from "@munshi/contracts";

export const dynamic = "force-dynamic";

async function getApiStatus(): Promise<"up" | "down"> {
  const base = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api/v1";
  try {
    const res = await fetch(`${base}/health/ready`, { cache: "no-store" });
    const parsed = healthResponseSchema.parse(await res.json());
    return parsed.status === "ok" ? "up" : "down";
  } catch {
    return "down";
  }
}

export default async function Home() {
  const api = await getApiStatus();
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 px-4">
      <h1 className="text-4xl font-semibold tracking-tight">Munshi</h1>
      <p className="text-stone-600">Your WhatsApp-first personal scribe.</p>
      <p className="text-sm">
        API: <span className={api === "up" ? "text-emerald-700" : "text-red-700"}>{api}</span>
      </p>
    </main>
  );
}
