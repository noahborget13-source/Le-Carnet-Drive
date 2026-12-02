"use client";

import { useEffect, useMemo, useState } from "react";
import { downloadFile, getEs, type ClassRow, type EsFile, type Folder } from "@/lib/espagnol";
import { KIND_ICON, formatDate, formatSize, kindOf } from "@/lib/files";
import EsPreview from "./EsPreview";

type FileShare = { class_id: string; created_at: string; es_files: EsFile | null };
type FolderShare = { folder_id: string; class_id: string; created_at: string };

// Ressources partagées par le professeur : fichiers seuls et dossiers entiers
export default function StudentResources({ classes }: { classes: ClassRow[] }) {
  const [fileShares, setFileShares] = useState<FileShare[]>([]);
  const [folderShares, setFolderShares] = useState<FolderShare[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [folderFiles, setFolderFiles] = useState<EsFile[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [preview, setPreview] = useState<EsFile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const es = getEs();
    (async () => {
      const [fsh, dsh, fo] = await Promise.all([
        es.from("es_file_shares").select("class_id,created_at,es_files(*)").order("created_at", { ascending: false }),
        es.from("es_folder_shares").select("folder_id,class_id,created_at"),
        es.from("es_folders").select("id,parent_id,name"),
      ]);
      const err = fsh.error ?? dsh.error ?? fo.error;
      if (err) {
        setError(err.message);
        return setLoading(false);
      }
      const fl = (fo.data ?? []) as Folder[];
      setFileShares(((fsh.data ?? []) as unknown as FileShare[]).filter((r) => r.es_files));
      setFolderShares((dsh.data ?? []) as FolderShare[]);
      setFolders(fl);
      if (fl.length) {
        const fi = await es.from("es_files").select("*").in("folder_id", fl.map((f) => f.id)).order("name");
        if (fi.error) setError(fi.error.message);
        else setFolderFiles((fi.data ?? []) as EsFile[]);
      }
      setLoading(false);
    })();
  }, []);

  const className = (id: string) => classes.find((c) => c.id === id)?.name ?? "";
  const rootIds = useMemo(() => new Set(folderShares.map((s) => s.folder_id)), [folderShares]);
  const shareOf = (folderId: string) => folderShares.find((s) => s.folder_id === folderId);
  const byId = (id: string | null) => folders.find((f) => f.id === id);

  // fil d'Ariane, du dossier partagé (racine) jusqu'au dossier courant
  const path = useMemo(() => {
    const out: Folder[] = [];
    let cur = current ? byId(current) : undefined;
    while (cur) {
      out.unshift(cur);
      if (rootIds.has(cur.id)) break;
      cur = byId(cur.parent_id);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, folders, rootIds]);

  const q = query.trim().toLowerCase();
  const fileListRoot = fileShares
    .filter((r) => !folderFiles.some((f) => f.id === r.es_files!.id)) // pas deux fois un fichier déjà dans un dossier partagé
    .map((r) => ({ f: r.es_files!, label: `partagé le ${formatDate(r.created_at)}`, class_id: r.class_id }));

  const subFolders = q ? [] : current ? folders.filter((f) => f.parent_id === current) : folders.filter((f) => rootIds.has(f.id));
  const rows = q
    ? [
        ...folderFiles.filter((f) => f.name.toLowerCase().includes(q)).map((f) => ({ f, label: folders.find((x) => x.id === f.folder_id)?.name ?? "", class_id: "" })),
        ...fileListRoot.filter((r) => r.f.name.toLowerCase().includes(q)),
      ]
    : current
      ? folderFiles.filter((f) => f.folder_id === current).map((f) => ({ f, label: formatDate(f.created_at), class_id: "" }))
      : fileListRoot;

  return (
    <section>
      {error && <p className="error">{error}</p>}
      <div className="toolbar">
        <input type="search" placeholder="Rechercher une ressource…" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>

      {current && !q && (
        <nav className="crumbs small">
          <button className="link" onClick={() => setCurrent(null)}>Ressources</button>
          {path.map((f) => (
            <span key={f.id}>
              {" / "}
              <button className="link" onClick={() => setCurrent(f.id)}>{f.name}</button>
            </span>
          ))}
        </nav>
      )}

      {loading ? (
        <p className="muted">Chargement…</p>
      ) : subFolders.length === 0 && rows.length === 0 ? (
        <p className="muted empty">
          {q ? "Aucun résultat." : current ? "Ce dossier est vide." : "Ton professeur n'a pas encore partagé de ressource."}
        </p>
      ) : (
        <ul className="list">
          {current && !q && (
            <li className="up">
              <button className="name" onClick={() => setCurrent(rootIds.has(current) ? null : (byId(current)?.parent_id ?? null))}>
                <span className="icon">↩</span>
                <span className="text">Dossier parent</span>
              </button>
            </li>
          )}
          {subFolders.map((d) => {
            const sh = shareOf(d.id);
            return (
              <li key={d.id}>
                <button className="name" onClick={() => setCurrent(d.id)}>
                  <span className="icon">📁</span>
                  <span className="text">{d.name}</span>
                  {sh && classes.length > 1 && <span className="badge">{className(sh.class_id)}</span>}
                </button>
                <span className="meta muted small">Dossier{sh ? ` · partagé le ${formatDate(sh.created_at)}` : ""}</span>
              </li>
            );
          })}
          {rows.map(({ f, label, class_id }) => (
            <li key={f.id}>
              <button className="name" onClick={() => setPreview(f)} title="Ouvrir l'aperçu">
                <span className="icon">{KIND_ICON[kindOf(f)]}</span>
                <span className="text">{f.name}</span>
                {class_id && classes.length > 1 && <span className="badge">{className(class_id)}</span>}
              </button>
              <span className="meta muted small">{formatSize(f.size)} · {label}</span>
              <span className="actions">
                <button onClick={() => setPreview(f)}>Ouvrir</button>
                <button onClick={() => downloadFile(f).then((m) => m && setError(m))}>Télécharger</button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {preview && <EsPreview file={preview} onClose={() => setPreview(null)} />}
    </section>
  );
}
