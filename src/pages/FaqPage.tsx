import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { BUSINESS_CONFIG } from '../config/business.ts';
import { useCms } from '../context/CmsContext.tsx';
import { AdSlot } from '../components/AdSlot.tsx';

export function FaqPage({ onOpenBooking }: { onOpenBooking: () => void }) {
  const { cms } = useCms();
  const [openIndex, setOpenIndex] = useState<number | null>(0);
  const categories = Array.from(new Set(cms.faqItems.map((i) => i.category)));
  const [activeCat, setActiveCat] = useState<string>('All');

  const filtered =
    activeCat === 'All'
      ? cms.faqItems
      : cms.faqItems.filter((i) => i.category === activeCat);

  return (
    <article className="mx-auto max-w-4xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
      <header className="border-b border-[#D4A857]/25 pb-8">
        <p className="text-xs font-medium tracking-[0.18em] text-[#D4A857]">
          STUDIO QUESTIONS
        </p>
        <h1 className="mt-2 font-display text-3xl font-bold text-[#F6EFE0] sm:text-4xl">
          Frequently Asked Questions
        </h1>
        <p className="mt-4 max-w-2xl text-sm leading-relaxed text-[#C7B897] sm:text-base">
          Straight answers about manual EFT booking verification, deposits, hygiene standards, aftercare, and studio policies at {BUSINESS_CONFIG.legalName}.
        </p>
      </header>

      {categories.length > 1 && (
        <div className="mt-8 flex flex-wrap gap-2" role="tablist" aria-label="FAQ Categories">
          {['All', ...categories].map((cat) => (
            <button
              key={cat}
              type="button"
              role="tab"
              aria-selected={activeCat === cat}
              onClick={() => {
                setActiveCat(cat);
                setOpenIndex(0);
              }}
              className={`rounded-sm border px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeCat === cat
                  ? 'border-[#EED084] bg-[#D4A857]/20 text-[#EED084]'
                  : 'border-[#D4A857]/25 bg-[#0B1F3D]/60 text-[#C7B897] hover:text-[#F6EFE0]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      )}

      <div className="mt-8 divide-y divide-[#D4A857]/20 border-y border-[#D4A857]/20">
        {filtered.length === 0 ? (
          <p className="py-8 text-center text-sm text-[#C7B897]">
            No frequently asked questions are published right now.
          </p>
        ) : (
          filtered.map((item, idx) => {
            const isOpen = openIndex === idx;
            return (
              <div key={item.id}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenIndex(isOpen ? null : idx)}
                  className="flex w-full items-center justify-between gap-4 py-5 text-left transition-colors hover:text-[#EED084]"
                >
                  <div>
                    <p className="text-[11px] text-[#D4A857]">{item.category}</p>
                    <h2 className="mt-1 font-display text-base font-semibold text-[#F6EFE0] sm:text-lg">
                      {item.question}
                    </h2>
                  </div>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-[#D4A857] transition-transform duration-200 ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>
                {isOpen && (
                  <div className="pb-5 pr-8 text-sm leading-relaxed text-[#C7B897]">
                    {item.answer}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <AdSlot placement="faq" slotName="faq-editorial" format="horizontal" />

      <div className="mt-8 border border-[#D4A857]/25 bg-[#0B1F3D]/70 p-6 text-center">
        <p className="text-sm text-[#F6EFE0]">Ready to reserve your private session in Midrand?</p>
        <button
          type="button"
          onClick={onOpenBooking}
          className="mt-4 rounded-sm bg-[#D4A857] px-6 py-2.5 text-xs font-semibold tracking-[0.1em] text-[#06142B] hover:bg-[#EED084]"
        >
          REQUEST A QUOTE &amp; BOOK
        </button>
      </div>
    </article>
  );
}
