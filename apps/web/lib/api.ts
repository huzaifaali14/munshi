import { cookies } from "next/headers";
import { redirect } from "next/navigation";

/** Browser-facing API base; also used for server-side calls in this setup. */
export const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api/v1";

interface Parser<T> {
  parse(data: unknown): T;
}

/** Server-side GET that forwards the visitor's session cookie. A 401 sends them to the sign-in page. */
export async function apiGet<T>(path: string, schema: Parser<T>): Promise<T> {
  const cookie = (await cookies()).toString();
  const res = await fetch(`${API}${path}`, { cache: "no-store", headers: { cookie } });
  if (res.status === 401) redirect("/");
  if (!res.ok) throw new Error(`API ${res.status} for ${path}`);
  return schema.parse(await res.json());
}

/** Like apiGet but returns null on 404 (for detail pages). */
export async function apiGetOrNull<T>(path: string, schema: Parser<T>): Promise<T | null> {
  const cookie = (await cookies()).toString();
  const res = await fetch(`${API}${path}`, { cache: "no-store", headers: { cookie } });
  if (res.status === 401) redirect("/");
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`API ${res.status} for ${path}`);
  return schema.parse(await res.json());
}
