import type { Account } from '../api';

export const KATO8_LOGO = '/kato8-octopus.png';

/**
 * The company account's logo: the Kato.8 octopus by default, replaced by the company's own upload for everyone in it.
 * Square tile (radius-md, surface-raised, 1px line), image fitted with object-fit: contain. The octopus is pixel art, so it
 * renders pixelated; uploads render smooth.
 */
export function AccountLogo({ src, companyName, size = 32, showName = false }: { src: string | null | undefined; companyName: string; size?: 24 | 32 | 48 | 64 | 96; showName?: boolean }) {
  const custom = !!src;
  return (
    <span className="account-logo">
      <span className={`logo-tile s${size}`}>
        <img src={src || KATO8_LOGO} alt={`${companyName} logo`} className={custom ? undefined : 'px'} />
      </span>
      {showName && <span className="account-name">{companyName}</span>}
    </span>
  );
}

/** "Powered by Kato.8": only with a custom logo, and only when the account has not switched it off. */
export function PoweredBy({ account }: { account: Account | null }) {
  if (!account?.logo_url || !account.show_powered_by) return null;
  return <div className="powered-by"><img src={KATO8_LOGO} alt="" className="px" />Powered by Kato.8</div>;
}
