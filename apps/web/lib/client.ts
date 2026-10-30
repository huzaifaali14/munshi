"use client";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api/v1";

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
}

/** Browser-side call with the session cookie. Never throws: callers show a message from `ok`/`status`. */
export async function api<T = unknown>(path: string, method = "GET", body?: unknown): Promise<ApiResult<T>> {
  try {
    const res = await fetch(`${API_URL}${path}`, {
      method,
      credentials: "include",
      headers: body !== undefined ? { "content-type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, data: text ? (JSON.parse(text) as T) : null };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

export function problem(status: number): string {
  if (status === 0) return "Could not reach the server.";
  if (status === 409) return "This changed elsewhere. Reload to see the latest version.";
  if (status === 429) return "Too many requests. Please wait a moment.";
  if (status === 422 || status === 400) return "Please check the values and try again.";
  return "Something went wrong. Please try again.";
}
