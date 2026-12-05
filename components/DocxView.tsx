"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";

// Lecteur Word (.docx) intégré, sans dépendance : un .docx est une archive zip contenant word/document.xml.
// On le décompresse dans le navigateur (DecompressionStream) puis on affiche texte, titres, listes et tableaux.
// Les images, en-têtes et pieds de page ne sont pas affichés.

const decoder = new TextDecoder("utf-8");
const MAX_XML_BYTES = 30 * 1024 * 1024;

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function readZipEntry(buf: ArrayBuffer, wanted: string): Promise<Uint8Array | null> {
  const dv = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("zip");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.byteLength || dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if (name === wanted) {
      const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
      const raw = bytes.subarray(start, start + csize);
      if (method === 0) return raw;
      if (method === 8) return inflateRaw(raw);
      throw new Error("method");
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

const kids = (el: Element): Element[] => Array.from(el.children);
const val = (el: Element | undefined): string | null => (el ? el.getAttribute("w:val") : null);
const find = (el: Element, name: string): Element | undefined => kids(el).find((c) => c.localName === name);
const on = (el: Element | undefined): boolean => {
  if (!el) return false;
  const v = val(el);
  return v !== "0" && v !== "false" && v !== "none";
};

const CONTAINERS = new Set(["hyperlink", "ins", "smartTag", "fldSimple", "sdt", "sdtContent", "customXml"]);

function runNodes(el: Element, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  kids(el).forEach((c, i) => {
    const key = keyBase + "." + i;
    if (c.localName === "r") {
      const rPr = find(c, "rPr");
      const style: CSSProperties = {};
      if (rPr) {
        if (on(find(rPr, "b"))) style.fontWeight = 700;
        if (on(find(rPr, "i"))) style.fontStyle = "italic";
        const deco: string[] = [];
        if (on(find(rPr, "u"))) deco.push("underline");
        if (on(find(rPr, "strike"))) deco.push("line-through");
        if (deco.length) style.textDecoration = deco.join(" ");
        const color = val(find(rPr, "color"));
        if (color && /^[0-9A-Fa-f]{6}$/.test(color) && color.toLowerCase() !== "ffffff") style.color = "#" + color;
        if (find(rPr, "vertAlign") && val(find(rPr, "vertAlign")) === "superscript") style.verticalAlign = "super";
        if (find(rPr, "vertAlign") && val(find(rPr, "vertAlign")) === "subscript") style.verticalAlign = "sub";
      }
      const parts: ReactNode[] = [];
      kids(c).forEach((x, j) => {
        if (x.localName === "t") parts.push(x.textContent ?? "");
        else if (x.localName === "tab") parts.push("    ");
        else if (x.localName === "br" || x.localName === "cr") parts.push(<br key={j} />);
        else if (x.localName === "noBreakHyphen") parts.push("‑");
      });
      if (parts.length) out.push(<span key={key} style={style}>{parts}</span>);
    } else if (CONTAINERS.has(c.localName)) {
      out.push(...runNodes(c, key));
    }
  });
  return out;
}

function paragraph(p: Element, key: string): ReactNode {
  const pPr = find(p, "pPr");
  const styleId = pPr ? val(find(pPr, "pStyle")) ?? "" : "";
  const num = pPr ? find(pPr, "numPr") : undefined;
  const jc = pPr ? val(find(pPr, "jc")) : null;
  const style: CSSProperties = {};
  if (jc === "center") style.textAlign = "center";
  else if (jc === "right" || jc === "end") style.textAlign = "right";
  else if (jc === "both") style.textAlign = "justify";
  const content = runNodes(p, key);
  const heading = /^(?:heading|titre)\s*(\d)$/i.exec(styleId);
  if (heading) {
    const level = Math.min(Math.max(Number(heading[1]), 1), 6);
    const Tag = ("h" + level) as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
    return <Tag key={key} style={style}>{content}</Tag>;
  }
  if (/^(?:title|titre)$/i.test(styleId)) return <h1 key={key} style={style}>{content}</h1>;
  if (num) {
    const lvl = Number(val(find(num, "ilvl")) ?? 0) || 0;
    return (
      <p key={key} className="docx-li" style={{ ...style, marginLeft: 22 + lvl * 22 }}>
        <span className="docx-bullet" aria-hidden="true">•</span>
        {content}
      </p>
    );
  }
  return <p key={key} style={style}>{content.length ? content : " "}</p>;
}

function blocks(parent: Element, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  kids(parent).forEach((c, i) => {
    const key = keyBase + "." + i;
    if (c.localName === "p") out.push(paragraph(c, key));
    else if (c.localName === "tbl") out.push(table(c, key));
    else if (c.localName === "sdt" || c.localName === "sdtContent" || c.localName === "customXml") out.push(...blocks(c, key));
  });
  return out;
}

function table(t: Element, key: string): ReactNode {
  const rows = kids(t).filter((r) => r.localName === "tr");
  return (
    <table key={key} className="docx-table">
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            {kids(r)
              .filter((c) => c.localName === "tc")
              .map((c, j) => {
                const tcPr = find(c, "tcPr");
                const span = tcPr ? Number(val(find(tcPr, "gridSpan")) ?? 1) || 1 : 1;
                return (
                  <td key={j} colSpan={span}>
                    {blocks(c, `${key}.${i}.${j}`)}
                  </td>
                );
              })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

async function parseDocx(buf: ArrayBuffer): Promise<{ nodes: ReactNode[]; hasImages: boolean }> {
  const entry = await readZipEntry(buf, "word/document.xml");
  if (!entry) throw new Error("document");
  if (entry.byteLength > MAX_XML_BYTES) throw new Error("size");
  const xml = new DOMParser().parseFromString(decoder.decode(entry), "application/xml");
  const body = xml.getElementsByTagNameNS("*", "body")[0];
  if (!body) throw new Error("body");
  return { nodes: blocks(body, "d"), hasImages: xml.getElementsByTagNameNS("*", "drawing").length > 0 };
}

export default function DocxView({ url }: { url: string }) {
  const [state, setState] = useState<{ nodes: ReactNode[]; hasImages: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (typeof DecompressionStream === "undefined") throw new Error("support");
        const res = await fetch(url);
        const parsed = await parseDocx(await res.arrayBuffer());
        if (!cancelled) setState(parsed);
      } catch {
        if (!cancelled) setError("Impossible de lire ce document Word. Tu peux le télécharger pour l'ouvrir.");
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
