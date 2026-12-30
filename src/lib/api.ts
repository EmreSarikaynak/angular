import { supabase } from "./supabase/client";

export class ApiError extends Error {
  constructor(
    public code: string,
    public status: number,
    public data?: Record<string, unknown>,
  ) {
    super(code);
  }
}

/**
 * Yapay zekâ onay kapısı (AppProvider kaydeder). `/api/ai/*` isteklerinden ÖNCE çağrılır; onay yoksa onay
 * ekranını açar ve kullanıcının yanıtını bekler. Böylece yeni eklenen bir yapay zekâ ekranı da kapsanır.
 * Asıl denetim sunucudadır (bkz. src/lib/ai/guard.ts).
 */
type ConsentGate = (force: boolean) => Promise<boolean>;
let aiConsentGate: ConsentGate | null = null;
export function setAiConsentGate(gate: ConsentGate | null) {
  aiConsentGate = gate;
}

type ApiInit = { method?: string; body?: unknown; signal?: AbortSignal; timeoutMs?: number };

/** Kendi backend'imize kimlik doğrulamalı istek. Mobil (native) istemci de aynı sözleşmeyi kullanabilir. */
export async function api<T = unknown>(path: string, init?: ApiInit): Promise<T> {
  if (!path.startsWith("/api/ai/")) return request<T>(path, init);
  const ensure = async (force: boolean) => {
    if (aiConsentGate && !(await aiConsentGate(force))) throw new ApiError("ai_consent_declined", 0);
    if (init?.signal?.aborted) throw new ApiError("cancelled", 0);
  };
  // Yazılı kayıt önce sunucudaki besin tablosunda aranır (Gemini çağrılmaz); onay yalnızca sunucu isterse sorulur.
  const mayBeLocal = path === "/api/ai/analyze" && (init?.body as { kind?: string } | undefined)?.kind === "text";
  if (!mayBeLocal) await ensure(false);
  try {
    return await request<T>(path, init);
  } catch (e) {
    // Onay başka bir cihazda geri alınmış ya da metin sürümü değişmiş: bir kez sorulup istek yinelenir.
    if (!(e instanceof ApiError) || e.code !== "ai_consent_required" || !aiConsentGate) throw e;
    await ensure(true);
    return request<T>(path, init);
  }
}

async function request<T>(path: string, init?: ApiInit): Promise<T> {
  const { data } = await supabase().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new ApiError("unauthorized", 401);
  let res: Response;
  // Sunucu yanıt vermezse arayüzün sonsuza dek beklememesi için istemci tarafı zaman aşımı (sunucu işlevi en çok 60 sn çalışır).
  const timeout = AbortSignal.timeout(init?.timeoutMs ?? 75_000);
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  try {
    res = await fetch(path, {
      signal,
      method: init?.method ?? (init?.body !== undefined ? "POST" : "GET"),
      headers: { Authorization: `Bearer ${token}`, ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch (e) {
    if (init?.signal?.aborted) throw new ApiError("cancelled", 0);
    if ((e as Error).name === "TimeoutError" || (e as Error).name === "AbortError") throw new ApiError("timeout", 0);
    throw new ApiError("offline", 0);
  }
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(String(payload.error ?? "server_error"), res.status, payload);
  return payload as T;
}
