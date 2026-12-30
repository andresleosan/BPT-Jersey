/* global HTMLRewriter */
// Cloudflare Pages Function, only for /courses/view. The site is a static export, so every course
// shared one HTML and Google merged them into one page. This writes each course's own title,
// description, canonical and text into it; the browser then loads the live version on top.
// If the course service is slow or down, the static page goes out as it always did.
const SITE = "https://www.bptjersey.com";
const API = "https://europe-west9-bptjersey-f5a25.cloudfunctions.net/coursePublic";

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/gu, (character) => `&#${character.charCodeAt(0)};`);

const formatDate = (date) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Jersey",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(date));

const formatPrice = (course) =>
  course.openToAll
    ? "Completely free"
    : course.priceMinor === 0
      ? "Included with membership"
      : `£${(course.priceMinor / 100).toFixed(2)}`;

const read = (view, courseId) =>
  fetch(`${API}?view=${view}&courseId=${courseId}`, {
    signal: AbortSignal.timeout(3000),
    cf: { cacheEverything: true, cacheTtlByStatus: { "200-299": 300, "300-599": 0 } },
  });

export async function onRequestGet({ request, next }) {
  const page = await next();
  const courseId = new URL(request.url).searchParams.get("course")?.toLowerCase();
  if (!courseId || !/^[0-9a-f-]{36}$/u.test(courseId) || page.status !== 200) return page;

  let course;
  let slots = [];
  try {
    const [detail, sessions] = await Promise.all([
      read("detail", courseId),
      read("sessions", courseId),
    ]);
    if (detail.status === 404 && (await detail.json()).error === "not_found") {
      const gone = new Response(page.body, { status: 404, headers: page.headers });
      gone.headers.set("X-Robots-Tag", "noindex");
      return gone;
    }
    if (!detail.ok) return page;
    course = await detail.json();
    if (sessions.ok) slots = (await sessions.json()).items;
  } catch {
    return page;
  }

  const title = `${course.title} in Jersey | BPT Jersey`;
  const url = `${SITE}/courses/view?course=${courseId}`;
  const ages =
    course.maxAge === null ? `Ages ${course.minAge}+` : `Ages ${course.minAge}-${course.maxAge}`;
  const description = [
    `${course.title}, at ${course.locationName} with ${course.instructorName}.`,
    `${ages}. ${formatPrice(course)}.`,
    course.nextSessionAt ? `Next session: ${formatDate(course.nextSessionAt)}.` : "",
  ]
    .join(" ")
    .trim();
  const dates = slots
    .filter((slot) => slot.status !== "cancelled")
    .map((slot) => `<li>${escapeHtml(formatDate(slot.startAt))}</li>`)
    .join("");
  const text = `<div class="course-detail-hero"><h1>${escapeHtml(course.title)}</h1><p class="course-intro">${escapeHtml(description)}</p></div><h2>What you will learn</h2><p class="course-prose">${escapeHtml(course.description)}</p><ul class="course-techniques">${course.techniques.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>${dates ? `<h2>Programme dates</h2><ul>${dates}</ul>` : ""}`;

  // The static page's ETag would answer 304 after a date or price change, so it cannot travel here.
  const own = new Response(page.body, page);
  own.headers.delete("ETag");

  return new HTMLRewriter()
    .on("title", { element: (element) => void element.setInnerContent(title) })
    .on("head", {
      element: (element) =>
        void element.append(
          `<link rel="canonical" href="${url}"/>` +
            `<meta name="description" content="${escapeHtml(description)}"/>` +
            `<meta property="og:type" content="website"/>` +
            `<meta property="og:site_name" content="BPT Jersey"/>` +
            `<meta property="og:title" content="${escapeHtml(title)}"/>` +
            `<meta property="og:description" content="${escapeHtml(description)}"/>` +
            `<meta property="og:url" content="${url}"/>` +
            `<meta property="og:image" content="${SITE}/og/bpt-jersey.jpg"/>` +
            `<meta name="twitter:card" content="summary_large_image"/>`,
          { html: true },
        ),
    })
    .on("#course-first", {
      element: (element) => void element.setInnerContent(text, { html: true }),
    })
    .transform(own);
}
