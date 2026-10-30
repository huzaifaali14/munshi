import { cookies } from "next/headers";
import { redirect } from "next/navigation";

/** Browser-facing API base (inlined at build time). */
export const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api/v1";

/** Base for the web server's own calls; in a container this can be the API's internal address. */
export const SERVER_API = process.env.API_INTERNAL_URL ?? API;

interface Parser<T> {
  parse(data: unknown): T;
}

/** Server-side GET that forwards the visitor's session cookie. A 401 sends them to the sign-in page. */
export async function apiGet<T>(path: string, schema: Parser<T>): Promise<T> {
  const cookie = (await cookies()).toString();
  const res = await fetch(`${SERVER_API}${path}`, { cache: "no-store", headers: { cookie } });
  if (res.status === 401) redirect("/");
  if (!res.ok) throw new Error(`API ${res.status} for ${path}`);
  return schema.parse(await res.json());
}

/** Like apiGet but returns null on 404 (for detail pages). */
export async function apiGetOrNull<T>(path: string, schema: Parser<T>): Promise<T | null> {
  const cookie = (await cookies()).toString();
  const res = await fetch(`${SERVER_API}${path}`, { cache: "no-store", headers: { cookie } });
  if (res.status === 401) redirect("/");
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`API ${res.status} for ${path}`);
  return schema.parse(await res.json());
}

/** Server-side POST for read-only endpoints that take a body (search). Same auth handling as apiGet. */
export async function apiPost<T>(path: string, body: unknown, schema: Parser<T>): Promise<T> {
  const cookie = (await cookies()).toString();
  const res = await fetch(`${SERVER_API}${path}`, {
    method: "POST",
    cache: "no-store",
    headers: { cookie, "content-type": "application/json", origin: process.env.WEB_ORIGIN ?? "http://localhost:3000" },
    body: JSON.stringify(body),
  });
  if (res.status === 401) redirect("/");
  if (!res.ok) throw new Error(`API ${res.status} for ${path}`);
  return schema.parse(await res.json());
}
