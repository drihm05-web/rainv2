import { MessageCircle } from 'lucide-react';
import { useCms } from '../context/CmsContext.tsx';

export function buildClientWhatsAppHref(number: string, message: string): string | null {
  const digits = (number || '').replace(/[^\d]/g, '');
  if (digits.length < 8) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

/**
 * Bottom-left floating WhatsApp chat trigger on public routes.
 * Hides cleanly when no WhatsApp number is configured in /admin -> Studio Settings.
 */
export function WhatsAppButton() {
  const { cms } = useCms();
  const href = buildClientWhatsAppHref(
    cms.studioSettings.whatsappNumber,
    'Hi RainSmiles Ink! I would like to ask about a custom tattoo quote.'
  );
  if (!href) return null;

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Chat with RainSmiles Ink on WhatsApp"
      data-native-cursor="true"
      className="fixed bottom-5 left-5 z-30 inline-flex items-center gap-2 rounded-sm border border-[#10B981]/60 bg-[#0B1F3D]/95 px-4 py-2.5 text-xs font-semibold tracking-[0.06em] text-[#F6EFE0] shadow-[0_12px_32px_rgba(0,0,0,0.5)] backdrop-blur-md transition-colors hover:border-[#10B981] hover:bg-[#10B981]/20"
    >
      <MessageCircle className="h-4 w-4 text-[#10B981]" aria-hidden="true" />
      <span className="hidden sm:inline">WhatsApp</span>
    </a>
  );
}
