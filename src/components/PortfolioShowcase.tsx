import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { BUSINESS_CONFIG, type PortfolioItem } from '../config/business.ts';

function GoldCornerFrame({ className = '' }: { className?: string }) {
  return (
    <div aria-hidden="true" className={`pointer-events-none absolute inset-0 ${className}`}>
      <span className="absolute left-0 top-0 h-5 w-5 border-l border-t border-[#D4A857]/70" />
      <span className="absolute right-0 top-0 h-5 w-5 border-r border-t border-[#D4A857]/70" />
      <span className="absolute bottom-0 left-0 h-5 w-5 border-b border-l border-[#D4A857]/70" />
      <span className="absolute bottom-0 right-0 h-5 w-5 border-b border-r border-[#D4A857]/70" />
    </div>
  );
}

export function PortfolioShowcase({ onBookStyle }: { onBookStyle?: () => void }) {
  const [selected, setSelected] = useState<PortfolioItem | null>(null);
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelected(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected]);

  const items = BUSINESS_CONFIG.portfolioItems;

  return (
    <>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-12 lg:items-stretch">
        {/* Column 1: Fine-Line Florals */}
        <article className="lg:col-span-4">
          <button
            type="button"
            onClick={() => setSelected(items[0])}
            className="group relative block h-full min-h-[380px] w-full overflow-hidden border border-[#D4A857]/25 bg-[#0B1F3D] text-left transition-colors hover:border-[#EED084]/70"
          >
            {!imgErrors[items[0].id] ? (
              <img
                src={items[0].image}
                alt={items[0].alt}
                width={600}
                height={800}
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={() => setImgErrors((p) => ({ ...p, [items[0].id]: true }))}
                className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
              />
            ) : (
              <div className="flex h-full min-h-[380px] items-center justify-center p-6 text-center font-display text-lg text-[#EED084]">
                {items[0].title}
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#06142B]/90 via-[#06142B]/20 to-transparent" />
            <GoldCornerFrame className="m-2.5" />
            <div className="absolute inset-x-0 bottom-0 p-5">
              <h3 className="font-display text-lg font-semibold text-[#F6EFE0]">{items[0].title}</h3>
              <p className="mt-1 text-xs text-[#C7B897]">
                {items[0].style} · Artist: {items[0].artist}
              </p>
            </div>
          </button>
        </article>

        {/* Column 2: Mandala + Ornamental Stacked */}
        <div className="grid grid-cols-1 gap-5 lg:col-span-4 lg:grid-rows-2">
          {[items[1], items[2]].map((item) => (
            <article key={item.id}>
              <button
                type="button"
                onClick={() => setSelected(item)}
                className="group relative block h-full min-h-[220px] w-full overflow-hidden border border-[#D4A857]/25 bg-[#0B1F3D] text-left transition-colors hover:border-[#EED084]/70"
              >
                {!imgErrors[item.id] ? (
                  <img
                    src={item.image}
                    alt={item.alt}
                    width={600}
                    height={500}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={() => setImgErrors((p) => ({ ...p, [item.id]: true }))}
                    className="h-full w-full object-cover object-center transition-transform duration-500 ease-out group-hover:scale-[1.03]"
                  />
                ) : (
                  <div className="flex h-full min-h-[220px] items-center justify-center p-6 text-center font-display text-lg text-[#EED084]">
                    {item.title}
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#06142B]/90 via-[#06142B]/20 to-transparent" />
                <GoldCornerFrame className="m-2.5" />
                <div className="absolute inset-x-0 bottom-0 p-4">
                  <h3 className="font-display text-base font-semibold text-[#F6EFE0]">{item.title}</h3>
                  <p className="mt-0.5 text-xs text-[#C7B897]">
                    {item.style} · Artist: {item.artist}
                  </p>
                </div>
              </button>
            </article>
          ))}
        </div>

        {/* Column 3: Geometric Abstract */}
        <article className="lg:col-span-4">
          <button
            type="button"
            onClick={() => setSelected(items[3])}
            className="group relative block h-full min-h-[380px] w-full overflow-hidden border border-[#D4A857]/25 bg-[#0B1F3D] text-left transition-colors hover:border-[#EED084]/70"
          >
            {!imgErrors[items[3].id] ? (
              <img
                src={items[3].image}
                alt={items[3].alt}
                width={600}
                height={800}
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={() => setImgErrors((p) => ({ ...p, [items[3].id]: true }))}
                className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
              />
            ) : (
              <div className="flex h-full min-h-[380px] items-center justify-center p-6 text-center font-display text-lg text-[#EED084]">
                {items[3].title}
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#06142B]/90 via-[#06142B]/20 to-transparent" />
            <GoldCornerFrame className="m-2.5" />
            <div className="absolute inset-x-0 bottom-0 p-5">
              <h3 className="font-display text-lg font-semibold text-[#F6EFE0]">{items[3].title}</h3>
              <p className="mt-1 text-xs text-[#C7B897]">
                {items[3].style} · Artist: {items[3].artist}
              </p>
            </div>
          </button>
        </article>
      </div>

      {/* Unobstructed Fullscreen Lightbox */}
      {selected && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={selected.title}
          data-native-cursor="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#030A17]/95 p-4 backdrop-blur-sm sm:p-8"
          onClick={() => setSelected(null)}
        >
          <div
            className="relative grid w-full max-w-4xl overflow-hidden border border-[#D4A857]/40 bg-[#0B1F3D] md:grid-cols-12"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setSelected(null)}
              aria-label="Close lightbox"
              className="absolute right-3 top-3 z-10 flex h-9 w-9 items-center justify-center border border-[#D4A857]/40 bg-[#06142B]/80 text-[#F6EFE0] transition-colors hover:border-[#EED084] hover:text-[#EED084]"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="md:col-span-7">
              <img
                src={selected.image}
                alt={selected.alt}
                referrerPolicy="no-referrer"
                className="h-full max-h-[70vh] w-full object-cover"
              />
            </div>

            <div className="flex flex-col justify-between p-6 sm:p-8 md:col-span-5">
              <div>
                <p className="text-xs font-medium tracking-[0.14em] text-[#D4A857]">
                  {selected.style.toUpperCase()}
                </p>
                <h3 className="mt-2 font-display text-2xl font-semibold text-[#F6EFE0]">
                  {selected.title}
                </h3>
                <p className="mt-4 text-sm leading-relaxed text-[#C7B897]">
                  {selected.story}
                </p>
                <dl className="mt-6 space-y-2 border-t border-[#D4A857]/20 pt-4 text-xs">
                  <div className="flex justify-between gap-4">
                    <dt className="text-[#C7B897]">Artist</dt>
                    <dd className="text-[#F6EFE0]">{selected.artist}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-[#C7B897]">Placement</dt>
                    <dd className="text-[#F6EFE0]">{selected.placement}</dd>
                  </div>
                </dl>
              </div>

              {onBookStyle && (
                <button
                  type="button"
                  onClick={() => {
                    setSelected(null);
                    onBookStyle();
                  }}
                  className="mt-8 w-full rounded-sm bg-[#D4A857] px-4 py-3 text-xs font-semibold tracking-[0.1em] text-[#06142B] transition-colors hover:bg-[#EED084]"
                >
                  BOOK A SIMILAR SESSION
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
