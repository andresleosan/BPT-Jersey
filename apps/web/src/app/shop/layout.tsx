import type { Metadata } from "next";
import type { ReactNode } from "react";

import { publicPage } from "../site-metadata";

// The shop page itself is a client component and cannot export metadata, so its canonical lives
// here. Without it the same page served on bptjersey.pages.dev competes with the real shop.
export const metadata: Metadata = publicPage({
  path: "/shop",
  title: "Club Shop: BJJ Gis, Rashguards and Shorts",
  description:
    "BPT gis, rashguards, grappling shorts, backpacks and club clothing. Order online and collect at the academy in Jersey.",
});

export default function ShopLayout({ children }: { children: ReactNode }) {
  return children;
}
