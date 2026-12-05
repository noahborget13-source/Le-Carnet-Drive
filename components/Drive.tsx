"use client";

import { useDialog } from "@/components/Dialogs";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { BUCKET, getSupabase, type FileRow, type FolderRow } from "@/lib/supabase";
import { KIND_ICON, formatDate, formatSize, kindOf, safeName } from "@/lib/files";
import Preview from "./Preview";
import NotebookMark from "./NotebookMark";
import MaintenanceBanner from "./MaintenanceBanner";
import { CARNET_URL } from "./AuthForm";
import CodeField from "./coffre/CodeField";
import type { Session } from "@/lib/coffre";

const MAX_SIZE = 50 * 1024 * 1024; // 50 Mo, aligné sur la limite du bucket

export default function Drive({ user, onUnlock }: { user: User; onUnlock: (s: Session) => void }) {
  const dialog = useDialog();
  const supabase = getSupabase();
  const [files, setFiles] = useState<FileRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<FileRow | null>(null);
  const [folders, setFolders] = useState<FolderRow[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [dragItem, setDragItem] = useState<{ type: "file" | "folder"; id: string } | null>(null);
  const [overTarget, setOverTarget] = useState<string | null>(null);
  const [moving, setMoving] = useState<{ type: "file" | "folder"; id: string; name: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const [f, d] = await Promise.all([
      supabase.from("drive_files").select("*").order("created_at", { ascending: false }),
      supabase.from("drive_folders").select("*").order("name"),
    ]);
    if (f.error) setError(f.error.message);
    else if (d.error) setError(d.error.message);
    else {
      setFiles((f.data ?? []) as FileRow[]);
      setFolders((d.data ?? []) as FolderRow[]);
    }
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    load();
  }, [load]);

  async function upload(list: FileList | File[]) {
    setError(null);
    for (const file of Array.from(list)) {
      if (file.size > MAX_SIZE) {
        setError(`${file.name} dépasse la limite de 50 Mo.`);
        continue;
      }
      setUploading(file.name);
      const path = `${user.id}/${crypto.randomUUID()}-${safeName(file.name)}`;
      const { error: upErr } = await supabase.storage
        .from(BUCKET)
        .upload(path, file, { contentType: file.type || "application/octet-stream" });
      if (upErr) {
        setError(`${file.name} : ${upErr.message}`);
        continue;
      }
      const { error: dbErr } = await supabase
        .from("drive_files")
        .insert({ name: file.name, path, size: file.size, mime_type: file.type || null, folder_id: current });
      if (dbErr) {
        await supabase.storage.from(BUCKET).remove([path]);
        setError(`${file.name} : ${dbErr.message}`);
      }
    }
    setUploading(null);
    if (inputRef.current) inputRef.current.value = "";
    await load();
  }

  const download = useCallback(
    async (f: FileRow) => {
      const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(f.path, 60, { download: f.name });
      if (error || !data) {
        setError(error?.message ?? "Téléchargement impossible.");
        return;
      }
      window.location.href = data.signedUrl;
    },
    [supabase]
  );

  async function remove(f: FileRow) {
    if (!(await dialog.confirm({ title: "Supprimer le fichier ?", message: `« ${f.name} » sera supprimé définitivement.`, confirmLabel: "Supprimer" }))) return;
    setError(null);
    const { error: stErr } = await supabase.storage.from(BUCKET).remove([f.path]);
    if (stErr) return setError(stErr.message);
    const { error: dbErr } = await supabase.from("drive_files").delete().eq("id", f.id);
    if (dbErr) return setError(dbErr.message);
    setFiles((prev) => prev.filter((x) => x.id !== f.id));
  }

  const q = query.trim().toLowerCase();
  const subFolders = folders.filter((f) => (q ? f.name.toLowerCase().includes(q) : f.parent_id === current));
  const here = files.filter((f) => (q ? f.name.toLowerCase().includes(q) : f.folder_id === current));
  const parentOfCurrent = folders.find((x) => x.id === current)?.parent_id ?? null;

  // Chemin du dossier courant (de la racine au dossier ouvert)
  const breadcrumb = useMemo(() => {
    const out: FolderRow[] = [];
    let id = current;
    while (id) {
      const f = folders.find((x) => x.id === id);
      if (!f) break;
      out.unshift(f);
      id = f.parent_id;
    }
    return out;
  }, [folders, current]);

  // Si le dossier ouvert disparaît (supprimé), on revient à la racine
  useEffect(() => {
    if (current && !loading && !folders.some((f) => f.id === current)) setCurrent(null);
  }, [folders, current, loading]);

  function isInside(folderId: string | null, ancestorId: string): boolean {
    let id = folderId;
    while (id) {
      if (id === ancestorId) return true;
      id = folders.find((x) => x.id === id)?.parent_id ?? null;
    }
    return false;
  }

  async function newFolder() {
    const name = (await dialog.prompt({ title: "Nouveau dossier", message: "Nom du dossier", placeholder: "Ex. Factures 2026", confirmLabel: "Créer" }))?.trim();
    if (!name) return;
    setError(null);
    const { error } = await supabase.from("drive_folders").insert({ name, parent_id: current });
    if (error) setError(error.message);
    else await load();
  }

  async function renameFolder(f: FolderRow) {
    const name = (await dialog.prompt({ title: "Renommer le dossier", initial: f.name, confirmLabel: "Renommer" }))?.trim();
    if (!name || name === f.name) return;
    setError(null);
    const { error } = await supabase.from("drive_folders").update({ name }).eq("id", f.id);
    if (error) setError(error.message);
    else await load();
  }

  async function removeFolder(f: FolderRow) {
    if (!(await dialog.confirm({ title: "Supprimer le dossier ?", message: `« ${f.name} » sera supprimé. Il doit être vide.`, confirmLabel: "Supprimer" }))) return;
    setError(null);
    const { error } = await supabase.from("drive_folders").delete().eq("id", f.id);
    if (error) setError("Ce dossier n'est pas vide : supprime ou déplace son contenu d'abord.");
    else await load();
  }

  async function moveItem(item: { type: "file" | "folder"; id: string }, target: string | null) {
    setError(null);
    if (item.type === "folder") {
      const f = folders.find((x) => x.id === item.id);
      if (!f || f.parent_id === target) return;
      if (target && isInside(target, item.id)) return setError("Impossible de déplacer un dossier dans lui-même.");
      const { error } = await supabase.from("drive_folders").update({ parent_id: target }).eq("id", item.id);
      if (error) return setError(error.message);
    } else {
      const f = files.find((x) => x.id === item.id);
      if (!f || f.folder_id === target) return;
      const { error } = await supabase.from("drive_files").update({ folder_id: target }).eq("id", item.id);
      if (error) return setError(error.message);
    }
    await load();
  }

  const dragProps = (type: "file" | "folder", id: string) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData("text/plain", id);
      e.dataTransfer.effectAllowed = "move";
      setDragItem({ type, id });
    },
    onDragEnd: () => {
      setDragItem(null);
      setOverTarget(null);
    },
  });
  const dropProps = (target: string | null) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!dragItem) return;
      if (dragItem.type === "folder" && target && isInside(target, dragItem.id)) return;
      e.preventDefault();
      e.stopPropagation();
      setOverTarget(target ?? "root");
    },
    onDragLeave: () => setOverTarget(null),
    onDrop: (e: React.DragEvent) => {
      if (!dragItem) return;
      e.preventDefault();
      e.stopPropagation();
      const item = dragItem;
      setDragItem(null);
      setOverTarget(null);
      void moveItem(item, target);
    },
  });

  const total = useMemo(() => files.reduce((sum, f) => sum + f.size, 0), [files]);

  return (
    <main className="drive">
      <MaintenanceBanner />
      <header className="topbar">
        <div className="brand"><NotebookMark size={24} /><span>Le Carnet</span><span className="sub">· Drive</span></div>
        <div className="who">
          <CodeField onUnlock={onUnlock} />
          <a href="/espagnol">🇪🇸 Cours d&apos;espagnol</a>
          <a href={CARNET_URL}>← Le Carnet</a>
          <span className="muted">{user.email}</span>
          <button onClick={() => supabase.auth.signOut()}>Déconnexion</button>
        </div>
      </header>

      <div
        className={`dropzone${dragging ? " active" : ""}`}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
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
        <input ref={inputRef} type="file" multiple hidden onChange={(e) => e.target.files && upload(e.target.files)} />
        {uploading ? (
          <p>Envoi de « {uploading} »…</p>
        ) : (
          <>
            <p>Glisse tes fichiers ici</p>
            <button className="primary" onClick={() => inputRef.current?.click()}>
              Choisir des fichiers
            </button>
            <p className="muted small">50 Mo maximum par fichier</p>
          </>
        )}
      </div>

      {error && <p className="error">{error}</p>}

      <div className="toolbar">
        <input
          type="search"
          placeholder="Rechercher un fichier…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <span className="muted small">
          {files.length} fichier{files.length > 1 ? "s" : ""} · {formatSize(total)}
        </span>
        <button onClick={newFolder}>+ Nouveau dossier</button>
      </div>

      <nav className="crumbs small">
        <button className={`link${overTarget === "root" ? " drop-over" : ""}`} onClick={() => setCurrent(null)} {...dropProps(null)}>Mon Drive</button>
        {breadcrumb.map((f) => (
          <span key={f.id}>
            {" / "}
            <button className={`link${overTarget === f.id ? " drop-over" : ""}`} onClick={() => setCurrent(f.id)} {...dropProps(f.id)}>{f.name}</button>
          </span>
        ))}
      </nav>

      {loading ? (
        <p className="muted">Chargement…</p>
      ) : subFolders.length === 0 && here.length === 0 ? (
        <p className="muted empty">{q ? "Aucun résultat." : current ? "Ce dossier est vide." : "Aucun fichier pour l'instant."}</p>
      ) : (
        <ul className="list">
          {current && !q && (
            <li className={`up${overTarget === (parentOfCurrent ?? "root") ? " drop-over" : ""}`} {...dropProps(parentOfCurrent)}>
              <button className="name" onClick={() => setCurrent(parentOfCurrent)}>
                <span className="icon">↩</span>
                <span className="text">Dossier parent</span>
              </button>
              {dragItem && <span className="meta muted small">Déposer ici pour sortir du dossier</span>}
            </li>
          )}
          {subFolders.map((f) => (
            <li key={f.id} className={`${dragItem?.id === f.id ? "dragging" : ""}${overTarget === f.id ? " drop-over" : ""}`} {...dragProps("folder", f.id)} {...dropProps(f.id)}>
              <button className="name" onClick={() => { setCurrent(f.id); setQuery(""); }}>
                <span className="icon">📁</span>
                <span className="text">{f.name}</span>
              </button>
              <span className="meta muted small">Dossier</span>
              <span className="actions">
                <button onClick={() => renameFolder(f)}>Renommer</button>
                <button onClick={() => setMoving({ type: "folder", id: f.id, name: f.name })}>Déplacer</button>
                <button className="danger" onClick={() => removeFolder(f)}>Supprimer</button>
              </span>
            </li>
          ))}
          {here.map((f) => (
            <li key={f.id} className={dragItem?.id === f.id ? "dragging" : ""} {...dragProps("file", f.id)}>
              <button className="name" onClick={() => setPreview(f)} title="Ouvrir l'aperçu">
                <span className="icon">{KIND_ICON[kindOf(f)]}</span>
                <span className="text">{f.name}</span>
              </button>
              <span className="meta muted small">
                {formatSize(f.size)} · {formatDate(f.created_at)}
              </span>
              <span className="actions">
                <button onClick={() => setPreview(f)}>Aperçu</button>
                <button onClick={() => download(f)}>Télécharger</button>
                <button onClick={() => setMoving({ type: "file", id: f.id, name: f.name })}>Déplacer</button>
                <button className="danger" onClick={() => remove(f)}>
                  Supprimer
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      {preview && <Preview file={preview} onClose={() => setPreview(null)} onDownload={download} />}

      {moving && (
        <MoveDialog
          name={moving.name}
          folders={folders}
          from={moving.type === "file" ? (files.find((x) => x.id === moving.id)?.folder_id ?? null) : (folders.find((x) => x.id === moving.id)?.parent_id ?? null)}
          excludeId={moving.type === "folder" ? moving.id : null}
          isInside={isInside}
          onCancel={() => setMoving(null)}
          onPick={(target) => {
            const item = moving;
            setMoving(null);
            void moveItem(item, target);
          }}
        />
      )}


    </main>
  );
}

// Choix du dossier de destination (liste indentée)
function MoveDialog({
  name,
  folders,
  from,
  excludeId,
  isInside,
  onCancel,
  onPick,
}: {
  name: string;
  folders: FolderRow[];
  from: string | null;
  excludeId: string | null;
  isInside: (folderId: string | null, ancestorId: string) => boolean;
  onCancel: () => void;
  onPick: (target: string | null) => void;
}) {
  const rows: { id: string | null; label: string; depth: number }[] = [{ id: null, label: "Mon Drive (racine)", depth: 0 }];
  const walk = (parent: string | null, depth: number) => {
    for (const f of folders.filter((x) => x.parent_id === parent)) {
      if (f.id === excludeId) continue; // un dossier ne peut pas aller dans lui-même ni dans ses sous-dossiers
      rows.push({ id: f.id, label: f.name, depth });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 1);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);
  return (
    <div className="overlay" onClick={onCancel}>
      <div className="card" style={{ maxWidth: 420, width: "100%", maxHeight: "80vh", overflow: "auto" }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Déplacer">
        <h3 style={{ marginTop: 0 }}>Déplacer « {name} »</h3>
        <ul className="list">
          {rows.map((r) => {
            const disabled = r.id === from || (excludeId !== null && r.id !== null && isInside(r.id, excludeId));
            return (
              <li key={r.id ?? "root"} style={{ gridTemplateColumns: "minmax(0, 1fr)", paddingLeft: 14 + r.depth * 16 }}>
                <button className="name" disabled={disabled} onClick={() => onPick(r.id)}>
                  <span className="icon">{r.id ? "📁" : "🏠"}</span>
                  <span className="text">{r.label}</span>
                  {r.id === from && <span className="muted small"> (dossier actuel)</span>}
                </button>
              </li>
            );
          })}
        </ul>
        <p style={{ textAlign: "right", marginBottom: 0 }}>
          <button onClick={onCancel}>Annuler</button>
        </p>
      </div>
    </div>
  );
}
