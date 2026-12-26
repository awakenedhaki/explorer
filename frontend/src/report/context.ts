import { createContext, useContext } from 'react';

import type { DeGenes, DeRow, MarkerRow } from '../api/client';

/** What diagnostics ask the server for when they are open, fetched before a report is drawn. */
export interface ReportData {
  markers: Record<string, MarkerRow[]>;
  de: Record<string, { rows: DeRow[]; genes: DeGenes }>;
  /** Positions by step, a pair per cell. */
  umaps: Record<string, Float32Array>;
}

/** Set while a report is drawn, and null on screen. */
export const ReportContext = createContext<ReportData | null>(null);

/**
 * The report's data, or null on screen.
 *
 * In a report nothing can be clicked or fetched: a diagnostic shows all its
 * choices at once, and draws its plots as SVG.
 */
export const useReport = () => useContext(ReportContext);
