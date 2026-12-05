// Fonction serveur du coffre : seule porte d'entrée vers les tables coffre_* et le bucket « coffre ».
// Elle fait sa propre authentification (champ unique : mot de passe administrateur ou code d'une base),
// donc elle est déployée sans vérification JWT. Le mot de passe n'apparaît nulle part dans ce code :
// il est comparé, côté base, à un hachage bcrypt (fonction coffre_login).
import { createClient } from "npm:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const BUCKET = "coffre";
const MAX_SIZE = 50 * 1024 * 1024;
const STATUSES = ["actif", "verrouillé", "archivé"];

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

class HttpError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

const str = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const orNull = (v: unknown, max: number) => {
  const s = str(v, max);
  return s === "" ? null : s;
};

function cleanInfo(v: unknown) {
  if (!Array.isArray(v)) return [];
  return v
    .slice(0, 60)
    .map((x: any) => ({ label: str(x?.label, 80), value: str(x?.value, 500) }))
    .filter((x) => x.label !== "" || x.value !== "");
}

function safeName(name: string) {
  const s = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .slice(-100);
  return s || "fichier";
}

async function journal(actor: string, action: string, base_id: string | null, detail: string) {
  await db.from("coffre_journal").insert({ actor, action, base_id, detail: detail.slice(0, 500) });
}

async function getBase(id: string) {
  const { data, error } = await db.from("coffre_bases").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError("Base introuvable", 404);
  return data;
}

async function getFile(id: string) {
  const { data, error } = await db.from("coffre_fichiers").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError("Fichier introuvable", 404);
  return data;
}

async function handle(action: string, body: Record<string, any>, req: Request) {
  if (action === "login") {
    const ip =
      (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() ||
      req.headers.get("cf-connecting-ip") ||
      "inconnu";
    const { data, error } = await db.rpc("coffre_login", { p_input: String(body.code ?? ""), p_key: ip });
    if (error) throw error;
    return data;
  }

  const token = String(body.token ?? "");
  const { data: s, error: sessErr } = await db.rpc("coffre_session", { p_token: token });
  if (sessErr) throw sessErr;
  if (!s?.ok) throw new HttpError("Session expirée", 401);
  const isAdmin = s.role === "admin";
  const actor = isAdmin ? "admin" : "code";
  const requireAdmin = () => {
    if (!isAdmin) throw new HttpError("Accès refusé", 403);
  };
  // Un visiteur accède à sa base et à ses sous-bases (tant qu'aucune base du chemin n'est verrouillée).
  const scoped = async (baseId: string) => {
    if (isAdmin) return;
    const { data, error } = await db.from("coffre_bases").select("id, parent_id, status");
    if (error) throw error;
    const byId = new Map((data ?? []).map((b: any) => [b.id, b]));
    let cur: any = byId.get(baseId);
    for (let i = 0; cur && i < 50; i++) {
      if (cur.status === "verrouillé") break;
      if (cur.id === s.base_id) return;
      cur = cur.parent_id ? byId.get(cur.parent_id) : null;
    }
    throw new HttpError("Accès refusé", 403);
  };

  switch (action) {
    case "me":
      return { ok: true, role: s.role, base_id: s.base_id };

    case "logout": {
      await db.rpc("coffre_logout", { p_token: token });
      return { ok: true };
    }

    case "list_bases": {
      requireAdmin();
      const { data, error } = await db
        .from("coffre_bases")
        .select("*, coffre_fichiers(count)")
        .order("name", { ascending: true });
      if (error) throw error;
      const bases = (data ?? []).map((r: any) => {
        const { coffre_fichiers, ...rest } = r;
        return { ...rest, file_count: coffre_fichiers?.[0]?.count ?? 0 };
      });
      return { ok: true, bases };
    }

    case "get_base": {
      let id = String(body.id ?? "");
      if (!id && body.code) {
        const wanted = String(body.code).trim().toLowerCase();
        const { data, error } = await db.from("coffre_bases").select("id, code, parent_id");
        if (error) throw error;
        if (body.within) {
          // Sous-base directe de la base courante, désignée par son code
          const within = String(body.within);
          await scoped(within);
          const hit = (data ?? []).find((b: any) => b.parent_id === within && String(b.code).toLowerCase() === wanted);
          if (!hit) throw new HttpError("Aucune sous-base ne correspond à ce code.", 404);
          id = hit.id;
        } else {
          requireAdmin();
          const hit = (data ?? []).find((b: any) => String(b.code).toLowerCase() === wanted);
          if (!hit) throw new HttpError("Base introuvable", 404);
          id = hit.id;
        }
      }
      if (!id && !isAdmin) id = s.base_id;
      if (!id) throw new HttpError("Base introuvable", 404);
      await scoped(id);
      const base = await getBase(id);
      if (!isAdmin && base.status === "verrouillé") throw new HttpError("Accès refusé", 403);
      const { data: files, error } = await db
        .from("coffre_fichiers")
        .select("*")
        .eq("base_id", id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      const { data: kids, error: kErr } = await db
        .from("coffre_bases")
        .select("*, coffre_fichiers(count)")
        .eq("parent_id", id)
        .order("name", { ascending: true });
      if (kErr) throw kErr;
      const children = (kids ?? []).map((r: any) => {
        const { coffre_fichiers, ...rest } = r;
        return { ...rest, file_count: coffre_fichiers?.[0]?.count ?? 0 };
      });
      let parent: { id: string; name: string; code?: string } | null = null;
      if (base.parent_id && (isAdmin || base.id !== s.base_id)) {
        const par = await getBase(base.parent_id);
        parent = isAdmin ? { id: par.id, name: par.name, code: par.code } : { id: par.id, name: par.name };
      }
      // Un visiteur ne voit ni les noms ni les codes des sous-bases : il doit connaître le code pour y entrer.
      return isAdmin
        ? { ok: true, base, files: files ?? [], children, child_count: children.length, parent }
        : {
            ok: true,
            base,
            files: files ?? [],
            children: [],
            child_count: children.filter((c: any) => c.status !== "verrouillé").length,
            parent,
          };
    }

    case "save_base": {
      requireAdmin();
      const row = {
        code: str(body.code, 64),
        name: str(body.name, 120),
        description: orNull(body.description, 2000),
        category: orNull(body.category, 60),
        owner: orNull(body.owner, 80),
        status: STATUSES.includes(body.status) ? body.status : "actif",
        info: cleanInfo(body.info),
      };
      if (row.name === "") throw new HttpError("Le nom est obligatoire.");
      if (row.code.length < 6) throw new HttpError("Le code doit faire au moins 6 caractères.");
      const { data: reserved, error: rErr } = await db.rpc("coffre_is_admin_password", { p_input: row.code });
      if (rErr) throw rErr;
      if (reserved) throw new HttpError("Ce code n'est pas utilisable.");

      const id = String(body.id ?? "");

      // Base parente (sous-base) : doit exister et ne pas créer de boucle
      const hasParent = body.parent_id !== undefined;
      const parentId = hasParent ? orNull(body.parent_id, 64) : null;
      let parentName = "";
      if (parentId) {
        const par = await getBase(parentId);
        parentName = par.name;
        if (id) {
          const { data: all, error: aErr } = await db.from("coffre_bases").select("id, parent_id");
          if (aErr) throw aErr;
          const byId = new Map((all ?? []).map((b: any) => [b.id, b.parent_id]));
          let cur: string | null = parentId;
          for (let i = 0; cur && i < 50; i++) {
            if (cur === id) throw new HttpError("Une base ne peut pas être sous-base d'elle-même ni de l'une de ses sous-bases.");
            cur = (byId.get(cur) as string | null | undefined) ?? null;
          }
        }
      }
      const rowFull: Record<string, unknown> = hasParent ? { ...row, parent_id: parentId } : { ...row };

      if (id) {
        const old = await getBase(id);
        const labels: Record<string, string> = {
          code: "code",
          name: "nom",
          description: "description",
          category: "catégorie",
          owner: "propriétaire",
          status: "statut",
          info: "infos complémentaires",
          parent_id: "base parente",
        };
        const changed = Object.keys(labels)
          .filter((k) => k in rowFull && JSON.stringify((old as any)[k] ?? null) !== JSON.stringify(rowFull[k] ?? null))
          .map((k) => labels[k]);
        const { data, error } = await db
          .from("coffre_bases")
          .update({ ...rowFull, updated_at: new Date().toISOString() })
          .eq("id", id)
          .select("*")
          .single();
        if (error) {
          if ((error as any).code === "23505") throw new HttpError("Ce code est déjà utilisé par une autre base.");
          throw error;
        }
        if (changed.length) await journal(actor, "modification", id, "Champs modifiés : " + changed.join(", "));
        return { ok: true, base: data };
      }

      const { data, error } = await db.from("coffre_bases").insert(rowFull).select("*").single();
      if (error) {
        if ((error as any).code === "23505") throw new HttpError("Ce code est déjà utilisé par une autre base.");
        throw error;
      }
      await journal(actor, "création", data.id, parentId ? `Sous-base « ${row.name} » créée (dans « ${parentName} »)` : `Base « ${row.name} » créée`);
      return { ok: true, base: data };
    }

    case "delete_base": {
      requireAdmin();
      const id = String(body.id ?? "");
      const base = await getBase(id);
      const { count: childCount, error: cErr } = await db
        .from("coffre_bases")
        .select("id", { count: "exact", head: true })
        .eq("parent_id", id);
      if (cErr) throw cErr;
      if (childCount) throw new HttpError("Cette base contient des sous-bases : supprime-les d'abord.");
      const { data: files } = await db.from("coffre_fichiers").select("path").eq("base_id", id);
      const paths = (files ?? []).map((f: any) => f.path);
      if (paths.length) await db.storage.from(BUCKET).remove(paths);
      const { error } = await db.from("coffre_bases").delete().eq("id", id);
      if (error) throw error;
      await journal(actor, "suppression", id, `Base « ${base.name} » supprimée (${paths.length} fichier(s))`);
      return { ok: true };
    }

    case "upload_url": {
      requireAdmin();
      const baseId = String(body.base_id ?? "");
      await getBase(baseId);
      const name = str(body.name, 200);
      const size = Number(body.size ?? 0);
      if (!name) throw new HttpError("Nom de fichier manquant");
      if (size > MAX_SIZE) throw new HttpError("Fichier trop volumineux (50 Mo maximum).");
      const path = `${baseId}/${crypto.randomUUID()}-${safeName(name)}`;
      const { data, error } = await db.storage.from(BUCKET).createSignedUploadUrl(path);
      if (error || !data) throw new HttpError(error?.message ?? "Envoi impossible", 500);
      return { ok: true, path, token: data.token };
    }

    case "commit_file": {
      requireAdmin();
      const baseId = String(body.base_id ?? "");
      const path = String(body.path ?? "");
      await getBase(baseId);
      if (!path.startsWith(baseId + "/")) throw new HttpError("Chemin invalide");
      const slash = path.lastIndexOf("/");
      const folder = path.slice(0, slash);
      const fileName = path.slice(slash + 1);
      const { data: objs, error: lErr } = await db.storage.from(BUCKET).list(folder, { search: fileName, limit: 10 });
      if (lErr) throw lErr;
      const obj = (objs ?? []).find((o: any) => o.name === fileName);
      if (!obj) throw new HttpError("Fichier introuvable dans le stockage.");
      const size = Number((obj as any).metadata?.size ?? body.size ?? 0);
      const name = str(body.name, 200) || fileName;
      const { data, error } = await db
        .from("coffre_fichiers")
        .insert({
          base_id: baseId,
          name,
          path,
          size,
          mime_type: orNull(body.mime, 120),
          description: orNull(body.description, 500),
        })
        .select("*")
        .single();
      if (error) throw error;
      await journal(actor, "fichier ajouté", baseId, name);
      return { ok: true, file: data };
    }

    case "update_file": {
      requireAdmin();
      const file = await getFile(String(body.id ?? ""));
      const patch: Record<string, unknown> = {};
      if (body.name !== undefined) {
        const n = str(body.name, 200);
        if (!n) throw new HttpError("Le nom du fichier est obligatoire.");
        patch.name = n;
      }
      if (body.description !== undefined) patch.description = orNull(body.description, 500);
      const { data, error } = await db.from("coffre_fichiers").update(patch).eq("id", file.id).select("*").single();
      if (error) throw error;
      await journal(actor, "fichier modifié", file.base_id, file.name);
      return { ok: true, file: data };
    }

    case "delete_file": {
      requireAdmin();
      const file = await getFile(String(body.id ?? ""));
      await db.storage.from(BUCKET).remove([file.path]);
      const { error } = await db.from("coffre_fichiers").delete().eq("id", file.id);
      if (error) throw error;
      await journal(actor, "fichier supprimé", file.base_id, file.name);
      return { ok: true };
    }

    case "file_url": {
      const file = await getFile(String(body.id ?? ""));
      await scoped(file.base_id);
      const download = body.download === true;
      const { data, error } = await db.storage
        .from(BUCKET)
        .createSignedUrl(file.path, 3600, download ? { download: file.name } : undefined);
      if (error || !data) throw new HttpError(error?.message ?? "Lien impossible", 500);
      if (download) await journal(actor, "téléchargement", file.base_id, file.name);
      return { ok: true, url: data.signedUrl };
    }

    case "list_files": {
      requireAdmin();
      const { data, error } = await db
        .from("coffre_fichiers")
        .select("*, coffre_bases(code, name)")
        .order("created_at", { ascending: false })
        .limit(1000);
      if (error) throw error;
      const files = (data ?? []).map((r: any) => {
        const { coffre_bases, ...rest } = r;
        return { ...rest, base_code: coffre_bases?.code ?? "", base_name: coffre_bases?.name ?? "" };
      });
      return { ok: true, files };
    }

    case "log": {
      requireAdmin();
      const limit = Math.min(Math.max(Number(body.limit ?? 200), 1), 500);
      let q = db.from("coffre_journal").select("*").order("at", { ascending: false }).limit(limit);
      if (body.base_id) q = q.eq("base_id", String(body.base_id));
      const { data, error } = await q;
      if (error) throw error;
      const { data: bases } = await db.from("coffre_bases").select("id, name");
      const names = new Map((bases ?? []).map((b: any) => [b.id, b.name]));
      const rows = (data ?? []).map((r: any) => ({ ...r, base_name: r.base_id ? names.get(r.base_id) ?? null : null }));
      return { ok: true, rows };
    }

    case "search": {
      requireAdmin();
      const q = str(body.q, 100).toLowerCase();
      if (!q) return { ok: true, bases: [], files: [] };
      const { data: bases, error } = await db.from("coffre_bases").select("*");
      if (error) throw error;
      const { data: files, error: fErr } = await db
        .from("coffre_fichiers")
        .select("*, coffre_bases(code, name)")
        .limit(2000);
      if (fErr) throw fErr;
      const hasQ = (v: unknown) => String(v ?? "").toLowerCase().includes(q);
      const foundBases = (bases ?? []).filter(
        (b: any) =>
          hasQ(b.code) || hasQ(b.name) || hasQ(b.description) || hasQ(b.category) || hasQ(b.owner) || hasQ(JSON.stringify(b.info))
      );
      const foundFiles = (files ?? [])
        .filter((f: any) => hasQ(f.name) || hasQ(f.description))
        .map((r: any) => {
          const { coffre_bases, ...rest } = r;
          return { ...rest, base_code: coffre_bases?.code ?? "", base_name: coffre_bases?.name ?? "" };
        });
      return { ok: true, bases: foundBases, files: foundFiles };
    }

    default:
      throw new HttpError("Action inconnue");
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  try {
    if (req.method !== "POST") throw new HttpError("Méthode non autorisée", 405);
    if (Number(req.headers.get("content-length") ?? "0") > 200_000) throw new HttpError("Requête trop volumineuse", 413);
    let body: Record<string, any>;
    try {
      body = await req.json();
    } catch {
      throw new HttpError("Requête invalide");
    }
    return json(await handle(String(body?.action ?? ""), body ?? {}, req));
  } catch (e) {
    if (e instanceof HttpError) return json({ ok: false, error: e.message }, e.status);
    console.error(e);
    return json({ ok: false, error: "Erreur du serveur" }, 500);
  }
});
