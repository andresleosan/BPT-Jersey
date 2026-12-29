import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import HomePage from "./page";

describe("public home", () => {
  afterEach(() => {
    cleanup();
  });

  it("offers the staff sign-in from the footer and never from the primary navigation", () => {
    render(<HomePage />);

    const staffLink = screen.getByRole("link", { name: "Staff sign-in" });
    expect(staffLink).toHaveAttribute("href", "/staff/login");
    expect(staffLink.closest("footer")).not.toBeNull();
    expect(
      screen
        .getByRole("navigation", { name: "Primary navigation" })
        .querySelector('a[href^="/staff"]'),
    ).toBeNull();
  });

  it("renders the official logo asset as the link home", () => {
    render(<HomePage />);

    expect(screen.getByRole("img", { name: "BPT Jersey logo" }).getAttribute("src")).toContain(
      "bpt-jersey-logo.png",
    );
    expect(screen.getByRole("link", { name: "BPT Jersey home" })).toHaveAttribute("href", "#top");
  });

  it("points every section link at a section of the page", () => {
    render(<HomePage />);

    const anchors = [...document.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')];
    expect(anchors.length).toBeGreaterThan(0);
    for (const anchor of anchors) {
      expect(
        document.getElementById(anchor.getAttribute("href")!.slice(1)),
        anchor.href,
      ).not.toBeNull();
    }
    expect(screen.getByRole("heading", { name: "Who the classes are for" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Memberships and prices" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Club shop" })).toBeVisible();
    expect(screen.getByText(/Timetable checked 26 September 2026\./u)).toBeVisible();
  });

  it("books the free class through the enrolment page", () => {
    render(<HomePage />);

    expect(document.getElementById("hero-cta")).toHaveAttribute("href", "/enrol");
    const contact = document.getElementById("contact");
    expect(contact).not.toBeNull();
    expect(within(contact!).getByRole("link", { name: "Book a free class" })).toHaveAttribute(
      "href",
      "/enrol",
    );
    expect(screen.getByText(/a coach will help you pick the right class/u)).toBeVisible();
  });

  it("keeps the address in the locations and never advertises the administrative plan", () => {
    render(<HomePage />);

    expect(
      within(document.getElementById("locations")!).getByText(/Office 9, 13 Library Place/u),
    ).toBeVisible();
    expect(screen.queryByText(/Transit/u)).toBeNull();
  });
});
