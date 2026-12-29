import type { Metadata } from "next";

/**
 * The one host this site is allowed to rank as: www.bptjersey.com. Cloudflare redirects the apex and
 * bptjersey.pages.dev to it, and a static export cannot tell hosts apart at request time, so the
 * winner is spelled out here and inherited by every URL in the metadata.
 */
export const SITE_URL = "https://www.bptjersey.com";

/**
 * Lives apart from the root layout so that reading it does not pull in the Google font loader,
 * which only runs inside the Next build.
 *
 * Deliberately carries no `alternates.canonical`: one declared here is inherited by every route,
 * which would tell search engines that /shop and /enrol are duplicates of the home page. Each
 * public page declares its own.
 */
export const rootMetadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "BPT Jersey | Brazilian Jiu-Jitsu (BJJ) in St Helier, Jersey",
    template: "%s | BPT Jersey",
  },
  description:
    "Brazilian jiu-jitsu, MMA and self-defence classes for adults and kids in St Helier and the west of Jersey.",
  icons: {
    icon: "/favicon.png",
    shortcut: "/favicon.png",
    apple: "/favicon.png",
  },
};

/**
 * Metadata of one page that people may find in a search or share: its own canonical, and a card with
 * the academy's picture. The title gets " | BPT Jersey" from the template unless it is absolute.
 */
export function publicPage({
  path,
  title,
  description,
  absoluteTitle = false,
}: Readonly<{
  path: string;
  title: string;
  description: string;
  absoluteTitle?: boolean;
}>): Metadata {
  const image = {
    url: "/og/bpt-jersey.jpg",
    width: 1200,
    height: 630,
    alt: "BPT Jersey: Brazilian jiu-jitsu and self-defence, with Professor Miro in a black belt",
  };
  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates: { canonical: path },
    robots: { index: true, follow: true, "max-image-preview": "large" },
    openGraph: {
      title,
      description,
      url: path,
      siteName: "BPT Jersey",
      locale: "en_GB",
      type: "website",
      images: [image],
    },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}
