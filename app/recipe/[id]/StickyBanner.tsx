'use client';

import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import StoreLink from './StoreLink';

type Props = { storeHref: string; ct: string; shareId: string | null };

export default function StickyBanner({ storeHref, ct, shareId }: Props) {
  const [isVisible, setIsVisible] = useState(true);

  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (!isVisible) {
      root.style.setProperty('--recipe-sticky-bar-height', '0px');
      return;
    }

    const bar = barRef.current;
    if (!bar) return;
    const measure = () => {
      root.style.setProperty('--recipe-sticky-bar-height', `${bar.getBoundingClientRect().height}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
      root.style.setProperty('--recipe-sticky-bar-height', '0px');
    };
  }, [isVisible]);

  if (!isVisible) return null;

  return (
    <div ref={barRef} className="fixed bottom-0 left-0 right-0 bg-white border-t-2 border-gray-200 shadow-lg z-40 animate-slide-up" style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}>
      <div className="relative max-w-4xl mx-auto px-3 pt-2 pb-1 flex flex-col">
        <h3 className="text-base font-bold pr-6" style={{ color: '#3D352E' }}>
            Want to see more recipes like this?
          </h3>
        <div className="flex items-center justify-between gap-2">
          <a href="/whats-for-dinner" className="text-sm text-[#c71c39] underline underline-offset-4 relative before:absolute before:inset-x-0 before:top-1/2 before:h-12 before:-translate-y-1/2 before:content-['']">What&apos;s for dinner tonight?</a>
          <StoreLink
          href={storeHref}
          ct={ct}
          shareId={shareId}
          placement="banner"
          className="px-5 py-2.5 bg-[#c71c39] text-white rounded-full font-semibold text-sm hover:opacity-90 transition-opacity whitespace-nowrap"
        >
          Get the App
        </StoreLink>
        </div>
        <button
          onClick={() => setIsVisible(false)}
          className="absolute top-0.5 right-1 p-1 hover:bg-gray-100 rounded-full transition-colors"
          aria-label="Close"
        >
          <X className="w-5 h-5" style={{ color: '#3D352E', opacity: 0.5 }} />
        </button>
      </div>
    </div>
  );
}

