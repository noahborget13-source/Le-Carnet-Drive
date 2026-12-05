"use client";

import { useEffect, useMemo, useState } from "react";
import { getSupabase, type FileRow, type FolderRow } from "@/lib/supabase";
import { KIND_ICON, formatDate, formatSize, kindOf } from "@/lib/files";

type Props = {
  onClose: () => void;
  onPick: (files: FileRow[]) => void;
};

// Choix de fichiers du Drive (compte Le Carnet) à déplacer vers une base du coffre
export default function DrivePicker({ onClose, onPick }: Props) {
  const [files, setFiles] = useState<FileRow[] | null>(null);
  const [folders, setFolders] = useState<FolderRow[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let off = false;
    (async () => {
      const supabase = getSupabase();
      const [f, d] = await Promise.all([
        supabase.from("drive_files").select("*").order("created_at", { ascending: false }),
        supabase.from("drive_folders").select("*").order("name"),
      ]);
      if (off) return;
      if (f.error || d.error) {
        setError((f.error ?? d.error)?.message ?? "Erreur");
        return;
      }
      setFiles((f.data ?? []) as FileRow[]);
      setFolders((d.data ?? []) as FolderRow[]);
    })();
    return () => {
      off = true;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const pathOf = useMemo(() => {
    const byId = new Map(folders.map((x) => [x.id, x]));
    return (folderId: string | null): string => {
      const parts: string[] = [];
      let cur = folderId ? byId.get(folderId) : undefined;
      for (let i = 0; cur && i < 50; i++) {
        parts.unshift(cur.name);
        cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
      }
      return parts.length ? parts.join(" / ") : "Racine";
    };
  }, [folders]);

  const q = query.trim().toLowerCase();
  const shown = (files ?? []).filter((f) => !q || f.name.toLowerCase().includes(q) || pathOf(f.folder_id).toLowerCase().includes(q));
  const allShownSelected = shown.length > 0 && shown.every((f) => selected.has(f.id));

  function toggle(id: string) {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }
  function toggleAll() {
    setSelected((s) => {
      const n = new Set(s);
      if (allShownSelected) shown.forEach((f) => n.delete(f.id));
      else shown.forEach((f) => n.add(f.id));
      return n;
    });
  }

  const chosen = (files ?? []).filter((f) => selected.has(f.id));
  const total = chosen.reduce((sum, f) => sum + f.size, 0);

  return (
    <div className="overlay" onClick={onClose}>
      <div
        className="card cf-picker"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Déplacer depuis mon Drive"
      >
        <h3 style={{ marginTop: 0 }}>Déplacer depuis mon Drive</h3>
        <p className="muted small" style={{ marginTop: 0 }}>
          Les fichiers cochés sont envoyés dans cette base, puis retirés de ton Drive.
        </p>
        <input type="search" placeholder="Rechercher un fichier ou un dossier…" value={query} onChange={(e) => setQuery(e.target.value)} />
        {error && <p className="error">{error}</p>}
        {files === null && !error && <p className="muted">Chargement…</p>}
        {files !== null && (
          <div className="cf-table-wrap" style={{ marginTop: 10, maxHeight: "50vh", overflow: "auto" }}>
            <table className="cf-table">
              <thead>
                <tr>
                  <th style={{ width: 36, padding: "8px 10px" }}>
                    <input type="checkbox" aria-label="Tout sélectionner" checked={allShownSelected} onChange={toggleAll} />
                  </th>
                  <th style={{ padding: "8px 10px" }}>Fichier</th>
                  <th style={{ padding: "8px 10px" }}>Dossier</th>
                  <th className="r" style={{ padding: "8px 10px" }}>Taille</th>
                  <th style={{ padding: "8px 10px" }}>Ajouté le</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((f) => (
                  <tr key={f.id} onClick={() => toggle(f.id)} style={{ cursor: "pointer" }}>
                    <td>
                      <input type="checkbox" checked={selected.has(f.id)} onChange={() => toggle(f.id)} onClick={(e) => e.stopPropagation()} aria-label={f.name} />
                    </td>
                    <td>
                      <span aria-hidden="true">{KIND_ICON[kindOf(f)]}</span> {f.name}
                    </td>
                    <td className="muted">{pathOf(f.folder_id)}</td>
                    <td className="r">{formatSize(f.size)}</td>
                    <td>{formatDate(f.created_at)}</td>
                  </tr>
                ))}
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={5} className="muted cf-empty">
                      {files.length === 0 ? "Ton Drive est vide." : "Aucun résultat."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        <div className="cf-picker-foot">
          <span className="muted small">
            {chosen.length} fichier{chosen.length > 1 ? "s" : ""} sélectionné{chosen.length > 1 ? "s" : ""}
            {chosen.length ? ` · ${formatSize(total)}` : ""}
          </span>
          <span style={{ display: "flex", gap: 8 }}>
            <button onClick={onClose}>Annuler</button>
            <button className="primary" disabled={chosen.length === 0} onClick={() => onPick(chosen)}>
              Déplacer vers le coffre
            </button>
          </span>
        </div>
      </div>
    </div>
  );
}


