import Image from 'next/image';

/**
 * The approved OpenCoop lockup (PR #389). Both variants are in the DOM; oc-site.css shows
 * the one that fits html[data-theme], so the right logo paints first without JavaScript.
 */
export function Logo({
  height,
  decorative = false,
}: {
  height: 24 | 26 | 28;
  decorative?: boolean;
}) {
  return (
    <>
      {(['dark', 'light'] as const).map((mode) => (
        <Image
          unoptimized
          loading="eager"
          key={mode}
          className={'logo-on-' + mode}
          src={'/home/lockup-horizontal-' + mode + '.svg'}
          width={Math.round((151 * height) / 28)}
          height={height}
          alt={decorative ? '' : 'OpenCoop'}
        />
      ))}
    </>
  );
}

/** The OpenCoop mark (two interlocking rings) without the wordmark, same in Day and Night. */
export function OpenCoopMark({ className, title }: { className?: string; title?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 168 120"
      xmlns="http://www.w3.org/2000/svg"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <path
        fill="#2563EB"
        d="M83.321 115.283A60.001 60.001 0 1 1 110.009 93.153A34.212 34.212 0 0 1 92.706 82.528A39.714 39.714 0 1 0 66.017 99.255A65.502 65.502 0 0 0 83.321 115.283Z"
      />
      <path
        fill="#60A5FA"
        d="M164.417 21.432A60.001 60.001 0 0 0 95.133 4.716A65.502 65.502 0 0 1 112.436 20.744A39.714 39.714 0 0 1 148.876 34.472ZM68.445 26.845A60.001 60.001 0 0 0 164.417 98.567L148.876 85.527A39.714 39.714 0 0 1 85.748 37.471A34.212 34.212 0 0 0 68.445 26.845Z"
      />
    </svg>
  );
}
