import { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';

interface SafeImageProps {
  src: string;
  alt: string;
  className?: string;
  fallbackLabel?: string;
  onClick?: () => void;
}

export function SafeImage({ src, alt, className = '', fallbackLabel, onClick }: SafeImageProps) {
  const { token } = useAuth();
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(
    src.startsWith('/api/uploads/') && token ? null : src,
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setFailed(false);

    if (src.startsWith('/api/uploads/') && token) {
      setResolvedSrc(null);
      fetch(src, { headers: { Authorization: `Bearer ${token}` } })
        .then(async (res) => {
          if (!res.ok) throw new Error('load failed');
          return res.blob();
        })
        .then((blob) => {
          if (!active) return;
          objectUrl = URL.createObjectURL(blob);
          setResolvedSrc(objectUrl);
        })
        .catch(() => {
          if (active) setFailed(true);
        });
    } else {
      setResolvedSrc(src);
    }

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src, token]);

  if (failed || !src) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-[#EBF0F6] text-[#475569] p-4 text-center ${className}`}
        role="img"
        aria-label={alt}
      >
        <ImageOff className="w-5 h-5 mb-1.5 text-[#64748B]" aria-hidden="true" />
        <span className="text-xs leading-snug max-w-[20ch]">
          {fallbackLabel || 'Image unavailable'}
        </span>
      </div>
    );
  }

  if (!resolvedSrc) {
    return <div className={`bg-[#E8EEF5] ${className}`} aria-label="Loading image" />;
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      onClick={onClick}
      className={`${className} ${onClick ? 'cursor-zoom-in' : ''}`}
      loading="lazy"
    />
  );
}
