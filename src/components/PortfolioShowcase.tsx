import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { resolveFastImageSrc } from '../config/business.ts';
import { useCms } from '../context/CmsContext.tsx';
import type { PortfolioEntry } from '../types/cms.ts';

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
  const { cms } = useCms();
  const [activeCategory, setActiveCategory] = useState<string>('All');
  const [selected, setSelected] = useState<PortfolioEntry | null>(null);
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    if (!selected) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelected(null);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [selected]);

  const rawCategories = Array.isArray(cms?.portfolioCategories) ? cms.portfolioCategories : [];
  const categories = rawCategories.length > 0 ? rawCategories.filter(Boolean) : ['Main'];
  const rawItems = Array.isArray(cms?.portfolioItems) ? cms.portfolioItems : [];
  const items = rawItems
    .filter((item): item is PortfolioEntry => Boolean(item && typeof item === 'object'))
    .map((item, idx) => ({
      ...item,
      id: item.id || `item-${idx}`,
      title: item.title || 'Custom Piece',
      artist: item.artist || 'RainSmiles',
      placement: item.placement || 'Custom placement',
      story: item.story || '',
      alt: item.alt || item.title || 'Custom tattoo by RainSmiles Ink',
      category: typeof item.category === 'string' && item.category.trim() ? item.category.trim() : 'Main',
    }));

  const INITIAL_VISIBLE = 6;
  const filteredItems =
    activeCategory === 'All'
      ? items
      : items.filter((i) => i.category === activeCategory);
  const visibleItems =
    showAll || activeCategory !== 'All'
      ? filteredItems
      : filteredItems.slice(0, INITIAL_VISIBLE);
  const hasMore = activeCategory === 'All' && filteredItems.length > INITIAL_VISIBLE;

  const usedCategories = Array.from(new Set(items.map((i) => i.category)));
  const filterTabs = categories.filter((c) => usedCategories.includes(c));

  return (
    <>
      {filterTabs.length > 1 && (
        <div className="mb-6 flex flex-wrap gap-2" role="tablist" aria-label="Portfolio Categories">
          {['All', ...filterTabs].map((cat) => (
            <button
              key={cat}
              type="button"
              role="tab"
              aria-selected={activeCategory === cat}
              onClick={() => setActiveCategory(cat)}
              className={`rounded-sm border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 min-h-[40px] ${
                activeCategory === cat
                  ? 'border-[#EED084] bg-[#D4A857]/20 text-[#EED084]'
                  : 'border-[#D4A857]/25 bg-[#0B1F3D]/60 text-[#C7B897] hover:text-[#F6EFE0]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      )}

      {visibleItems.length === 0 ? (
        <div className="border border-[#D4A857]/20 bg-[#0B1F3D]/60 px-6 py-12 text-center text-sm text-[#C7B897]">
          No portfolio pieces in this category yet.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {visibleItems.map((item) => (
            <article key={item.id}>
              <button
                type="button"
                onClick={() => setSelected(item)}
                className="group relative block h-[320px] sm:h-[340px] w-full touch-pan-y select-none overflow-hidden border border-[#D4A857]/25 bg-[#0B1F3D] text-left transition-colors hover:border-[#EED084]/70"
              >
                {item.imageUrl && !imgErrors[item.id] ? (
                  <img
                    src={resolveFastImageSrc(item.imageUrl)}
                    alt={item.alt}
                    width={600}
                    height={800}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    referrerPolicy="no-referrer"
                    onError={() => setImgErrors((p) => ({ ...p, [item.id]: true }))}
                    className="h-full w-full object-cover transition-transform duration-500 ease-out [@media(hover:hover)]:group-hover:scale-[1.03]"
                  />
                ) : (
                  <div className="flex h-full items-center justify-center p-6 text-center font-display text-lg text-[#EED084]">
                    {item.title}
                  </div>
                )}
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#06142B]/90 via-[#06142B]/20 to-transparent" />
                <GoldCornerFrame className="m-2.5" />
                <div className="pointer-events-none absolute inset-x-0 bottom-0 p-4">
                  <h3 className="font-display text-base font-semibold text-[#F6EFE0]">{item.title}</h3>
                  <p className="mt-0.5 text-xs text-[#C7B897]">
                    {item.category} · Artist: {item.artist}
                  </p>
                </div>
              </button>
            </article>
          ))}
        </div>
      )}

      {hasMore && (
        <div className="mt-8 flex justify-center">
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            className="inline-flex min-h-[44px] items-center justify-center rounded-sm border border-[#D4A857]/55 bg-[#0B1F3D]/80 px-6 py-2.5 text-xs font-semibold uppercase tracking-[0.12em] text-[#EED084] transition-colors hover:border-[#EED084] hover:bg-[#D4A857]/15"
          >
            {showAll
              ? 'Show Fewer Pieces'
              : `Show All ${filteredItems.length} Portfolio Pieces`}
          </button>
        </div>
      )}

      {/* Fullscreen Lightbox with locked background scroll and stable svh sizing */}
      {selected && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={selected.title}
          data-native-cursor="true"
          className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain bg-[#030A17]/95 p-0 sm:items-center sm:p-6 md:backdrop-blur-sm"
          onClick={() => setSelected(null)}
        >
          <div
            className="animate-sheet-up relative flex max-h-[88svh] w-full max-w-4xl flex-col overflow-hidden rounded-t-lg border border-[#D4A857]/40 bg-[#0B1F3D] sm:max-h-[86svh] sm:rounded-none md:grid md:grid-cols-12"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setSelected(null)}
              aria-label="Close lightbox"
              className="absolute right-3 top-3 z-20 flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-sm border border-[#D4A857]/45 bg-[#06142B]/90 text-[#F6EFE0] transition-colors hover:border-[#EED084] hover:text-[#EED084]"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="shrink-0 overflow-hidden bg-[#06142B] aspect-[4/3] max-h-[38svh] w-full md:aspect-auto md:max-h-[86svh] md:h-full md:col-span-7">
              {selected.imageUrl ? (
                <img
                  src={resolveFastImageSrc(selected.imageUrl)}
                  alt={selected.alt}
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex min-h-[220px] h-full items-center justify-center p-8 text-center font-display text-xl text-[#EED084]">
                  {selected.title}
                </div>
              )}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] sm:p-7 md:col-span-5 md:flex md:max-h-[86svh] md:flex-col md:justify-between md:p-8">
              <div>
                <p className="pr-10 text-xs font-medium tracking-[0.14em] text-[#D4A857]">
                  {(selected.category || 'Main').toUpperCase()}
                </p>
                <h3 className="mt-2 font-display text-2xl font-semibold text-[#F6EFE0]">
                  {selected.title}
                </h3>
                <p className="mt-4 text-sm leading-relaxed text-[#C7B897]">
                  {selected.story}
                </p>
                <dl className="mt-6 space-y-2 border-t border-[#D4A857]/20 pt-4 text-xs">
                  {selected.styleLabel && (
                    <div className="flex justify-between gap-4">
                      <dt className="text-[#C7B897]">Style</dt>
                      <dd className="text-[#F6EFE0]">{selected.styleLabel}</dd>
                    </div>
                  )}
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
                  className="mt-7 w-full min-h-[44px] shrink-0 rounded-sm bg-[#D4A857] px-4 py-3 text-xs font-semibold tracking-[0.1em] text-[#06142B] transition-colors hover:bg-[#EED084]"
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
