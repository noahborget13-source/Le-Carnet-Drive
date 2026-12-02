"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getEs, uploadToLibrary, type EsFile, type Folder } from "@/lib/espagnol";
import { KIND_ICON, formatDate, formatSize, kindOf } from "@/lib/files";

// Grande fenêtre « Bibliothèque » pour joindre des fichiers à une publication :
// navigation dans les dossiers, recherche, ajout de fichiers (glisser-déposer), sélection multiple.
export default function FilePicker({
  userId,
  selected,
  onConfirm,
  onClose,
}: {
  userId: string;
  selected: EsFile[];
  onConfirm: (files: EsFile[]) => void;
  onClose: () => void;
}) {
  const [folders, setFolders] = useState<Folder[]>([]);
  const [files, setFiles] = useState<EsFile[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [picked, setPicked] = useState<Map<string, EsFile>>(new Map(selected.map((f): [string, EsFile] => [f.id, f])));
  const inputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const es = getEs();
    const [fo, fi] = await Promise.all([
      es.from("es_folders").select("*").order("name"),
      es.from("es_files").select("*").order("name"),
    ]);
    if (fo.error) setError(fo.error.message);
    else if (fi.error) setError(fi.error.message);
    else {
      setFolders((fo.data ?? []) as Folder[]);
      setFiles((fi.data ?? []) as EsFile[]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const q = query.trim().toLowerCase();
  const path = useMemo(() => {
    const out: Folder[] = [];
    let id = current;
    while (id) {
      const f = folders.find((x) => x.id === id);
      if (!f) break;
      out.unshift(f);
      id = f.parent_id;
    }
    return out;
  }, [current, folders]);
  const folderPath = (id: string | null) => {
    const parts: string[] = [];
    let cur = id;
    while (cur) {
      const f = folders.find((x) => x.id === cur);
      if (!f) break;
      parts.unshift(f.name);
      cur = f.parent_id;
    }
    return parts.join(" / ");
  };

  const subFolders = q ? [] : folders.filter((f) => f.parent_id === current);
  const here = q ? files.filter((f) => f.name.toLowerCase().includes(q)) : files.filter((f) => f.folder_id === current);

  function toggle(f: EsFile) {
    setPicked((prev) => {
      const next = new Map(prev);
      if (next.has(f.id)) next.delete(f.id);
      else next.set(f.id, f);
      return next;
    });
  }
  const allHerePicked = here.length > 0 && here.every((f) => picked.has(f.id));
  function toggleAllHere() {
    setPicked((prev) => {
      const next = new Map(prev);
      if (allHerePicked) here.forEach((f) => next.delete(f.id));
      else here.forEach((f) => next.set(f.id, f));
      return next;
    });
  }

  async function upload(list: FileList | File[]) {
    setError(null);
    setBusy("Envoi…");
    const { created, errors } = await uploadToLibrary(Array.from(list), userId, current, (n) => setBusy(n ? `Envoi de ${n}…` : null));
    if (errors.length) setError(errors.join(" · "));
    setPicked((prev) => {
      const next = new Map(prev);
      created.forEach((f) => next.set(f.id, f));
      return next;
    });
    await load();
    setBusy(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div
        className={`modal picker big${dragging ? " dragging" : ""}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Bibliothèque"
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files.length) void upload(e.dataTransfer.files);
        }}
      >
        <header>
          <strong>📚 Bibliothèque — joindre des fichiers</strong>
          <button onClick={onClose} aria-label="Fermer">✕</button>
        </header>

        <div className="pk-toolbar">
          <nav className="crumbs" aria-label="Dossier">
            <button className="link" onClick={() => { setCurrent(null); setQuery(""); }}>Bibliothèque</button>
            {path.map((f) => (
              <span key={f.id}>
                {" / "}
                <button className="link" onClick={() => { setCurrent(f.id); setQuery(""); }}>{f.name}</button>
              </span>
            ))}
          </nav>
          <input type="search" placeholder="Rechercher dans toute la bibliothèque…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <input ref={inputRef} type="file" multiple hidden onChange={(e) => e.target.files && upload(e.target.files)} />
          <button onClick={() => inputRef.current?.click()} disabled={busy !== null}>⬆ Ajouter des fichiers</button>
        </div>

        <div className="picker-body">
          {error && <p className="error">{error}</p>}
          {busy && <p className="muted small">{busy}</p>}
          {loading ? (
            <p className="muted">Chargement…</p>
          ) : (
            <>
              {current && !q && (
                <button className="pk-up" onClick={() => setCurrent(path.length > 1 ? path[path.length - 2].id : null)}>
                  ↩ Dossier parent
                </button>
              )}
              {subFolders.length > 0 && (
                <div className="pk-folders">
                  {subFolders.map((f) => (
                    <button key={f.id} className="pk-folder" onClick={() => setCurrent(f.id)}>
                      <span className="icon">📁</span>
                      <span className="text">{f.name}</span>
                    </button>
                  ))}
                </div>
              )}
              {here.length > 0 && (
                <label className="pk-all">
                  <input type="checkbox" checked={allHerePicked} onChange={toggleAllHere} />
                  Tout sélectionner {q ? "(résultats)" : "dans ce dossier"}
                </label>
              )}
              {here.length === 0 && subFolders.length === 0 ? (
                <p className="muted empty">
                  {q ? "Aucun fichier ne correspond." : "Ce dossier est vide. Glisse des fichiers ici ou clique sur « Ajouter des fichiers »."}
                </p>
              ) : (
                <ul className="pick-list">
                  {here.map((f) => (
                    <li key={f.id} className={picked.has(f.id) ? "on" : ""}>
                      <label>
                        <input type="checkbox" checked={picked.has(f.id)} onChange={() => toggle(f)} />
                        <span className="icon">{KIND_ICON[kindOf(f)]}</span>
                        <span className="text">
                          {f.name}
                          {q && f.folder_id && <span className="muted small"> · {folderPath(f.folder_id)}</span>}
                        </span>
                        <span className="muted small">{formatSize(f.size)}</span>
                        <span className="muted small pk-date">{formatDate(f.created_at)}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          {dragging && <div className="pk-drop">Dépose tes fichiers pour les ajouter ici</div>}
        </div>

        <footer>
          <span className="muted small">
            {picked.size} fichier{picked.size > 1 ? "s" : ""} sélectionné{picked.size > 1 ? "s" : ""}
            {picked.size > 0 && (
              <>
                {" · "}
                <button className="link" onClick={() => setPicked(new Map())}>Tout désélectionner</button>
              </>
            )}
          </span>
          <span className="pk-actions">
            <button onClick={onClose}>Annuler</button>
            <button className="primary" onClick={() => onConfirm(Array.from(picked.values()))}>
              Joindre{picked.size > 0 ? ` (${picked.size})` : ""}
            </button>
          </span>
        </footer>
      </div>
    </div>
  );
}
