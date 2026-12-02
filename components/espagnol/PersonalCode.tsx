"use client";

import { useEffect, useState } from "react";
import { callStudents, getEs, normalizeCode } from "@/lib/espagnol";

// Boîte « Mon code » : l'élève remplace son code par un code perso (date de naissance, mot, etc.)
export default function PersonalCode({ userId, onClose, onDone }: { userId: string; onClose: () => void; onDone: () => void }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const clean = normalizeCode(value);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error: err } = await callStudents<{ ok: boolean; code: string }>({ action: "set_code", code: clean });
    setBusy(false);
    if (err) return setError(err);
    setSaved(clean);
    onDone();
  }

  return (
    <div className="dlg-back" onClick={onClose}>
      <form className="dlg" onClick={(e) => e.stopPropagation()} onSubmit={save} role="dialog" aria-label="Mon code perso">
        {saved ? (
          <>
            <h3>C&apos;est enregistré ✓</h3>
            <p className="dlg-msg">
              La prochaine fois, entre <strong>{saved}</strong> sur la page de connexion. L&apos;ancien code ne fonctionne plus.
            </p>
            <div className="dlg-actions">
              <button type="button" className="primary" onClick={onClose}>OK</button>
            </div>
          </>
        ) : (
          <>
            <h3>Choisis ton code perso</h3>
            <p className="dlg-msg">
              Tu pourras l&apos;utiliser à la place du code de ton professeur : ta date de naissance (ex. 12032008), un mot que tu retiens… 6 à 20 lettres ou chiffres.
              Évite un code que tes camarades peuvent deviner.
            </p>
            <input
              type="text"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              placeholder="Ex. 12032008"
              maxLength={24}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
            {error && <p className="error">{error}</p>}
            <div className="dlg-actions">
              <button type="button" onClick={onClose}>Plus tard</button>
              <button className="primary" disabled={busy || clean.length < 6}>{busy ? "…" : "Enregistrer"}</button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}

// L'élève a-t-il déjà choisi un code perso ? (null tant qu'on ne le sait pas)
export function usePersonalFlag(userId: string): [boolean | null, () => void] {
  const [personal, setPersonal] = useState<boolean | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    getEs()
      .from("es_student_codes")
      .select("personal")
      .eq("user_id", userId)
      .maybeSingle()
      .then(({ data }) => setPersonal(data ? !!data.personal : null));
  }, [userId, n]);
  return [personal, () => setN((x) => x + 1)];
}
