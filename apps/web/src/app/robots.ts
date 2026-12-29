import type { MetadataRoute } from "next";

import { SITE_URL } from "./site-metadata";

// This site is `output: "export"`; without this the route is treated as dynamic and the build fails.
export const dynamic = "force-static";

/**
 * Nothing is disallowed on purpose. The signed-in surfaces answer with "X-Robots-Tag: noindex"
 * (public/_headers), and a crawler can only obey that on a page it is allowed to open: a disallowed
 * address that somebody links to may still be listed. Access is enforced by Firebase, never here.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
