import brandLogo from '../assets/bluetidy-logo.png';

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <img
      src={brandLogo}
      width={size}
      height={size}
      alt="BlueTidy"
      style={{ display: 'block', objectFit: 'contain' }}
    />
  );
}
