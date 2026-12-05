"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getBase, listBases, logout, type Base, type Session } from "@/lib/coffre";
import NotebookMark from "../NotebookMark";
import BaseScreen from "./BaseScreen";
import { FilesScreen, ListScreen, LogScreen, SearchScreen } from "./Lists";
import { TITLES, tcodeOf, type Ctx, type Kind, type Screen } from "./types";

const PANEL_URL = "https://le-carnet-beta.vercel.app/panel/";
const ICONS: Record<Kind, string> = { ok: "✔", info: "ℹ", warn: "⚠", err: "✖" };

const TREE: { group: string; items: { code: string; label: string }[] }[] = [
  {
    group: "Bases de données",
    items: [
      { code: "BD01", label: "Créer une base de données" },
      { code: "BD02", label: "Modifier une base de données" },
      { code: "BD03", label: "Afficher une base de données" },
      { code: "BDL", label: "Liste des bases de données" },
    ],
  },
  {
    group: "Fichiers et recherche",
    items: [
      { code: "BDF", label: "Tous les fichiers" },
      { code: "BDR", label: "Rechercher" },
    ],
  },
  {
    group: "Administration",
    items: [
      { code: "BDH", label: "Historique des modifications" },
      { code: "BD007", label: "Panel supra admin (Le Carnet)" },
    ],
  },
];

type Props = { session: Session; onExit: () => void };

export default function CoffreApp({ session, onExit }: Props) {
  const isAdmin = session.role === "admin";
  const token = session.token;
  const home: Screen = isAdmin || !session.base_id ? { t: "MENU" } : { t: "BASE", mode: "display", id: session.base_id };
  const [stack, setStack] = useState<Screen[]>([home]);
  const [status, setStatus] = useState<{ text: string; kind: Kind }>({ text: "", kind: "info" });
  const [command, setCommand] = useState("");
  const guardRef = useRef<(() => boolean) | null>(null);
  const screen = stack[stack.length - 1];

  const say = useCallback((text: string, kind: Kind = "info") => setStatus({ text, kind }), []);
  const setGuard = useCallback((fn: (() => boolean) | null) => {
    guardRef.current = fn;
  }, []);
  // Retourne false (et reste sur l'écran) si l'utilisateur refuse de perdre ses modifications
  const allowLeave = useCallback(() => {
    if (guardRef.current && !guardRef.current()) return false;
    guardRef.current = null;
    return true;
  }, []);

  const exit = useCallback(async () => {
    if (!allowLeave()) return;
    await logout(token);
    onExit();
  }, [allowLeave, token, onExit]);

  const check = useCallback(
    (res: { ok: boolean; error?: string; status?: number }) => {
      if (res.ok) return true;
      if (res.status === 401) {
        say("Session expirée. Reconnecte-toi.", "err");
        guardRef.current = null;
        onExit();
        return false;
      }
      say(res.error || "Erreur.", "err");
      return false;
    },
    [say, onExit]
  );

  const nav = useCallback(
    (s: Screen) => {
      if (!allowLeave()) return;
      setStack((st) => [...st, s]);
      setStatus({ text: "", kind: "info" });
    },
    [allowLeave]
  );
  const replace = useCallback((s: Screen) => {
    guardRef.current = null;
    setStack((st) => [...st.slice(0, -1), s]);
  }, []);
  const back = useCallback(() => {
    if (stack.length < 2 || !allowLeave()) return;
    setStack((st) => st.slice(0, -1));
    setStatus({ text: "", kind: "info" });
  }, [stack.length, allowLeave]);
  const toMenu = useCallback(() => {
    if (!allowLeave()) return;
    setStack([home]);
    setStatus({ text: "", kind: "info" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowLeave, session.base_id, isAdmin]);

  const ctx: Ctx = { session, isAdmin, say, nav, replace, setGuard, check };

  async function openByCode(code: string, mode: "display" | "change") {
    const res = await getBase(token, { code });
    if (res.ok) {
      nav({ t: "BASE", mode: isAdmin ? mode : "display", id: res.base.id });
      return true;
    }
    if (res.status === 401) check(res);
    return false;
  }

  async function execute(raw: string) {
    let text = raw.trim();
    if (!text) return;
    const hadPrefix = /^\/[no]\s*/i.test(text);
    text = text.replace(/^\/[no]\s*/i, "");
    if (!text) {
      if (hadPrefix) toMenu();
      return;
    }
    const [first, ...rest] = text.split(/\s+/);
    const cmd = first.toUpperCase();
    const arg = rest.join(" ").trim();

    if (cmd === "EX" || cmd === "/NEX") return exit();

    // BD007 : ouvre le panel supra admin de Le Carnet (administrateur uniquement)
    if (cmd === "BD007" && isAdmin) {
      const w = window.open(PANEL_URL, "_blank", "noopener");
      if (w) say("Panel supra admin ouvert dans un nouvel onglet.", "ok");
      else window.location.href = PANEL_URL;
      return;
    }
    if (cmd === "MENU") return toMenu();

    const cur = screen.t === "BASE" && screen.id ? screen : null;

    if (cmd === "BD03" || (isAdmin && cmd === "BD02")) {
      const mode = cmd === "BD02" ? "change" : "display";
      if (!arg) {
        if (cur && cur.t === "BASE" && cur.id) {
          if (cur.mode === mode) say("Tu es déjà dans ce mode.", "info");
          else if (allowLeave()) replace({ t: "BASE", mode, id: cur.id });
        } else if (!isAdmin && session.base_id) {
          nav({ t: "BASE", mode: "display", id: session.base_id });
        } else {
          say(`${cmd} : indique le code de la base (ex. ${cmd} CODE).`, "warn");
        }
        return;
      }
      if (!(await openByCode(arg, mode))) say("Aucune base ne correspond à ce code.", "err");
      return;
    }

    if (isAdmin) {
      switch (cmd) {
        case "BD01":
          return nav({ t: "BASE", mode: "create" });
        case "BDL":
          return nav({ t: "LIST" });
        case "BDF":
          return nav({ t: "FILES" });
        case "BDH":
          return nav({ t: "LOG" });
        case "BDR":
          return nav({ t: "SEARCH", q: arg });
      }
      // Un mot inconnu est essayé comme code de base
      if (await openByCode(text, "display")) return;
      say(`Transaction ou code « ${text} » inconnu.`, "err");
      return;
    }
    say("Transaction non autorisée.", "err");
  }

  // Raccourcis : F3 = retour, Échap dans le champ de commande = vider
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F3") {
        e.preventDefault();
        back();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [back]);

  const tcode = tcodeOf(screen);
  const key = stack.length + ":" + JSON.stringify(screen);

  let body: React.ReactNode;
  switch (screen.t) {
    case "MENU":
      body = <MenuScreen ctx={ctx} run={execute} />;
      break;
    case "LIST":
      body = <ListScreen ctx={ctx} />;
      break;
    case "FILES":
      body = <FilesScreen ctx={ctx} />;
      break;
    case "LOG":
      body = <LogScreen ctx={ctx} baseId={screen.baseId} />;
      break;
    case "SEARCH":
      body = <SearchScreen ctx={ctx} q={screen.q} />;
      break;
    case "BASE":
      body = <BaseScreen ctx={ctx} mode={screen.mode} id={screen.id} parentId={screen.parentId} />;
      break;
  }

  return (
    <div className="cf-app">
      <header className="cf-titlebar">
        <span className="brand">
          <NotebookMark size={22} /> Coffre
          <span className="sub">{isAdmin ? "Console" : "Base"}</span>
        </span>
        <form
          className="cf-cmd"
          onSubmit={(e) => {
            e.preventDefault();
            const v = command;
            setCommand("");
            execute(v);
          }}
        >
          <button type="submit" aria-label="Exécuter" title="Exécuter (Entrée)">
            ✔
          </button>
          <input
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            aria-label="Champ de commande"
            placeholder={isAdmin ? "Code de transaction ou code d'une base" : "EX pour quitter"}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
          />
        </form>
        <div className="cf-nav">
          <button onClick={back} disabled={stack.length < 2} title="Retour (F3)">
            ◀ Retour
          </button>
          {isAdmin && <button onClick={toMenu}>⌂ Menu</button>}
          <button onClick={exit} title="Quitter (EX)">
            ⏻ Quitter
          </button>
        </div>
      </header>
      <div className="cf-subtitle">
        <strong>{TITLES[tcode]}</strong>
        <span className="muted small">{tcode}</span>
      </div>
      <main className="cf-body" key={key}>
        {body}
      </main>
      <footer className={"cf-status " + status.kind}>
        {status.text ? (
          <>
            <span aria-hidden="true">{ICONS[status.kind]}</span> {status.text}
          </>
        ) : (
          <span className="muted small">
            {isAdmin ? "Saisis un code de transaction (BD01, BDL, BDF, BDR, BDH, BD007) ou le code d'une base." : "Lecture seule."}
          </span>
        )}
      </footer>
    </div>
  );
}

function MenuScreen({ ctx, run }: { ctx: Ctx; run: (cmd: string) => void }) {
  const token = ctx.session.token;
  const [recent, setRecent] = useState<Base[] | null>(null);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  useEffect(() => {
    let off = false;
    listBases(token).then((r) => {
      if (off || !ctxRef.current.check(r) || !r.ok) return;
      setRecent([...r.bases].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 6));
    });
    return () => {
      off = true;
    };
  }, [token]);
  return (
    <div className="cf-screen cf-menu">
      <section className="cf-group">
        <h3>Menu principal</h3>
        {TREE.map((g) => (
          <div key={g.group} className="cf-tree">
            <h4>▾ {g.group}</h4>
            <ul>
              {g.items.map((it) => (
                <li key={it.code}>
                  <button type="button" className="linkish" onClick={() => run(it.code)}>
                    <code>{it.code}</code> {it.label}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
      <section className="cf-group">
        <h3>Dernières bases modifiées</h3>
        {recent === null ? (
          <p className="muted">Chargement…</p>
        ) : recent.length === 0 ? (
          <p className="muted">Aucune base. Lance BD01 pour en créer une.</p>
        ) : (
          <ul className="cf-recent">
            {recent.map((b) => (
              <li key={b.id}>
                <button type="button" className="linkish" onClick={() => ctx.nav({ t: "BASE", mode: "display", id: b.id })}>
                  {b.name}
                </button>
                <code>{b.code}</code>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
