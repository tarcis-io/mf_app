import type React from "react";

// Shared component mocks for Next.js primitives that don't work (or add noise)
// under jsdom. Reference them from a `vi.mock` factory with the async-import
// form so hoisting is respected, e.g.:
//
//   vi.mock("next/link", async () => ({
//     default: (await import("@/test/mocks")).LinkMock,
//   }));
//   vi.mock("next/image", async () => ({
//     default: (await import("@/test/mocks")).ImageMock,
//   }));

/**
 * Stand-in for `next/link`: a plain `<a>` that forwards `href` and any other
 * anchor props (including `onClick`), so tests can query it by role/text and
 * click it without the real Link's router coupling.
 */
export function LinkMock({
  children,
  href,
  ...rest
}: {
  children: React.ReactNode;
  href: string;
} & React.AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a href={href} {...rest}>
      {children}
    </a>
  );
}

/**
 * Stand-in for `next/image`: a plain `<img>`. The real component needs the Next
 * image pipeline, which isn't present under jsdom. `alt` defaults to `""` so a
 * decorative image stays out of the accessibility tree, matching Next's own
 * handling.
 */
export function ImageMock({
  alt = "",
  ...rest
}: React.ImgHTMLAttributes<HTMLImageElement>) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img alt={alt} {...rest} />;
}
