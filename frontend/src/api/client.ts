import { storage } from "@/src/utils/storage";

export const BASE = process.env.EXPO_PUBLIC_BACKEND_URL as string;
const TOKEN_KEY = "aim580_auth_token";

export const getToken = () => storage.secureGet(TOKEN_KEY, "");
export const setToken = (t: string) => storage.secureSet(TOKEN_KEY, t);
export const clearToken = () => storage.secureRemove(TOKEN_KEY);

/** JSON API helper. Attaches Bearer token, returns parsed JSON, throws Arabic error.
 *  The thrown Error carries `.status` (HTTP code, 0 for network) so callers can react
 *  to auth-only failures without clearing sessions on transient network hiccups.
 */
export async function api<T = any>(path: string, opts: RequestInit = {}): Promise<T> {
  const token = await getToken();
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(opts.headers as any) };
  if (token) headers.Authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { ...opts, headers });
  } catch {
    const err: any = new Error("تعذّر الاتصال بالخادم. تحقّق من الإنترنت.");
    err.status = 0; // network / offline
    throw err;
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err: any = new Error((data && data.error) || "حدث خطأ. حاول مرة أخرى.");
    err.status = res.status;
    throw err;
  }
  return data as T;
}

/** Build an authenticated media URL (works on web + native) for expo-image / expo-video. */
export function mediaUrl(path: string, token: string | null): string {
  return `${BASE}${path}?token=${encodeURIComponent(token || "")}`;
}
