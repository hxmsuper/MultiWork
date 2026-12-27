import { base64url } from "jose";
import { seal, unseal } from "../../packages/contracts/mobile.ts";

export const internet = !!document.documentElement.dataset.internet;
let key: Uint8Array | undefined;
export function readInvitation() {
  const token = new URLSearchParams(location.hash.slice(1)).get("join");
  if (location.hash) history.replaceState(null, "", "/");
  if (internet && token && /^[a-zA-Z0-9_-]{43}$/.test(token))
    key = base64url.decode(token);
  return token;
}
export async function wallFetch(path: string, options: RequestInit = {}) {
  if (!internet) return fetch(path, options);
  if (!key) throw Error("Scan required");
  const id = crypto.randomUUID();
  const body = await seal(key, {
    id,
    path,
    data: options.body ? JSON.parse(String(options.body)) : undefined,
  });
  const result = await fetch("/mobile/link", {
    ...options,
    method: "POST",
    headers: { "content-type": "text/plain" },
    body,
    redirect: "error",
    cache: "no-store",
    signal: options.signal ?? AbortSignal.timeout(10000),
  });
  if (!result.ok) throw Error(String(result.status));
  const response = await unseal(key, await result.text());
  if (response.reply !== id) throw Error("Unexpected reply");
  return new Response(response.body, {
    status: response.status,
    headers: { "content-type": "application/json" },
  });
}
