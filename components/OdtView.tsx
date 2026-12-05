"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { MAX_XML_BYTES, decoder, readZipEntry } from "@/lib/zip";

// Lecteur OpenDocument texte (.odt) intégré, sans dépendance : content.xml est lu dans l'archive zip.
// Texte, titres, listes, tableaux, gras / italique / souligné. Les images ne sont pas affichées.

const kids = (el: Element): Element[] => Array.from(el.children);

type Fmt = { style: CSSProperties; align?: CSSProperties["textAlign"] };

// Styles automatiques de content.xml : nom → mise en forme
function readStyles(root: Element): Map<string, Fmt> {
  const map = new Map<string, Fmt>();
  for (const st of Array.from(root.getElementsByTagNameNS("*", "style"))) {
    const name = st.getAttribute("style:name");
    if (!name) continue;
    const fmt: Fmt = { style: {} };
    for (const c of kids(st)) {
      if (c.localName === "text-properties") {
        if (c.getAttribute("fo:font-weight") === "bold") fmt.style.fontWeight = 700;
        if (c.getAttribute("fo:font-style") === "italic") fmt.style.fontStyle = "italic";
        const deco: string[] = [];
        const u = c.getAttribute("style:text-underline-style");
        if (u && u !== "none") deco.push("underline");
        const t = c.getAttribute("style:text-line-through-style");
        if (t && t !== "none") deco.push("line-through");
        if (deco.length) fmt.style.textDecoration = deco.join(" ");
        const pos = c.getAttribute("style:text-position") ?? "";
        if (pos.startsWith("super")) fmt.style.verticalAlign = "super";
        else if (pos.startsWith("sub")) fmt.style.verticalAlign = "sub";
        const color = c.getAttribute("fo:color");
        if (color && /^#[0-9A-Fa-f]{6}$/.test(color) && color.toLowerCase() !== "#ffffff") fmt.style.color = color;
      } else if (c.localName === "paragraph-properties") {
        const a = c.getAttribute("fo:text-align");
        if (a === "center") fmt.align = "center";
        else if (a === "end" || a === "right") fmt.align = "right";
        else if (a === "justify") fmt.align = "justify";
      }
    }
    map.set(name, fmt);
  }
  return map;
}

function inline(el: Element, styles: Map<string, Fmt>, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  Array.from(el.childNodes).forEach((n, i) => {
    const key = keyBase + "." + i;
    if (n.nodeType === 3) {
      if (n.textContent) out.push(n.textContent);
      return;
    }
    if (n.nodeType !== 1) return;
    const c = n as Element;
    switch (c.localName) {
      case "span":
      case "a": {
        const fmt = styles.get(c.getAttribute("text:style-name") ?? "");
        out.push(<span key={key} style={fmt?.style}>{inline(c, styles, key)}</span>);
        break;
      }
      case "s":
        out.push(" ".repeat(Math.min(Number(c.getAttribute("text:c") ?? 1) || 1, 200)));
        break;
      case "tab":
        out.push("    ");
        break;
      case "line-break":
        out.push(<br key={key} />);
        break;
      case "note":
      case "annotation":
      case "bookmark":
      case "bookmark-start":
      case "bookmark-end":
        break;
      default:
        out.push(...inline(c, styles, key));
    }
  });
  return out;
}

function block(el: Element, styles: Map<string, Fmt>, key: string, depth = 0): ReactNode[] {
  switch (el.localName) {
    case "p":
    case "h": {
      const fmt = styles.get(el.getAttribute("text:style-name") ?? "");
      const style: CSSProperties = { ...fmt?.style, textAlign: fmt?.align };
      const content = inline(el, styles, key);
      if (el.localName === "h") {
        const level = Math.min(Math.max(Number(el.getAttribute("text:outline-level") ?? 1) || 1, 1), 6);
        const Tag = ("h" + level) as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
        return [<Tag key={key} style={style}>{content}</Tag>];
      }
      return [<p key={key} style={style}>{content.length ? content : " "}</p>];
    }
    case "list":
      return kids(el).flatMap((item, i): ReactNode[] =>
        kids(item).flatMap((c, j): ReactNode[] => {
          const k = `${key}.${i}.${j}`;
          if (c.localName === "p" || c.localName === "h") {
            return [
              <p key={k} className="docx-li" style={{ marginLeft: 22 + depth * 22 }}>
                <span className="docx-bullet" aria-hidden="true">•</span>
                {inline(c, styles, k)}
              </p>,
            ];
          }
          return block(c, styles, k, depth + 1);
        })
      );
    case "table": {
      const rows = kids(el).filter((r) => r.localName === "table-row" || r.localName === "table-header-rows");
      const flat = rows.flatMap((r) => (r.localName === "table-header-rows" ? kids(r) : [r])).filter((r) => r.localName === "table-row");
      return [
        <table key={key} className="docx-table">
          <tbody>
            {flat.map((r, i) => (
              <tr key={i}>
                {kids(r)
                  .filter((c) => c.localName === "table-cell")
                  .map((c, j) => (
                    <td key={j} colSpan={Number(c.getAttribute("table:number-columns-spanned") ?? 1) || 1}>
                      {kids(c).flatMap((x, k): ReactNode[] => block(x, styles, `${key}.${i}.${j}.${k}`))}
                    </td>
                  ))}
              </tr>
            ))}
          </tbody>
        </table>,
      ];
    }
    case "section":
      return kids(el).flatMap((c, i): ReactNode[] => block(c, styles, `${key}.${i}`, depth));
    default:
      return [];
  }
}

async function parseOdt(buf: ArrayBuffer): Promise<{ nodes: ReactNode[]; hasImages: boolean }> {
  const entry = await readZipEntry(buf, "content.xml");
  if (!entry) throw new Error("content");
  if (entry.byteLength > MAX_XML_BYTES) throw new Error("size");
  const xml = new DOMParser().parseFromString(decoder.decode(entry), "application/xml");
  const text = xml.getElementsByTagNameNS("*", "text")[0];
  if (!text) throw new Error("body");
  const styles = readStyles(xml.documentElement);
  return {
    nodes: kids(text).flatMap((c, i): ReactNode[] => block(c, styles, "o" + i)),
    hasImages: xml.getElementsByTagNameNS("*", "image").length > 0,
  };
}

export default function OdtView({ url }: { url: string }) {
  const [state, setState] = useState<{ nodes: ReactNode[]; hasImages: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (typeof DecompressionStream === "undefined") throw new Error("support");
        const res = await fetch(url);
        const parsed = await parseOdt(await res.arrayBuffer());
        if (!cancelled) setState(parsed);
      } catch {
        if (!cancelled) setError("Impossible de lire ce document OpenDocument. Tu peux le télécharger pour l'ouvrir.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (error) return <p className="error">{error}</p>;
  if (!state) return <p className="muted">Chargement…</p>;
  return (
    <div className="docx-wrap">
      <article className="docx-page">{state.nodes.length ? state.nodes : <p className="muted">Document vide.</p>}</article>
      {state.hasImages && <p className="muted small docx-note">Les images du document ne sont pas affichées dans l&apos;aperçu.</p>}
    </div>
  );
}
