import { BUSINESS_CONFIG } from '../config/business.ts';

export interface QuoteTemplateProps {
  reference: string;
  clientName: string;
  artistName: string;
  slotDate: string;
  slotTime: string;
  placement: string;
  quotedTotalZar: number;
  depositPercent: number;
  depositZar: number;
  finalBalanceZar: number;
  quoteNotes?: string;
  quotedAt?: string | null;
  businessRegNumber?: string;
  compact?: boolean;
}

/**
 * Modular QuoteTemplate component for client quote viewing and /admin finance reconciliation.
 * Replace the layout inside this single file whenever you want a custom invoice/quote design.
 */
export function QuoteTemplate({
  reference,
  clientName,
  artistName,
  slotDate,
  slotTime,
  placement,
  quotedTotalZar,
  depositPercent,
  depositZar,
  finalBalanceZar,
  quoteNotes,
  quotedAt,
  businessRegNumber,
  compact = false,
}: QuoteTemplateProps) {
  return (
    <div
      className={`border border-[#D4A857]/40 bg-[#06142B] text-[#F6EFE0] ${
        compact ? 'p-4 text-xs' : 'p-6 text-sm'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#D4A857]/25 pb-4">
        <div>
          <p className="font-display text-sm font-semibold tracking-[0.12em] text-[#EED084]">
            {BUSINESS_CONFIG.legalName.toUpperCase()}
          </p>
          <p className="mt-1 text-[11px] text-[#C7B897]">{BUSINESS_CONFIG.address.full}</p>
          {businessRegNumber && (
            <p className="mt-0.5 font-mono text-[10px] text-[#C7B897]">
              Reg No: {businessRegNumber}
            </p>
          )}
        </div>
        <div className="text-right">
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#D4A857]">
            Official Quotation
          </p>
          <p className="mt-0.5 font-mono text-base font-semibold text-[#EED084]">{reference}</p>
          {quotedAt && (
            <p className="mt-0.5 font-mono text-[10px] text-[#C7B897]">
              Issued: {new Date(quotedAt).toLocaleDateString()}
            </p>
          )}
        </div>
      </div>

      <dl className="mt-4 grid gap-3 border-b border-[#D4A857]/15 pb-4 sm:grid-cols-2">
        <div>
          <dt className="text-[10px] uppercase tracking-[0.12em] text-[#C7B897]">Client</dt>
          <dd className="mt-0.5 font-medium text-[#F6EFE0]">{clientName}</dd>
        </div>
        <div>
          <dt className="text-[10px] uppercase tracking-[0.12em] text-[#C7B897]">Artist</dt>
          <dd className="mt-0.5 font-medium text-[#F6EFE0]">{artistName}</dd>
        </div>
        <div>
          <dt className="text-[10px] uppercase tracking-[0.12em] text-[#C7B897]">Requested Slot</dt>
          <dd className="mt-0.5 font-mono tabular-nums text-[#F6EFE0]">
            {slotDate} · {slotTime} (SAST)
          </dd>
        </div>
        <div>
          <dt className="text-[10px] uppercase tracking-[0.12em] text-[#C7B897]">Placement</dt>
          <dd className="mt-0.5 text-[#F6EFE0]">{placement}</dd>
        </div>
      </dl>

      <div className="mt-4 space-y-2">
        <div className="flex items-center justify-between py-1">
          <span className="text-[#C7B897]">Total Tattoo Quotation</span>
          <span className="font-mono text-base font-semibold tabular-nums text-[#F6EFE0]">
            R{quotedTotalZar.toLocaleString('en-ZA')}.00
          </span>
        </div>
        <div className="flex items-center justify-between border border-[#D4A857]/35 bg-[#0B1F3D] px-3 py-2">
          <span className="font-medium text-[#EED084]">
            Deposit Due Now ({depositPercent}% Manual EFT)
          </span>
          <span className="font-mono text-base font-bold tabular-nums text-[#EED084]">
            R{depositZar.toLocaleString('en-ZA')}.00
          </span>
        </div>
        <div className="flex items-center justify-between py-1 text-[#C7B897]">
          <span>Remaining Balance After Session (EFT or Cash)</span>
          <span className="font-mono tabular-nums text-[#F6EFE0]">
            R{finalBalanceZar.toLocaleString('en-ZA')}.00
          </span>
        </div>
      </div>

      {quoteNotes && (
        <div className="mt-4 border-t border-[#D4A857]/15 pt-3">
          <p className="text-[10px] uppercase tracking-[0.12em] text-[#D4A857]">Artist Notes</p>
          <p className="mt-1 whitespace-pre-line text-xs leading-relaxed text-[#C7B897]">
            {quoteNotes}
          </p>
        </div>
      )}
    </div>
  );
}
