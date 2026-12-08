import type { SheetData } from '../data/types';
import { XLSX_TYPE, csvText, slug, tsvText, xlsxBytes } from '../core/xlsx';

// Browser side of export: downloads and the clipboard. The file formats themselves are in core/xlsx.ts.
export { csvText, slug, tsvText };
export const xlsxBlob = (sheets: SheetData[]) => new Blob([xlsxBytes(sheets) as BlobPart], { type: XLSX_TYPE });

export function download(blob: Blob, filename: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
export const downloadXlsx = (sheets: SheetData[], base: string) => download(xlsxBlob(sheets), `${base}.xlsx`);
export const downloadCsv = (sheet: SheetData, base: string) => download(new Blob(['﻿' + csvText(sheet)], { type: 'text/csv;charset=utf-8' }), `${base}.csv`);
export async function copyTsv(sheet: SheetData) {
  const text = tsvText(sheet);
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select();
    const ok = document.execCommand('copy'); t.remove(); return ok;
  }
}
