"use client";

import { useMemo, useState } from "react";

export type Col<T> = {
  key: string;
  label: string;
  get: (row: T) => string | number;
  render?: (row: T) => React.ReactNode;
  align?: "right";
};

type Props<T> = {
  cols: Col<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  onOpen?: (row: T) => void; // double-clic ou Entrée
  onSelect?: (row: T | null) => void;
  empty?: string;
  exportName?: string;
};

function downloadCsv(name: string, header: string[], lines: string[][]) {
  const esc = (v: string) => '"' + v.replace(/"/g, '""') + '"';
  const text = [header, ...lines].map((l) => l.map((c) => esc(String(c))).join(";")).join("\r\n");
  const blob = new Blob(["﻿" + text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name + ".csv";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Liste façon « grille ALV » : tri par colonne, filtre rapide, sélection d'une ligne, export CSV
export default function Grid<T>({ cols, rows, rowKey, onOpen, onSelect, empty, exportName }: Props<T>) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<string | null>(null);

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    let out = q ? rows.filter((r) => cols.some((c) => String(c.get(r)).toLowerCase().includes(q))) : rows.slice();
    if (sort) {
      const col = cols.find((c) => c.key === sort.key);
      if (col) {
        out = out.sort((a, b) => {
          const x = col.get(a);
          const y = col.get(b);
          if (typeof x === "number" && typeof y === "number") return (x - y) * sort.dir;
          return String(x).localeCompare(String(y), "fr", { numeric: true, sensitivity: "base" }) * sort.dir;
        });
      }
    }
    return out;
  }, [rows, cols, filter, sort]);

  function toggleSort(key: string) {
    setSort((s) => (s && s.key === key ? (s.dir === 1 ? { key, dir: -1 } : null) : { key, dir: 1 }));
  }

  function select(row: T | null) {
    setSelected(row ? rowKey(row) : null);
    if (onSelect) onSelect(row);
  }

  return (
    <div className="cf-grid">
      <div className="cf-grid-tools">
        <input
          type="search"
          placeholder="Filtrer…"
          aria-label="Filtrer la liste"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <span className="muted small">
          {shown.length} ligne{shown.length > 1 ? "s" : ""}
          {shown.length !== rows.length ? ` sur ${rows.length}` : ""}
        </span>
        {exportName && (
          <button
            type="button"
            onClick={() =>
              downloadCsv(
                exportName,
                cols.map((c) => c.label),
                shown.map((r) => cols.map((c) => String(c.get(r))))
              )
            }
          >
            ⤓ Exporter (CSV)
          </button>
        )}
      </div>
      <div className="cf-table-wrap">
        <table className="cf-table">
          <thead>
            <tr>
              {cols.map((c) => (
                <th key={c.key} className={c.align === "right" ? "r" : undefined}>
                  <button type="button" onClick={() => toggleSort(c.key)} title="Trier">
                    {c.label}
                    {sort && sort.key === c.key ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const k = rowKey(r);
              return (
                <tr
                  key={k}
                  className={selected === k ? "sel" : undefined}
                  tabIndex={0}
                  onClick={() => select(r)}
                  onDoubleClick={() => onOpen && onOpen(r)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && onOpen) onOpen(r);
                    if (e.key === " ") {
                      e.preventDefault();
                      select(r);
                    }
                  }}
                >
                  {cols.map((c) => (
                    <td key={c.key} className={c.align === "right" ? "r" : undefined}>
                      {c.render ? c.render(r) : c.get(r)}
                    </td>
                  ))}
                </tr>
              );
            })}
            {shown.length === 0 && (
              <tr>
                <td colSpan={cols.length} className="muted cf-empty">
                  {empty ?? "Aucune donnée."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
