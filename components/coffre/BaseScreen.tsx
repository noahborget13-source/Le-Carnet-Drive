"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  deleteBase,
  deleteFile,
  fileUrl,
  fmtDateTime,
  getBase,
  randomCode,
  readLog,
  saveBase,
  updateFile,
  uploadFile,
  type Base,
  type BaseForm,
  type BaseStatus,
  type CoffreFile,
  type LogRow,
} from "@/lib/coffre";
import { KIND_ICON, formatSize, kindOf } from "@/lib/files";
import type { Ctx } from "./types";
import CoffrePreview from "./CoffrePreview";
import Grid, { type Col } from "./Grid";

const EMPTY: BaseForm = { code: "", name: "", description: "", category: "", owner: "", status: "actif", info: [] };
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
  };
}

const LOG_COLS: Col<LogRow>[] = [
  { key: "at", label: "Date et heure", get: (r) => r.at, render: (r) => fmtDateTime(r.at) },
  { key: "actor", label: "Acteur", get: (r) => (r.actor === "admin" ? "Administrateur" : "Code d'accès") },
  { key: "action", label: "Action", get: (r) => r.action },
  { key: "detail", label: "Détail", get: (r) => r.detail ?? "" },
];

type Props = { ctx: Ctx; mode: "create" | "change" | "display"; id?: string };

export default function BaseScreen({ ctx, mode, id }: Props) {
  // Le contexte change à chaque rendu du parent : on le lit via une référence pour ne pas relancer les chargements.
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const { session, isAdmin } = ctx;
  const token = session.token;
  const editable = isAdmin && (mode === "create" || mode === "change");

  const [base, setBase] = useState<Base | null>(null);
  const [files, setFiles] = useState<CoffreFile[]>([]);
  const [form, setForm] = useState<BaseForm>(EMPTY);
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
    setForm(toForm(res.base));
    setDirty(false);
  }, [id, token]);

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
        {base && <button onClick={refresh}>↻ Actualiser</button>}
        {isAdmin && base && (
          <button className="danger" onClick={removeBase}>
            🗑 Supprimer la base
          </button>
        )}
      </div>

      <div className="cf-head">
        <h2>{base ? base.name : "Nouvelle base de données"}</h2>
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
                    {files.map((f) => (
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
                    {files.length === 0 && (
                      <tr>
                        <td colSpan={5} className="muted cf-empty">
                          Aucun fichier dans cette base.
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

      {preview && <CoffrePreview token={token} file={preview} onClose={() => setPreview(null)} onDownload={() => download(preview)} />}
    </div>
  );
}
