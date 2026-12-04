"use client";

import { useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { login, saveSession, type Session } from "@/lib/coffre";
import NotebookMark from "./NotebookMark";

export const CARNET_URL = "https://le-carnet-beta.vercel.app";

export default function AuthForm({ onUnlock }: { onUnlock: (s: Session) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [codeBusy, setCodeBusy] = useState(false);
  const [shake, setShake] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await getSupabase().auth.signInWithPassword({ email, password });
    if (error) {
      setError(
        error.message === "Invalid login credentials"
          ? "Email ou mot de passe incorrect."
          : error.message
      );
    }
    setBusy(false);
  }

  async function google() {
    setError(null);
    const { error } = await getSupabase().auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin },
    });
    if (error) setError(error.message);
  }

  // Champ discret : aucune consigne, aucun message ; un mauvais code vide simplement le champ.
  async function unlock(e: React.FormEvent) {
    e.preventDefault();
    if (!code || codeBusy) return;
    setCodeBusy(true);
    const res = await login(code);
    setCodeBusy(false);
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
    <main className="center auth-wrap">
      <form className="card auth" onSubmit={submit}>
        <div className="logo"><NotebookMark size={34} /></div>
        <h1>Le Carnet · Drive</h1>
        <p className="muted">Connecte-toi avec ton compte Le Carnet pour accéder à tes fichiers.</p>

        <button type="button" onClick={google}>
          Continuer avec Google
        </button>

        <div className="sep muted small">ou</div>

        <label>
          Email
          <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          Mot de passe
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="primary" disabled={busy}>
          {busy ? "…" : "Se connecter"}
        </button>
        <p className="muted small">
          Pas encore de compte ? Crée-le sur{" "}
          <a href={CARNET_URL} target="_blank" rel="noreferrer">
            Le Carnet
          </a>
          .
        </p>
      </form>
      <form className={"codeform" + (shake ? " shake" : "")} onSubmit={unlock}>
        <input
          type="password"
          aria-label="Code"
          autoComplete="off"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </form>
    </main>
  );
}
