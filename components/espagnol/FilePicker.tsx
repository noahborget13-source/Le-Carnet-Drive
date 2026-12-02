"use client";

import { useEffect, useState } from "react";
import type { EsFile } from "@/lib/espagnol";
import Library from "./Library";

// Grande fenêtre : exactement l'onglet « Ressources » (dossiers, recherche, ajout, glisser-déposer),
// avec des cases à cocher pour choisir les fichiers à joindre à une publication.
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
  const [picked, setPicked] = useState<Map<string, EsFile>>(new Map(selected.map((f): [string, EsFile] => [f.id, f])));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal picker big" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Ressources">
        <header>
          <strong>Ressources — choisis les fichiers à joindre</strong>
          <button onClick={onClose} aria-label="Fermer">✕</button>
        </header>
        <div className="picker-body pk-lib">
          <Library
            userId={userId}
            pick={{
              selected: picked,
              onToggle: (f) =>
                setPicked((prev) => {
                  const next = new Map(prev);
                  if (next.has(f.id)) next.delete(f.id);
                  else next.set(f.id, f);
                  return next;
                }),
              onSelectMany: (fs) =>
                setPicked((prev) => {
                  const next = new Map(prev);
                  fs.forEach((f) => next.set(f.id, f));
                  return next;
                }),
            }}
          />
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
