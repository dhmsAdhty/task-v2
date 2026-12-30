import { useState } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  File02Icon,
  FileScriptIcon,
  FileZipIcon,
  Film01Icon,
  Image02Icon,
  Layers01Icon,
} from '@hugeicons/core-free-icons';
import type { DesignFile } from '../types';
import { isRasterExt } from '../lib/validation';

interface FileThumbProps {
  file: DesignFile;
  signedUrl?: string;
  loading?: boolean;
  className?: string;
  compact?: boolean;
}

const FORMAT_PALETTE: Record<string, { bg: string; fg: string; label: string }> = {
  psd: { bg: '#0F2744', fg: '#7CC4FA', label: 'PSD' },
  ai: { bg: '#3B210B', fg: '#FDBA74', label: 'AI' },
  eps: { bg: '#3B210B', fg: '#FCD34D', label: 'EPS' },
  pdf: { bg: '#451218', fg: '#FCA5A5', label: 'PDF' },
  fig: { bg: '#2B1B3E', fg: '#D8B4FE', label: 'FIG' },
  sketch: { bg: '#3D2A0C', fg: '#FDE047', label: 'SKETCH' },
  cdr: { bg: '#133224', fg: '#86EFAC', label: 'CDR' },
  indd: { bg: '#3E1228', fg: '#F9A8D4', label: 'INDD' },
  svg: { bg: '#14332E', fg: '#5EEAD4', label: 'SVG' },
  zip: { bg: '#232833', fg: '#CBD5E1', label: 'ZIP' },
  rar: { bg: '#232833', fg: '#CBD5E1', label: 'RAR' },
  '7z': { bg: '#232833', fg: '#CBD5E1', label: '7Z' },
  mp4: { bg: '#1B2438', fg: '#93C5FD', label: 'MP4' },
  mov: { bg: '#1B2438', fg: '#93C5FD', label: 'MOV' },
};

function FormatIcon({ ext, size, className }: { ext: string; size: number; className: string }) {
  if (['zip', 'rar', '7z'].includes(ext)) return <HugeiconsIcon icon={FileZipIcon} size={size} strokeWidth={1.7} className={className} />;
  if (['mp4', 'mov'].includes(ext)) return <HugeiconsIcon icon={Film01Icon} size={size} strokeWidth={1.7} className={className} />;
  if (['pdf', 'indd'].includes(ext)) return <HugeiconsIcon icon={File02Icon} size={size} strokeWidth={1.7} className={className} />;
  if (['svg', 'eps'].includes(ext)) return <HugeiconsIcon icon={FileScriptIcon} size={size} strokeWidth={1.7} className={className} />;
  if (['psd', 'ai', 'fig', 'sketch', 'cdr'].includes(ext)) return <HugeiconsIcon icon={Layers01Icon} size={size} strokeWidth={1.7} className={className} />;
  return <HugeiconsIcon icon={Image02Icon} size={size} strokeWidth={1.7} className={className} />;
}

export function FileThumb({
  file,
  signedUrl,
  loading = false,
  className = '',
  compact = false,
}: FileThumbProps) {
  const [imgError, setImgError] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const ext = file.ext.toLowerCase();
  const isRaster = isRasterExt(ext);
  const palette = FORMAT_PALETTE[ext] || {
    bg: '#1F2937',
    fg: '#E5E7EB',
    label: (ext || 'FILE').toUpperCase().slice(0, 6),
  };

  if (isRaster && loading && !signedUrl) {
    return (
      <div
        aria-label={`Memuat pratinjau ${file.name}`}
        className={`skeleton relative overflow-hidden ${className}`}
      />
    );
  }

  if (isRaster && signedUrl && !imgError) {
    return (
      <div className={`relative min-w-0 min-h-0 overflow-hidden bg-[#ECEFF3] dark:bg-[#1C212A] ${className}`}>
        {!imgLoaded && <div aria-hidden="true" className="skeleton absolute inset-0" />}
        <img
          src={signedUrl}
          alt={file.name}
          referrerPolicy="no-referrer"
          loading="lazy"
          onLoad={() => setImgLoaded(true)}
          onError={() => setImgError(true)}
          className={`absolute inset-0 w-full h-full object-cover object-center transition-opacity duration-200 ${
            imgLoaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      </div>
    );
  }

  return (
    <div
      className={`relative flex flex-col items-center justify-center select-none overflow-hidden ${className}`}
      style={{ backgroundColor: palette.bg, color: palette.fg }}
    >
      <FormatIcon ext={ext} size={compact ? 20 : 28} className={compact ? 'mb-1 opacity-90' : 'mb-2 opacity-90'} />
      <span
        className={`font-mono font-semibold tracking-wider tabular-nums ${
          compact ? 'text-[10px]' : 'text-xs'
        }`}
      >
        {palette.label}
      </span>
      {!compact && (
        <span className="mt-1 px-2 text-[10px] text-white/65 truncate max-w-full">
          {file.category}
        </span>
      )}
    </div>
  );
}
