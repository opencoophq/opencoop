'use client';

import { useState } from 'react';
import { useLocale as useUiLanguage, useTranslations } from 'next-intl';
import { useAdmin } from '@/contexts/admin-context';
import { Button } from '@/components/ui/button';
import { Download, FileSpreadsheet } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { filenameFromContentDisposition } from '@/lib/share-register';

type ExportKind = 'csv-movements' | 'csv-summary' | 'xlsx';

interface CapitalExportButtonsProps {
  from: string;
  to: string;
  disabled?: boolean;
}

/**
 * "Export for accountant" downloads of the capital statement. Shown only when the coop's
 * capital export is on. The server names the file (Content-Disposition).
 *
 * Usage: <CapitalExportButtons from="2025-01-01" to="2025-12-31" />
 */
export function CapitalExportButtons({ from, to, disabled }: CapitalExportButtonsProps) {
  const t = useTranslations('reports');
  const { selectedCoop } = useAdmin();
  const language = useUiLanguage();
  const [downloading, setDownloading] = useState<ExportKind | null>(null);
  const [failed, setFailed] = useState(false);

  const download = async (kind: ExportKind) => {
    if (!selectedCoop) return;
    setDownloading(kind);
    setFailed(false);
    try {
      const params = new URLSearchParams({ from, to, locale: language });
      let path = 'capital-export/xlsx';
      if (kind !== 'xlsx') {
        path = 'capital-export/csv';
        params.set('sheet', kind === 'csv-movements' ? 'movements' : 'summary');
      }
      const response = await apiFetch(
        `/admin/coops/${selectedCoop.id}/reports/${path}?${params.toString()}`,
      );
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download =
        filenameFromContentDisposition(response.headers.get('Content-Disposition')) ??
        `capital-export-${from}-${to}${kind === 'xlsx' ? '.xlsx' : `-${kind}.csv`}`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      a.remove();
    } catch {
      setFailed(true);
    } finally {
      setDownloading(null);
    }
  };

  const busy = disabled || downloading !== null;

  return (
    <fieldset className="flex flex-wrap items-center gap-2 min-w-0 border-0 p-0 m-0">
      <legend className="sr-only">{t('capitalStatement.export.title')}</legend>
      <span className="text-sm font-medium">{t('capitalStatement.export.title')}</span>
      <Button variant="outline" size="sm" onClick={() => download('csv-movements')} disabled={busy}>
        <Download className="h-4 w-4 mr-1" />
        {downloading === 'csv-movements'
          ? t('downloading')
          : t('capitalStatement.export.csvMovements')}
      </Button>
      <Button variant="outline" size="sm" onClick={() => download('csv-summary')} disabled={busy}>
        <Download className="h-4 w-4 mr-1" />
        {downloading === 'csv-summary' ? t('downloading') : t('capitalStatement.export.csvSummary')}
      </Button>
      <Button variant="outline" size="sm" onClick={() => download('xlsx')} disabled={busy}>
        <FileSpreadsheet className="h-4 w-4 mr-1" />
        {downloading === 'xlsx' ? t('downloading') : t('capitalStatement.export.xlsx')}
      </Button>
      {failed && (
        <span role="alert" className="text-sm text-destructive">
          {t('capitalStatement.export.error')}
        </span>
      )}
    </fieldset>
  );
}
