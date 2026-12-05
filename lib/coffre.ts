import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Le coffre vit dans le projet Supabase « drive » (valeurs publiques : l'URL et la clé publishable).
// Toute la sécurité est côté serveur : la fonction « coffre » vérifie le code et les droits à chaque appel.
export const COFFRE_URL = "https://xyjqgeavptuudjqbmjvc.supabase.co";
const COFFRE_KEY = "sb_publishable_CWxwK1EXusGTLmO4eelYGQ_K3ludgEE";
const BUCKET = "coffre";
const SESSION_KEY = "coffre-session";

export type InfoItem = { label: string; value: string };
export type BaseStatus = "actif" | "verrouillé" | "archivé";

export type Base = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  category: string | null;
  owner: string | null;
  status: BaseStatus;
  info: InfoItem[];
  parent_id: string | null;
  created_at: string;
  updated_at: string;
  file_count?: number;
};

export type CoffreFile = {
  id: string;
  base_id: string;
  name: string;
  path: string;
  size: number;
  mime_type: string | null;
  description: string | null;
  created_at: string;
  base_code?: string;
  base_name?: string;
};

export type LogRow = {
  id: number;
  at: string;
  actor: string;
  action: string;
  base_id: string | null;
  base_name: string | null;
  detail: string | null;
};

export type Session = { token: string; role: "admin" | "viewer"; base_id: string | null };

export type BaseForm = {
  code: string;
  name: string;
  description: string;
  category: string;
  owner: string;
  status: BaseStatus;
  info: InfoItem[];
  parent_id: string | null;
};

type Failure = { ok: false; error: string; locked?: boolean; status: number };
export type Result<T> = ({ ok: true } & T) | Failure;

async function call<T>(action: string, payload: Record<string, unknown> = {}, token?: string): Promise<Result<T>> {
  try {
    const res = await fetch(`${COFFRE_URL}/functions/v1/coffre`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, token, ...payload }),
    });
    const data = await res.json();
    if (data && data.ok) return data as Result<T>;
    return { ok: false, error: (data && data.error) || "Erreur", locked: data ? data.locked : undefined, status: res.status };
  } catch {
    return { ok: false, error: "Serveur injoignable.", status: 0 };
  }
}

// ---- Session (onglet seulement : elle disparaît à la fermeture) ----
export function loadSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}
export function saveSession(s: Session) {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
  } catch {
    /* sans stockage, la session ne survit pas à un rechargement */
  }
}
export function clearSession() {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* rien à faire */
  }
}

// ---- Appels ----
export async function login(code: string): Promise<Result<{ role: "admin" | "viewer"; token: string; base_id?: string }>> {
  return call("login", { code });
}
export const me = (token: string) => call<{ role: "admin" | "viewer"; base_id: string | null }>("me", {}, token);
export const logout = (token: string) => call<object>("logout", {}, token);
export const listBases = (token: string) => call<{ bases: Base[] }>("list_bases", {}, token);
export type BaseParent = { id: string; name: string; code?: string };
// ref.within : cherche, par son code, une sous-base directe de la base indiquée
export const getBase = (token: string, ref: { id?: string; code?: string; within?: string }) =>
  call<{ base: Base; files: CoffreFile[]; children: Base[]; child_count: number; parent: BaseParent | null }>("get_base", ref, token);
export const saveBase = (token: string, form: BaseForm, id?: string) =>
  call<{ base: Base }>("save_base", { id, ...form }, token);
export const deleteBase = (token: string, id: string) => call<object>("delete_base", { id }, token);
export const listFiles = (token: string) => call<{ files: CoffreFile[] }>("list_files", {}, token);
export const readLog = (token: string, baseId?: string) => call<{ rows: LogRow[] }>("log", { base_id: baseId, limit: 300 }, token);
export const search = (token: string, q: string) => call<{ bases: Base[]; files: CoffreFile[] }>("search", { q }, token);
export const fileUrl = (token: string, id: string, download = false) => call<{ url: string }>("file_url", { id, download }, token);
export const updateFile = (token: string, id: string, patch: { name?: string; description?: string }) =>
  call<{ file: CoffreFile }>("update_file", { id, ...patch }, token);
export const deleteFile = (token: string, id: string) => call<object>("delete_file", { id }, token);

let storage: SupabaseClient | null = null;
function storageClient(): SupabaseClient {
  if (!storage) storage = createClient(COFFRE_URL, COFFRE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  return storage;
}

// Envoi d'un fichier : lien d'envoi signé (serveur) → envoi direct vers le stockage → enregistrement
export async function uploadFile(token: string, baseId: string, file: File): Promise<Result<{ file: CoffreFile }>> {
  const up = await call<{ path: string; token: string }>("upload_url", { base_id: baseId, name: file.name, size: file.size }, token);
  if (!up.ok) return up;
  const { error } = await storageClient()
    .storage.from(BUCKET)
    .uploadToSignedUrl(up.path, up.token, file, { contentType: file.type || "application/octet-stream" });
  if (error) return { ok: false, error: error.message, status: 0 };
  return call<{ file: CoffreFile }>(
    "commit_file",
    { base_id: baseId, path: up.path, name: file.name, size: file.size, mime: file.type || null },
    token
  );
}

// Code aléatoire lisible (sans caractères ambigus), pour « Générer »
export function randomCode(length = 12): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) out += alphabet[bytes[i] % alphabet.length];
  return out.slice(0, 4) + "-" + out.slice(4, 8) + "-" + out.slice(8);
}

export function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
