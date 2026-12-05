"use client";

import { useEffect, useState } from "react";
import { fileUrl } from "@/lib/coffre";
import { kindOf } from "@/lib/files";
import DocxView from "@/components/DocxView";
import OdtView from "@/components/OdtView";

type Props = {
  token: string;
  file: { id: string; name: string; mime_type: string | null };
  onClose: () => void;
  onDownload: () => void;
};

const MAX_TEXT_CHARS = 200_000;

// Aperçu d'un fichier du coffre (images, PDF, vidéo, audio, texte) via un lien signé temporaire
export default function CoffrePreview({ token, file, onClose, onDownload }: Props) {
  const kind = kindOf(file);
  const [url, setUrl] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (kind === "other") return;
      const res = await fileUrl(token, file.id);
      if (cancelled) return;
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setUrl(res.url);
      if (kind === "text") {
        try {
          const body = await (await fetch(res.url)).text();
          if (!cancelled) setText(body.length > MAX_TEXT_CHARS ? body.slice(0, MAX_TEXT_CHARS) + "\n\n… (aperçu tronqué)" : body);
        } catch {
          if (!cancelled) setError("Impossible de lire ce fichier.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, file.id, kind]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`Aperçu de ${file.name}`}>
        <header>
          <strong title={file.name}>{file.name}</strong>
          <div className="actions">
            <button onClick={onDownload}>Télécharger</button>
            <button onClick={onClose} aria-label="Fermer">
              ✕
            </button>
          </div>
        </header>
        <div className="body">
          {error && <p className="error">{error}</p>}
          {!error && kind === "other" && <p className="muted">Aucun aperçu disponible pour ce type de fichier. Tu peux le télécharger.</p>}
          {!error && kind !== "other" && !url && <p className="muted">Chargement…</p>}
          {url && kind === "image" && <img src={url} alt={file.name} />}
          {url && kind === "pdf" && <iframe src={url} title={file.name} />}
          {url && kind === "video" && <video src={url} controls />}
          {url && kind === "audio" && <audio src={url} controls />}
          {url && kind === "word" && <DocxView url={url} />}
          {url && kind === "odt" && <OdtView url={url} />}
          {url && kind === "text" && (text === null ? <p className="muted">Chargement…</p> : <pre>{text}</pre>)}
        </div>
      </div>
    </div>
  );
}
