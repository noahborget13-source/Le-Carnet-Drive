"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  fileUrl,
  fmtDateTime,
  listBases,
  listFiles,
  readLog,
  search,
  type Base,
  type CoffreFile,
  type LogRow,
} from "@/lib/coffre";
import { formatSize } from "@/lib/files";
import type { Ctx } from "./types";
import CoffrePreview from "./CoffrePreview";
import Grid, { type Col } from "./Grid";

const dash = (v: string | null | undefined) => v || "";

const BASE_COLS: Col<Base>[] = [
  { key: "code", label: "Code", get: (b) => b.code, render: (b) => <code>{b.code}</code> },
  { key: "name", label: "Nom", get: (b) => b.name },
  { key: "category", label: "Catégorie", get: (b) => dash(b.category) },
  { key: "owner", label: "Propriétaire", get: (b) => dash(b.owner) },
  { key: "status", label: "Statut", get: (b) => b.status, render: (b) => <span className={"cf-badge st-" + b.status}>{b.status}</span> },
  { key: "files", label: "Fichiers", get: (b) => b.file_count ?? 0, align: "right" },
  { key: "updated", label: "Modifiée le", get: (b) => b.updated_at, render: (b) => fmtDateTime(b.updated_at) },
];

const FILE_COLS: Col<CoffreFile>[] = [
  { key: "name", label: "Fichier", get: (f) => f.name },
  { key: "base", label: "Base", get: (f) => (f.base_name ?? "") + " " + (f.base_code ?? ""), render: (f) => f.base_name ?? "" },
  { key: "size", label: "Taille", get: (f) => f.size, render: (f) => formatSize(f.size), align: "right" },
  { key: "desc", label: "Description", get: (f) => dash(f.description) },
  { key: "at", label: "Ajouté le", get: (f) => f.created_at, render: (f) => fmtDateTime(f.created_at) },
];

const LOG_COLS: Col<LogRow>[] = [
  { key: "at", label: "Date et heure", get: (r) => r.at, render: (r) => fmtDateTime(r.at) },
  { key: "actor", label: "Acteur", get: (r) => (r.actor === "admin" ? "Administrateur" : "Code d'accès") },
  { key: "base", label: "Base", get: (r) => dash(r.base_name) },
  { key: "action", label: "Action", get: (r) => r.action },
  { key: "detail", label: "Détail", get: (r) => dash(r.detail) },
];

// Charge une liste au montage et à la demande ; le contexte est lu via une référence (il change à chaque rendu)
function useLoad<T>(ctx: Ctx, fetcher: () => Promise<{ ok: boolean; error?: string; status?: number }>, pick: (r: never) => T) {
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const fetchRef = useRef(fetcher);
  fetchRef.current = fetcher;
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const [data, setData] = useState<T | null>(null);
  const reload = useCallback(async () => {
    const res = await fetchRef.current();
    if (!ctxRef.current.check(res) || !res.ok) return;
    setData(pickRef.current(res as never));
  }, []);
  useEffect(() => {
    reload();
  }, [reload]);
  return { data, reload };
}

export function ListScreen({ ctx }: { ctx: Ctx }) {
  const token = ctx.session.token;
  const { data, reload } = useLoad<Base[]>(ctx, () => listBases(token), (r: { bases: Base[] }) => r.bases);
  const cols: Col<Base>[] = (() => {
    const names = new Map((data ?? []).map((b) => [b.id, b.name]));
    const parentCol: Col<Base> = { key: "parent", label: "Base parente", get: (b) => (b.parent_id ? names.get(b.parent_id) ?? "" : "") };
    return [...BASE_COLS.slice(0, 2), parentCol, ...BASE_COLS.slice(2)];
  })();
  const [sel, setSel] = useState<Base | null>(null);
  const open = (b: Base, mode: "display" | "change") => ctx.nav({ t: "BASE", mode, id: b.id });
  return (
    <div className="cf-screen">
      <div className="cf-toolbar">
        <button className="primary" onClick={() => ctx.nav({ t: "BASE", mode: "create" })}>＋ Créer</button>
        <button disabled={!sel} onClick={() => sel && open(sel, "display")}>👁 Afficher</button>
        <button disabled={!sel} onClick={() => sel && open(sel, "change")}>✏️ Modifier</button>
        <button disabled={!sel} onClick={() => sel && ctx.nav({ t: "LOG", baseId: sel.id })}>🕘 Historique</button>
        <button onClick={() => { reload(); ctx.say("Liste actualisée.", "info"); }}>↻ Actualiser</button>
      </div>
      {data === null ? (
        <p className="muted cf-pad">Chargement…</p>
      ) : (
        <Grid cols={cols} rows={data} rowKey={(b) => b.id} onSelect={setSel} onOpen={(b) => open(b, "display")} exportName="bases" empty="Aucune base de données. Utilise « Créer » (BD01)." />
      )}
    </div>
  );
}

export function FilesScreen({ ctx }: { ctx: Ctx }) {
  const token = ctx.session.token;
  const { data, reload } = useLoad<CoffreFile[]>(ctx, () => listFiles(token), (r: { files: CoffreFile[] }) => r.files);
  const [sel, setSel] = useState<CoffreFile | null>(null);
  const [preview, setPreview] = useState<CoffreFile | null>(null);
  async function download(f: CoffreFile) {
    const res = await fileUrl(token, f.id, true);
    if (ctx.check(res) && res.ok) window.location.href = res.url;
  }
  return (
    <div className="cf-screen">
      <div className="cf-toolbar">
        <button disabled={!sel} onClick={() => sel && setPreview(sel)}>👁 Aperçu</button>
        <button disabled={!sel} onClick={() => sel && download(sel)}>⤓ Télécharger</button>
        <button disabled={!sel} onClick={() => sel && ctx.nav({ t: "BASE", mode: "display", id: sel.base_id })}>📂 Ouvrir la base</button>
        <button onClick={() => { reload(); ctx.say("Liste actualisée.", "info"); }}>↻ Actualiser</button>
      </div>
      {data === null ? (
        <p className="muted cf-pad">Chargement…</p>
      ) : (
        <Grid cols={FILE_COLS} rows={data} rowKey={(f) => f.id} onSelect={setSel} onOpen={setPreview} exportName="fichiers" empty="Aucun fichier." />
      )}
      {preview && <CoffrePreview token={token} file={preview} onClose={() => setPreview(null)} onDownload={() => download(preview)} />}
    </div>
  );
}

export function LogScreen({ ctx, baseId }: { ctx: Ctx; baseId?: string }) {
  const token = ctx.session.token;
  const { data, reload } = useLoad<LogRow[]>(ctx, () => readLog(token, baseId), (r: { rows: LogRow[] }) => r.rows);
  return (
    <div className="cf-screen">
      <div className="cf-toolbar">
        <button onClick={() => { reload(); ctx.say("Historique actualisé.", "info"); }}>↻ Actualiser</button>
        {baseId && <button onClick={() => ctx.replace({ t: "LOG" })}>Tout l&apos;historique</button>}
      </div>
      {data === null ? (
        <p className="muted cf-pad">Chargement…</p>
      ) : (
        <Grid cols={LOG_COLS} rows={data} rowKey={(r) => String(r.id)} exportName="historique" empty="Aucun événement." />
      )}
    </div>
  );
}

export function SearchScreen({ ctx, q }: { ctx: Ctx; q: string }) {
  const token = ctx.session.token;
  const [input, setInput] = useState(q);
  const [res, setRes] = useState<{ bases: Base[]; files: CoffreFile[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  const run = useCallback(
    async (term: string) => {
      if (term.trim().length < 2) {
        ctxRef.current.say("Saisis au moins 2 caractères.", "warn");
        return;
      }
      setBusy(true);
      const r = await search(token, term.trim());
      setBusy(false);
      if (!ctxRef.current.check(r) || !r.ok) return;
      setRes({ bases: r.bases, files: r.files });
      ctxRef.current.say(`${r.bases.length} base(s) et ${r.files.length} fichier(s) trouvé(s).`, "info");
    },
    [token]
  );
  useEffect(() => {
    if (q) run(q);
  }, [q, run]);

  const [preview, setPreview] = useState<CoffreFile | null>(null);
  async function download(f: CoffreFile) {
    const r = await fileUrl(token, f.id, true);
    if (ctx.check(r) && r.ok) window.location.href = r.url;
  }

  return (
    <div className="cf-screen">
      <form
        className="cf-toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          run(input);
        }}
      >
        <input autoFocus className="cf-search" placeholder="Code, nom, description, infos, nom de fichier…" value={input} onChange={(e) => setInput(e.target.value)} />
        <button className="primary" disabled={busy}>🔍 Rechercher</button>
      </form>
      {res && (
        <>
          <section className="cf-group">
            <h3>Bases de données ({res.bases.length})</h3>
            <Grid cols={BASE_COLS} rows={res.bases} rowKey={(b) => b.id} onOpen={(b) => ctx.nav({ t: "BASE", mode: "display", id: b.id })} empty="Aucune base trouvée." />
          </section>
          <section className="cf-group">
            <h3>Fichiers ({res.files.length})</h3>
            <Grid cols={FILE_COLS} rows={res.files} rowKey={(f) => f.id} onOpen={setPreview} empty="Aucun fichier trouvé." />
          </section>
        </>
      )}
      {preview && <CoffrePreview token={token} file={preview} onClose={() => setPreview(null)} onDownload={() => download(preview)} />}
    </div>
  );
}
