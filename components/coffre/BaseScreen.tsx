"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  deleteBase,
  deleteFile,
  fileUrl,
  fmtDateTime,
  getBase,
  listBases,
  randomCode,
  readLog,
  saveBase,
  updateFile,
  uploadFile,
  type Base,
  type BaseForm,
  type BaseParent,
  type BaseStatus,
  type CoffreFile,
  type LogRow,
} from "@/lib/coffre";
import { KIND_ICON, formatSize, kindOf } from "@/lib/files";
import type { Ctx } from "./types";
import CoffrePreview from "./CoffrePreview";
import DrivePicker from "./DrivePicker";
import { BUCKET, getSupabase, type FileRow } from "@/lib/supabase";
import Grid, { type Col } from "./Grid";

const EMPTY: BaseForm = { code: "", name: "", description: "", category: "", owner: "", status: "actif", info: [], parent_id: null };
const CATEGORIES = ["Document", "Contrat", "Facture", "Rapport", "Technique", "Administratif", "Autre"];
const STATUSES: BaseStatus[] = ["actif", "archivé", "verrouillé"];

function toForm(b: Base): BaseForm {
  return {
    code: b.code,
    name: b.name,
    description: b.description ?? "",
    category: b.category ?? "",
    owner: b.owner ?? "",
    status: b.status,
    info: b.info ?? [],
    parent_id: b.parent_id ?? null,
  };
}

const LOG_COLS: Col<LogRow>[] = [
  { key: "at", label: "Date et heure", get: (r) => r.at, render: (r) => fmtDateTime(r.at) },
  { key: "actor", label: "Acteur", get: (r) => (r.actor === "admin" ? "Administrateur" : "Code d'accès") },
  { key: "action", label: "Action", get: (r) => r.action },
  { key: "detail", label: "Détail", get: (r) => r.detail ?? "" },
];

type Props = { ctx: Ctx; mode: "create" | "change" | "display"; id?: string; parentId?: string };

// ---- Sélection des fichiers (écran de sélection façon SAP) ----
type Filters = {
  name: string;
  type: string;
  desc: string;
  from: string;
  to: string;
  minSize: string;
  maxSize: string;
  unit: "Ko" | "Mo";
  sort: "date" | "name" | "size" | "type";
  dir: "desc" | "asc";
};
const NO_FILTER: Filters = { name: "", type: "", desc: "", from: "", to: "", minSize: "", maxSize: "", unit: "Mo", sort: "date", dir: "desc" };
const TYPES: { v: string; label: string }[] = [
  { v: "", label: "Tous les types" },
  { v: "image", label: "Images" },
  { v: "pdf", label: "PDF" },
  { v: "word", label: "Word / ODT" },
  { v: "text", label: "Texte / code" },
  { v: "video", label: "Vidéos" },
  { v: "audio", label: "Audio" },
  { v: "other", label: "Autres" },
];
const extOf = (f: { name: string }) => f.name.split(".").pop()?.toLowerCase() ?? "";

function matchType(f: CoffreFile, t: string): boolean {
  if (!t) return true;
  const ext = extOf(f);
  const k = kindOf(f);
  if (t === "word") return k === "word" || k === "odt" || ext === "doc" || ext === "docx" || ext === "odt";
  if (t === "other") return k === "other" && ext !== "doc";
  return k === t;
}

function applyFilters(files: CoffreFile[], f: Filters): CoffreFile[] {
  const n = f.name.trim().toLowerCase();
  const d = f.desc.trim().toLowerCase();
  const mult = f.unit === "Mo" ? 1024 * 1024 : 1024;
  const min = f.minSize.trim() === "" ? null : Number(f.minSize.replace(",", ".")) * mult;
  const max = f.maxSize.trim() === "" ? null : Number(f.maxSize.replace(",", ".")) * mult;
  const from = f.from ? new Date(f.from + "T00:00:00").getTime() : null;
  const to = f.to ? new Date(f.to + "T23:59:59.999").getTime() : null;
  const out = files.filter((x) => {
    if (n && !x.name.toLowerCase().includes(n)) return false;
    if (d && !(x.description ?? "").toLowerCase().includes(d)) return false;
    if (!matchType(x, f.type)) return false;
    const t = new Date(x.created_at).getTime();
    if (from !== null && t < from) return false;
    if (to !== null && t > to) return false;
    if (min !== null && !isNaN(min) && x.size < min) return false;
    if (max !== null && !isNaN(max) && x.size > max) return false;
    return true;
  });
  const sign = f.dir === "asc" ? 1 : -1;
  out.sort((a, b) => {
    switch (f.sort) {
      case "name":
        return a.name.localeCompare(b.name, "fr", { numeric: true, sensitivity: "base" }) * sign;
      case "size":
        return (a.size - b.size) * sign;
      case "type":
        return extOf(a).localeCompare(extOf(b)) * sign || a.name.localeCompare(b.name, "fr") * sign;
      default:
        return (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) * sign;
    }
  });
  return out;
}

export default function BaseScreen({ ctx, mode, id, parentId }: Props) {
  // Le contexte change à chaque rendu du parent : on le lit via une référence pour ne pas relancer les chargements.
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const { session, isAdmin } = ctx;
  const token = session.token;
  const editable = isAdmin && (mode === "create" || mode === "change");

  const [base, setBase] = useState<Base | null>(null);
  const [files, setFiles] = useState<CoffreFile[]>([]);
  const [form, setForm] = useState<BaseForm>({ ...EMPTY, parent_id: parentId ?? null });
  const [children, setChildren] = useState<Base[]>([]);
  const [childCount, setChildCount] = useState(0);
  const [parent, setParent] = useState<BaseParent | null>(null);
  const [allBases, setAllBases] = useState<Base[]>([]);
  const [filters, setFilters] = useState<Filters>(NO_FILTER);
  const [subCode, setSubCode] = useState("");
  const [picking, setPicking] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(Boolean(id));
  const [tab, setTab] = useState<"general" | "info" | "files" | "log">("general");
  const [busy, setBusy] = useState(false);
  const [logRows, setLogRows] = useState<LogRow[] | null>(null);
  const [preview, setPreview] = useState<CoffreFile | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    const res = await getBase(token, { id });
    setLoading(false);
    if (!ctxRef.current.check(res) || !res.ok) return;
    setBase(res.base);
    setFiles(res.files);
    setChildren(res.children);
    setChildCount(res.child_count);
    setParent(res.parent);
    setForm(toForm(res.base));
    setDirty(false);
  }, [id, token]);

  // Liste des bases (administrateur en modification) : sert au choix de la base parente
  useEffect(() => {
    if (!editable) return;
    let off = false;
    listBases(token).then((r) => {
      if (!off && r.ok) setAllBases(r.bases);
    });
    return () => {
      off = true;
    };
  }, [editable, token]);

  useEffect(() => {
    load();
  }, [load]);

  // Confirmation avant de quitter l'écran avec des modifications non enregistrées
  const setGuard = ctx.setGuard;
  useEffect(() => {
    if (dirty) setGuard(() => window.confirm("Les modifications non enregistrées seront perdues. Quitter quand même ?"));
    else setGuard(null);
    return () => setGuard(null);
  }, [dirty, setGuard]);

  // Historique (administrateur) : chargé à l'ouverture de l'onglet
  const baseId = base ? base.id : null;
  const loadLog = useCallback(async () => {
    if (!baseId) return;
    const res = await readLog(token, baseId);
    if (ctxRef.current.check(res) && res.ok) setLogRows(res.rows);
  }, [baseId, token]);
  useEffect(() => {
    if (tab === "log" && isAdmin) loadLog();
  }, [tab, isAdmin, loadLog]);

  function set<K extends keyof BaseForm>(k: K, v: BaseForm[K]) {
    setForm((f) => ({ ...f, [k]: v }));
    setDirty(true);
  }

  async function save() {
    if (busy) return;
    if (!form.name.trim()) {
      ctx.say("Le nom est obligatoire.", "err");
      setTab("general");
      return;
    }
    if (form.code.trim().length < 6) {
      ctx.say("Le code doit faire au moins 6 caractères.", "err");
      setTab("general");
      return;
    }
    setBusy(true);
    const res = await saveBase(token, form, base ? base.id : undefined);
    setBusy(false);
    if (!ctx.check(res) || !res.ok) return;
    ctx.say(base ? "Base modifiée." : "Base créée.", "ok");
    setDirty(false);
    if (!base) {
      ctx.replace({ t: "BASE", mode: "display", id: res.base.id });
    } else {
      setBase({ ...res.base, file_count: files.length });
      setForm(toForm(res.base));
      if (tab === "log") loadLog();
    }
  }

  // Ctrl+S enregistre (comme dans une transaction de modification)
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    if (!editable) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editable]);

  function switchMode(m: "change" | "display") {
    if (!base) return;
    if (m === "display" && dirty && !window.confirm("Les modifications non enregistrées seront perdues. Continuer ?")) return;
    if (m === "display") {
      setForm(toForm(base));
      setDirty(false);
    }
    ctx.replace({ t: "BASE", mode: m, id: base.id });
  }

  async function refresh() {
    if (dirty && !window.confirm("Les modifications non enregistrées seront perdues. Actualiser quand même ?")) return;
    await load();
    if (tab === "log") await loadLog();
    ctx.say("Données actualisées.", "info");
  }

  async function removeBase() {
    if (!base) return;
    if (!window.confirm(`Supprimer la base « ${base.name} » et ses ${files.length} fichier(s) ? Cette action est définitive.`)) return;
    const res = await deleteBase(token, base.id);
    if (!ctx.check(res)) return;
    ctx.say("Base supprimée.", "ok");
    setDirty(false);
    ctx.replace({ t: "LIST" });
  }

  async function download(f: CoffreFile) {
    const res = await fileUrl(token, f.id, true);
    if (!ctx.check(res) || !res.ok) return;
    window.location.href = res.url;
  }

  async function upload(list: FileList | File[]) {
    if (!base) return;
    const arr = Array.from(list);
    let added = 0;
    for (let i = 0; i < arr.length; i++) {
      setUploading(`${arr[i].name} (${i + 1}/${arr.length})`);
      const res = await uploadFile(token, base.id, arr[i]);
      if (!ctx.check(res)) break;
      added++;
    }
    setUploading(null);
    if (fileInput.current) fileInput.current.value = "";
    if (added) ctx.say(`${added} fichier${added > 1 ? "s" : ""} ajouté${added > 1 ? "s" : ""}.`, "ok");
    const res = await getBase(token, { id: base.id });
    if (res.ok) setFiles(res.files);
  }

  // Déplace des fichiers du Drive (compte Le Carnet) vers cette base : envoi dans le coffre, puis retrait du Drive
  async function moveFromDrive(rows: FileRow[]) {
    if (!base) return;
    if (!window.confirm(`Déplacer ${rows.length} fichier${rows.length > 1 ? "s" : ""} de ton Drive vers « ${base.name} » ? Ils seront retirés de ton Drive.`)) return;
    setPicking(false);
    const supabase = getSupabase();
    let moved = 0;
    let notRemoved = 0;
    let failure: string | null = null;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      setUploading(`${row.name} (${i + 1}/${rows.length})`);
      const signed = await supabase.storage.from(BUCKET).createSignedUrl(row.path, 300);
      if (signed.error || !signed.data) {
        failure = `${row.name} : ${signed.error?.message ?? "lecture impossible"}`;
        break;
      }
      let blob: Blob;
      try {
        const r = await fetch(signed.data.signedUrl);
        if (!r.ok) throw new Error("lecture");
        blob = await r.blob();
      } catch {
        failure = `${row.name} : lecture impossible`;
        break;
      }
      const file = new File([blob], row.name, { type: row.mime_type || blob.type || "application/octet-stream" });
      const res = await uploadFile(token, base.id, file);
      if (!ctx.check(res) || !res.ok) {
        failure = `${row.name} : ${res.ok ? "envoi impossible" : res.error}`;
        break;
      }
      moved++;
      // Le fichier est bien dans le coffre : on le retire du Drive
      const rm = await supabase.storage.from(BUCKET).remove([row.path]);
      const del = rm.error ? { error: rm.error } : await supabase.from("drive_files").delete().eq("id", row.id);
      if (rm.error || del.error) notRemoved++;
    }
    setUploading(null);
    const res = await getBase(token, { id: base.id });
    if (res.ok) setFiles(res.files);
    if (failure) ctx.say(`${moved} fichier(s) déplacé(s). Arrêt : ${failure}`, "err");
    else if (notRemoved) ctx.say(`${moved} fichier(s) copié(s), mais ${notRemoved} n'ont pas pu être retiré(s) du Drive.`, "warn");
    else ctx.say(`${moved} fichier${moved > 1 ? "s" : ""} déplacé${moved > 1 ? "s" : ""} du Drive vers le coffre.`, "ok");
  }

  async function patchFile(f: CoffreFile, patch: { name?: string; description?: string }) {
    const res = await updateFile(token, f.id, patch);
    if (!ctx.check(res) || !res.ok) return;
    setFiles((list) => list.map((x) => (x.id === f.id ? { ...x, ...res.file } : x)));
  }

  async function removeFile(f: CoffreFile) {
    if (!window.confirm(`Supprimer « ${f.name} » ? Cette action est définitive.`)) return;
    const res = await deleteFile(token, f.id);
    if (!ctx.check(res)) return;
    setFiles((list) => list.filter((x) => x.id !== f.id));
    ctx.say("Fichier supprimé.", "ok");
  }

  function setInfoAt(i: number, patch: { label?: string; value?: string }) {
    set(
      "info",
      form.info.map((it, k) => (k === i ? { ...it, ...patch } : it))
    );
  }

  // Bases qui ne peuvent pas devenir parentes : elle-même et toutes ses sous-bases
  const forbiddenParents = new Set<string>();
  if (base) {
    forbiddenParents.add(base.id);
    let grew = true;
    while (grew) {
      grew = false;
      for (const b of allBases) {
        if (b.parent_id && forbiddenParents.has(b.parent_id) && !forbiddenParents.has(b.id)) {
          forbiddenParents.add(b.id);
          grew = true;
        }
      }
    }
  }

  const shownFiles = applyFilters(files, filters);
  const filtered = JSON.stringify(filters) !== JSON.stringify(NO_FILTER);
  const setF = <K extends keyof Filters>(k: K, v: Filters[K]) => setFilters((f) => ({ ...f, [k]: v }));

  async function goSub(e: React.FormEvent) {
    e.preventDefault();
    if (!base || !subCode.trim()) return;
    const res = await getBase(token, { code: subCode.trim(), within: base.id });
    if (!ctx.check(res) || !res.ok) return;
    setSubCode("");
    ctx.nav({ t: "BASE", mode: isAdmin && mode === "change" ? "change" : "display", id: res.base.id });
  }

  const field = (label: string, node: React.ReactNode, wide = false) => (
    <label className={"cf-field" + (wide ? " wide" : "")}>
      <span className="cf-label">{label}</span>
      {node}
    </label>
  );

  if (loading) return <p className="muted cf-pad">Chargement…</p>;

  return (
    <div className="cf-screen">
      <div className="cf-toolbar">
        {editable && (
          <button className="primary" onClick={save} disabled={busy} title="Enregistrer (Ctrl+S)">
            💾 Enregistrer
          </button>
        )}
        {isAdmin && base && mode === "display" && <button onClick={() => switchMode("change")}>✏️ Modifier</button>}
        {isAdmin && base && mode === "change" && <button onClick={() => switchMode("display")}>👁 Afficher</button>}
        {base && parent && <button onClick={() => ctx.nav({ t: "BASE", mode: isAdmin && mode === "change" ? "change" : "display", id: parent.id })}>↑ Base parente</button>}
        {isAdmin && base && <button onClick={() => ctx.nav({ t: "BASE", mode: "create", parentId: base.id })}>＋ Sous-base</button>}
        {base && <button onClick={refresh}>↻ Actualiser</button>}
        {isAdmin && base && (
          <button className="danger" onClick={removeBase}>
            🗑 Supprimer la base
          </button>
        )}
      </div>

      <div className="cf-head">
        <h2>{base ? base.name : form.parent_id ? "Nouvelle sous-base" : "Nouvelle base de données"}</h2>
        {base && <span className={"cf-badge st-" + base.status}>{base.status}</span>}
        {dirty && <span className="cf-badge st-dirty">modifié</span>}
      </div>

      <div className="cf-tabs" role="tablist">
        <button role="tab" aria-selected={tab === "general"} onClick={() => setTab("general")}>
          Général
        </button>
        <button role="tab" aria-selected={tab === "info"} onClick={() => setTab("info")}>
          Infos complémentaires{form.info.length ? ` (${form.info.length})` : ""}
        </button>
        <button role="tab" aria-selected={tab === "files"} onClick={() => setTab("files")}>
          Fichiers{base ? ` (${files.length})` : ""}
        </button>
        {isAdmin && base && (
          <button role="tab" aria-selected={tab === "log"} onClick={() => setTab("log")}>
            Historique
          </button>
        )}
      </div>

      {tab === "general" && (
        <>
          <section className="cf-group">
            <h3>Données générales</h3>
            <div className="cf-fields">
              {field(
                "Code d'accès *",
                editable ? (
                  <span className="cf-code">
                    <input value={form.code} maxLength={64} spellCheck={false} onChange={(e) => set("code", e.target.value)} />
                    <button type="button" onClick={() => set("code", randomCode())}>
                      Générer
                    </button>
                  </span>
                ) : (
                  <code className="cf-val">{form.code}</code>
                )
              )}
              {field(
                "Nom *",
                editable ? (
                  <input value={form.name} maxLength={120} onChange={(e) => set("name", e.target.value)} />
                ) : (
                  <span className="cf-val">{form.name}</span>
                )
              )}
              {isAdmin &&
                field(
                  "Base parente",
                  editable ? (
                    <select value={form.parent_id ?? ""} onChange={(e) => set("parent_id", e.target.value || null)}>
                      <option value="">— Aucune (base principale) —</option>
                      {allBases
                        .filter((b) => !forbiddenParents.has(b.id))
                        .map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name} ({b.code})
                          </option>
                        ))}
                    </select>
                  ) : parent ? (
                    <button type="button" className="linkish" onClick={() => ctx.nav({ t: "BASE", mode: "display", id: parent.id })}>
                      {parent.name}
                    </button>
                  ) : (
                    <span className="cf-val">—</span>
                  )
                )}
              {field(
                "Statut",
                editable ? (
                  <select value={form.status} onChange={(e) => set("status", e.target.value as BaseStatus)}>
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="cf-val">{form.status}</span>
                )
              )}
              {field(
                "Catégorie",
                editable ? (
                  <>
                    <input list="cf-cats" value={form.category} maxLength={60} onChange={(e) => set("category", e.target.value)} />
                    <datalist id="cf-cats">
                      {CATEGORIES.map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                  </>
                ) : (
                  <span className="cf-val">{form.category || "—"}</span>
                )
              )}
              {field(
                "Propriétaire",
                editable ? (
                  <input value={form.owner} maxLength={80} onChange={(e) => set("owner", e.target.value)} />
                ) : (
                  <span className="cf-val">{form.owner || "—"}</span>
                )
              )}
              {field(
                "Description",
                editable ? (
                  <textarea rows={4} value={form.description} maxLength={2000} onChange={(e) => set("description", e.target.value)} />
                ) : (
                  <span className="cf-val pre">{form.description || "—"}</span>
                ),
                true
              )}
            </div>
            {editable && (
              <p className="muted small cf-hint">
                « verrouillé » : le code n&apos;ouvre plus la base. « archivé » : la base reste consultable avec son code.
              </p>
            )}
          </section>
          {base && (
            <section className="cf-group">
              <h3>Administration</h3>
              <div className="cf-fields">
                {field("Créée le", <span className="cf-val">{fmtDateTime(base.created_at)}</span>)}
                {field("Dernière modification", <span className="cf-val">{fmtDateTime(base.updated_at)}</span>)}
                {field("Fichiers", <span className="cf-val">{files.length}</span>)}
                {field("Sous-bases", <span className="cf-val">{childCount}</span>)}
              </div>
            </section>
          )}
        </>
      )}

      {tab === "info" && (
        <section className="cf-group">
          <h3>Infos complémentaires</h3>
          {editable ? (
            <div className="cf-info">
              {form.info.map((it, i) => (
                <div className="cf-info-row" key={i}>
                  <input placeholder="Intitulé" value={it.label} maxLength={80} onChange={(e) => setInfoAt(i, { label: e.target.value })} />
                  <input placeholder="Valeur" value={it.value} maxLength={500} onChange={(e) => setInfoAt(i, { value: e.target.value })} />
                  <button
                    type="button"
                    className="danger"
                    aria-label="Supprimer la ligne"
                    onClick={() =>
                      set(
                        "info",
                        form.info.filter((_, k) => k !== i)
                      )
                    }
                  >
                    ✕
                  </button>
                </div>
              ))}
              <button type="button" disabled={form.info.length >= 60} onClick={() => set("info", [...form.info, { label: "", value: "" }])}>
                ＋ Ajouter une information
              </button>
            </div>
          ) : form.info.length ? (
            <table className="cf-defs">
              <tbody>
                {form.info.map((it, i) => (
                  <tr key={i}>
                    <th>{it.label || "—"}</th>
                    <td>{it.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">Aucune information complémentaire.</p>
          )}
        </section>
      )}

      {tab === "files" && (
        <section className="cf-group">
          <h3>Fichiers</h3>
          {!base ? (
            <p className="muted">Enregistre d&apos;abord la base pour y ajouter des fichiers.</p>
          ) : (
            <>
              <div className="cf-select">
                <h4>Sélection des fichiers</h4>
                <div className="cf-filters">
                  <label className="cf-field">
                    <span className="cf-label">Nom contient</span>
                    <input value={filters.name} onChange={(e) => setF("name", e.target.value)} />
                  </label>
                  <label className="cf-field">
                    <span className="cf-label">Type</span>
                    <select value={filters.type} onChange={(e) => setF("type", e.target.value)}>
                      {TYPES.map((t) => (
                        <option key={t.v} value={t.v}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="cf-field">
                    <span className="cf-label">Description contient</span>
                    <input value={filters.desc} onChange={(e) => setF("desc", e.target.value)} />
                  </label>
                  <label className="cf-field">
                    <span className="cf-label">Ajouté du</span>
                    <input type="date" value={filters.from} onChange={(e) => setF("from", e.target.value)} />
                  </label>
                  <label className="cf-field">
                    <span className="cf-label">au</span>
                    <input type="date" value={filters.to} onChange={(e) => setF("to", e.target.value)} />
                  </label>
                  <div className="cf-field">
                    <span className="cf-label">Taille (min – max)</span>
                    <span className="cf-range">
                      <input inputMode="decimal" aria-label="Taille minimale" value={filters.minSize} onChange={(e) => setF("minSize", e.target.value)} />
                      <input inputMode="decimal" aria-label="Taille maximale" value={filters.maxSize} onChange={(e) => setF("maxSize", e.target.value)} />
                      <select aria-label="Unité" value={filters.unit} onChange={(e) => setF("unit", e.target.value as Filters["unit"])}>
                        <option value="Ko">Ko</option>
                        <option value="Mo">Mo</option>
                      </select>
                    </span>
                  </div>
                  <div className="cf-field">
                    <span className="cf-label">Trier par</span>
                    <span className="cf-range">
                      <select aria-label="Critère de tri" value={filters.sort} onChange={(e) => setF("sort", e.target.value as Filters["sort"])}>
                        <option value="date">Date d&apos;ajout</option>
                        <option value="name">Nom</option>
                        <option value="size">Taille</option>
                        <option value="type">Type</option>
                      </select>
                      <select aria-label="Ordre" value={filters.dir} onChange={(e) => setF("dir", e.target.value as Filters["dir"])}>
                        <option value="desc">Décroissant</option>
                        <option value="asc">Croissant</option>
                      </select>
                    </span>
                  </div>
                  <div className="cf-field">
                    <span className="cf-label">&nbsp;</span>
                    <button type="button" disabled={!filtered} onClick={() => setFilters(NO_FILTER)}>
                      ✕ Réinitialiser
                    </button>
                  </div>
                </div>
                <form className="cf-gosub" onSubmit={goSub}>
                  <label className="cf-field">
                    <span className="cf-label">Aller à la sous-base (code)</span>
                    <span className="cf-code">
                      <input value={subCode} spellCheck={false} autoComplete="off" onChange={(e) => setSubCode(e.target.value)} />
                      <button type="submit" disabled={!subCode.trim()}>
                        Ouvrir ▶
                      </button>
                    </span>
                  </label>
                  {!isAdmin && childCount > 0 && (
                    <span className="muted small">
                      Cette base contient {childCount} sous-base{childCount > 1 ? "s" : ""} : saisis son code pour y accéder.
                    </span>
                  )}
                </form>
                <p className="muted small cf-count">
                  {shownFiles.length} fichier{shownFiles.length > 1 ? "s" : ""}
                  {filtered ? ` sur ${files.length}` : ""}
                </p>
              </div>
              {isAdmin && children.length > 0 && (
                <div className="cf-table-wrap cf-sub">
                  <table className="cf-table">
                    <thead>
                      <tr>
                        <th>Sous-base</th>
                        <th>Code</th>
                        <th>Statut</th>
                        <th className="r">Fichiers</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {children.map((c) => (
                        <tr key={c.id}>
                          <td>📂 {c.name}</td>
                          <td>
                            <code>{c.code}</code>
                          </td>
                          <td>
                            <span className={"cf-badge st-" + c.status}>{c.status}</span>
                          </td>
                          <td className="r">{c.file_count ?? 0}</td>
                          <td>
                            <button onClick={() => ctx.nav({ t: "BASE", mode: mode === "change" ? "change" : "display", id: c.id })}>Ouvrir</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {editable && (
                <div className="cf-toolbar" style={{ marginBottom: 10 }}>
                  <button onClick={() => setPicking(true)} disabled={uploading !== null}>
                    📥 Déplacer depuis mon Drive
                  </button>
                  {uploading && <span className="muted small">Envoi de « {uploading} »…</span>}
                </div>
              )}
              {editable && (
                <div
                  className={"dropzone" + (dragging ? " active" : "")}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    if (e.dataTransfer.files.length) upload(e.dataTransfer.files);
                  }}
                >
                  <input ref={fileInput} type="file" multiple hidden onChange={(e) => e.target.files && upload(e.target.files)} />
                  {uploading ? (
                    <p>Envoi de « {uploading} »…</p>
                  ) : (
                    <>
                      <p>Glisse des fichiers ici</p>
                      <button className="primary" onClick={() => fileInput.current && fileInput.current.click()}>
                        Choisir des fichiers
                      </button>
                      <p className="muted small">50 Mo maximum par fichier</p>
                    </>
                  )}
                </div>
              )}
              <div className="cf-table-wrap">
                <table className="cf-table cf-files">
                  <thead>
                    <tr>
                      <th>Fichier</th>
                      <th className="r">Taille</th>
                      <th>Ajouté le</th>
                      <th>Description</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownFiles.map((f) => (
                      <tr key={f.id}>
                        <td>
                          <span className="cf-fname">
                            <span aria-hidden="true">{KIND_ICON[kindOf(f)]}</span>
                            {editable ? (
                              <input
                                defaultValue={f.name}
                                maxLength={200}
                                aria-label="Nom du fichier"
                                onBlur={(e) => {
                                  const v = e.target.value.trim();
                                  if (v && v !== f.name) patchFile(f, { name: v });
                                  else e.target.value = f.name;
                                }}
                              />
                            ) : (
                              <button type="button" className="linkish" onClick={() => setPreview(f)} title="Ouvrir l'aperçu">
                                {f.name}
                              </button>
                            )}
                          </span>
                        </td>
                        <td className="r">{formatSize(f.size)}</td>
                        <td>{fmtDateTime(f.created_at)}</td>
                        <td>
                          {editable ? (
                            <input
                              defaultValue={f.description ?? ""}
                              maxLength={500}
                              aria-label="Description du fichier"
                              onBlur={(e) => {
                                const v = e.target.value.trim();
                                if (v !== (f.description ?? "")) patchFile(f, { description: v });
                              }}
                            />
                          ) : (
                            f.description || "—"
                          )}
                        </td>
                        <td>
                          <span className="cf-actions">
                            <button onClick={() => setPreview(f)}>Aperçu</button>
                            <button onClick={() => download(f)}>Télécharger</button>
                            {editable && (
                              <button className="danger" onClick={() => removeFile(f)}>
                                Supprimer
                              </button>
                            )}
                          </span>
                        </td>
                      </tr>
                    ))}
                    {shownFiles.length === 0 && (
                      <tr>
                        <td colSpan={5} className="muted cf-empty">
                          {files.length === 0 ? "Aucun fichier dans cette base." : "Aucun fichier ne correspond à la sélection."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}

      {tab === "log" && isAdmin && (
        <section className="cf-group">
          <h3>Historique des modifications</h3>
          {logRows === null ? (
            <p className="muted">Chargement…</p>
          ) : (
            <Grid cols={LOG_COLS} rows={logRows} rowKey={(r) => String(r.id)} empty="Aucun événement." />
          )}
        </section>
      )}

      {picking && <DrivePicker onClose={() => setPicking(false)} onPick={moveFromDrive} />}
      {preview && <CoffrePreview token={token} file={preview} onClose={() => setPreview(null)} onDownload={() => download(preview)} />}
    </div>
  );
}
