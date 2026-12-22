import { academyContent } from "../../content/academy";

export type LandingClass = Readonly<{
  site: "Town" | "West";
  days: readonly number[];
  start: string;
  end: string;
  discipline: string;
  level: string;
}>;

export const weekdays = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

/** "Monday and Wednesday" + "06:00-07:00" -> days [1, 3], 06:00 to 07:00. */
export const landingClasses: readonly LandingClass[] = academyContent.schedule.map((entry) => {
  const [start = "", end = ""] = entry.time.split("-");
  return {
    site: entry.location,
    days: entry.days
      .split(" and ")
      .map((day) => weekdays.indexOf(day as (typeof weekdays)[number])),
    start,
    end,
    discipline: entry.discipline,
    level: entry.level,
  };
});

export const classDays = [...new Set(landingClasses.flatMap((entry) => entry.days))].sort();

export const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
export const forBeginners = (entry: LandingClass) => /Beginners/u.test(entry.level);

function jerseyNow(): { day: number; minute: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Jersey",
      weekday: "long",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date())
      .map((part) => [part.type, part.value]),
  );
  return {
    day: weekdays.indexOf(parts.weekday as (typeof weekdays)[number]),
    minute: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

export type NextClass = Readonly<{
  entry: LandingClass;
  day: number;
  wait: number;
  today: boolean;
  tomorrow: boolean;
}>;

/** The next class to start, in Jersey time, wrapping round the week. */
export function nextClass(): NextClass | null {
  const now = jerseyNow();
  const nowInWeek = now.day * 1440 + now.minute;
  let best: NextClass | null = null;
  for (const entry of landingClasses) {
    for (const day of entry.days) {
      const wait = (day * 1440 + minutes(entry.start) - nowInWeek + 10080) % 10080 || 10080;
      if (!best || wait < best.wait) {
        best = { entry, day, wait, today: day === now.day, tomorrow: day === (now.day + 1) % 7 };
      }
    }
  }
  return best;
}
