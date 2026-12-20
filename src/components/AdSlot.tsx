/**
 * Dedicated fixed-height static AdSense slot for the main editorial flow ONLY.
 * Never mounted inside modals, drawers, pop-ups, cookie banners, or the booking overlay.
 */
export function AdSlot({
  slotName,
  format = 'horizontal',
}: {
  slotName: string;
  format?: 'horizontal' | 'rectangle';
}) {
  const minHeight = format === 'rectangle' ? 'min-h-[250px]' : 'min-h-[100px]';

  return (
    <aside
      aria-label="Advertisement slot"
      data-ad-slot={slotName}
      className={`my-10 flex w-full items-center justify-center border border-[#D4A857]/15 bg-[#0B1F3D]/55 px-4 text-center ${minHeight}`}
    >
      <div className="space-y-1">
        <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#C7B897]/70">
          Advertisement
        </p>
        <p className="text-xs text-[#C7B897]/50">
          Reserved static space ({slotName}) · Zero layout shift
        </p>
      </div>
    </aside>
  );
}
