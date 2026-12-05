import type { Session } from "@/lib/coffre";

export type Kind = "ok" | "info" | "warn" | "err";

// Écrans (chacun correspond à un code de transaction)
export type Screen =
  | { t: "MENU" }
  | { t: "LIST" } // BDL
  | { t: "FILES" } // BDF
  | { t: "LOG"; baseId?: string } // BDH
  | { t: "SEARCH"; q: string } // BDR
  | { t: "BASE"; mode: "create" | "change" | "display"; id?: string; parentId?: string }; // BD01 / BD02 / BD03

export type Ctx = {
  session: Session;
  isAdmin: boolean;
  say: (text: string, kind?: Kind) => void;
  nav: (s: Screen) => void; // aller à un écran (empile)
  replace: (s: Screen) => void; // remplacer l'écran courant (sans empiler)
  setGuard: (fn: (() => boolean) | null) => void; // confirmation avant de quitter un écran modifié
  check: (res: { ok: boolean; error?: string; status?: number }) => boolean; // affiche l'erreur, gère la session expirée
};

export const TITLES: Record<string, string> = {
  MENU: "Menu principal",
  BDL: "Liste des bases de données",
  BDF: "Tous les fichiers",
  BDH: "Historique des modifications",
  BDR: "Rechercher",
  BD01: "Créer une base de données",
  BD02: "Modifier une base de données",
  BD03: "Afficher une base de données",
};

export function tcodeOf(s: Screen): string {
  switch (s.t) {
    case "MENU":
      return "MENU";
    case "LIST":
      return "BDL";
    case "FILES":
      return "BDF";
    case "LOG":
      return "BDH";
    case "SEARCH":
      return "BDR";
    case "BASE":
      return s.mode === "create" ? "BD01" : s.mode === "change" ? "BD02" : "BD03";
  }
}
