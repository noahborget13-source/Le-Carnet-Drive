"use client";

import { useState } from "react";
import { login, saveSession, type Session } from "@/lib/coffre";

// Champ discret : aucune consigne, aucun message ; un mauvais code vide simplement le champ.
export default function CodeField({ onUnlock }: { onUnlock: (s: Session) => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(false);

  async function unlock(e: React.FormEvent) {
    e.preventDefault();
    if (!code || busy) return;
    setBusy(true);
    const res = await login(code);
    setBusy(false);
    setCode("");
    if (res.ok) {
      const session: Session = { token: res.token, role: res.role, base_id: res.base_id ?? null };
      saveSession(session);
      onUnlock(session);
      return;
    }
    setShake(true);
    setTimeout(() => setShake(false), 450);
  }

  return (
    <form className={"codeform" + (shake ? " shake" : "")} onSubmit={unlock}>
      <input type="password" aria-label="Code" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />
    </form>
  );
}
