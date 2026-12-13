import Image from 'next/image';

/**
 * The approved OpenCoop lockup (logo B, viewBox 500 x 120). Both variants are in the DOM; oc-site.css shows
 * the one that fits html[data-theme], so the right logo paints first without JavaScript.
 * Heights are 39/28 of the logo A lockup's (28 -> 39). The B ring and wordmark sit inside padding
 * in the 500x120 box, so at this scale the visible lockup, the wordmark and the mark are each at
 * least as large as logo A was.
 */
export function Logo({
  height,
  decorative = false,
}: {
  height: 34 | 36 | 39;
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
          width={Math.round((500 * height) / 120)}
          height={height}
          alt={decorative ? '' : 'OpenCoop'}
        />
      ))}
    </>
  );
}

/**
 * The OpenCoop mark (logo B: a ring of four segments) without the wordmark. The segment colours
 * come from --oc-mark-strong / --oc-mark-soft (oc-tokens.css), so it follows Day and Night like the
 * lockups; outside an .oc-site or .oc-app shell it falls back to the Day colours.
 */
export function OpenCoopMark({ className, title }: { className?: string; title?: string }) {
  const strong = { fill: 'var(--oc-mark-strong, #3457e0)' };
  const soft = { fill: 'var(--oc-mark-soft, #7ca2f2)' };
  return (
    <svg
      className={className}
      viewBox="0 0 120 120"
      xmlns="http://www.w3.org/2000/svg"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <path
        style={soft}
        d="M10.87 53.97 A49.50 49.50 0 0 1 53.97 10.87 L56.53 31.71 A28.50 28.50 0 0 0 31.71 56.53 Z"
      />
      <path
        style={strong}
        d="M66.03 10.87 A49.50 49.50 0 0 1 109.13 53.97 L88.29 56.53 A28.50 28.50 0 0 0 63.47 31.71 Z"
      />
      <path
        style={soft}
        d="M109.13 66.03 A49.50 49.50 0 0 1 66.03 109.13 L63.47 88.29 A28.50 28.50 0 0 0 88.29 63.47 Z"
      />
      <path
        style={strong}
        d="M53.97 109.13 A49.50 49.50 0 0 1 10.87 66.03 L31.71 63.47 A28.50 28.50 0 0 0 56.53 88.29 Z"
      />
    </svg>
  );
}
