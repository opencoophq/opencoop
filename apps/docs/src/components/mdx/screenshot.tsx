import { ImageZoom } from 'fumadocs-ui/components/image-zoom';

/** Every screenshot in /public/screenshots is captured at 1280x720. */
const WIDTH = 1280;
const HEIGHT = 720;

export interface ScreenshotProps {
  src: string;
  alt: string;
  caption?: string;
}

/**
 * A screenshot that zooms on click. Width and height are fixed, so the page
 * does not shift while the image loads.
 */
export function Screenshot({ src, alt, caption }: ScreenshotProps) {
  return (
    <figure className="oc-screenshot not-prose">
      <ImageZoom
        src={src}
        alt={alt}
        width={WIDTH}
        height={HEIGHT}
        loading="lazy"
        unoptimized
        className="oc-screenshot-img"
        sizes="(max-width: 768px) 100vw, (max-width: 1200px) 70vw, 900px"
      />
      {caption ? <figcaption className="oc-screenshot-caption">{caption}</figcaption> : null}
    </figure>
  );
}
