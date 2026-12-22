import { BUSINESS_CONFIG } from '../config/business.ts';

export function HeroLogoTattooIntro() {
  return (
    <div className="mb-6 flex flex-col items-start">
      <div className="relative h-32 w-48 sm:h-44 sm:w-64 lg:h-48 lg:w-68">
        <div className="relative h-full aspect-[544/393] max-w-full">
          <div className="relative h-full w-full">
            <picture className="block h-full w-full">
              <source
                srcSet="/assets/rainsmiles-flower-icon-272.webp 272w, /assets/rainsmiles-flower-icon-544.webp 544w"
                sizes="(max-width: 640px) 177px, 266px"
                type="image/webp"
              />
              <img
                src="/assets/rainsmiles-flower-icon.png"
                alt={`${BUSINESS_CONFIG.brandName} emblem`}
                width={272}
                height={196}
                loading="eager"
                decoding="async"
                className="h-full w-full object-contain object-left"
              />
            </picture>
          </div>
        </div>
      </div>
    </div>
  );
}
