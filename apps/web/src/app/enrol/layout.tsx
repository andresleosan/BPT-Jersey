import type { Metadata } from "next";
import type { ReactNode } from "react";

import { publicPage } from "../site-metadata";

// The enrolment page itself is a client component and cannot export metadata, so its canonical
// lives here. Without it the same page served on bptjersey.pages.dev competes with the real one.
export const metadata: Metadata = publicPage({
  path: "/enrol",
  title: "Book a Free Jiu-Jitsu Class",
  description:
    "Ask for a free jiu-jitsu class or join BPT Jersey. Sign in, fill in one form for you or your children, and the academy confirms your place.",
});

export default function EnrolLayout({ children }: { children: ReactNode }) {
  return children;
}
