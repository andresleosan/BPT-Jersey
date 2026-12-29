export type ScheduleEntry = {
  location: "Town" | "West";
  days: string;
  time: string;
  discipline: "Gi" | "No-Gi" | "Jiu-Jitsu" | "MMA" | "Open mat";
  level: string;
};

export type ProgramItem = {
  label: string;
  title: string;
  description: string;
};

export type Location = {
  key: "town" | "west";
  name: string;
  address: string;
  locality: string;
  postcode: string;
};

export type Instructor = {
  /** Persistent schedule reference; keep it when changing a display name. */
  id: string;
  name: string;
  credential: string;
};

export type MerchandiseCategory = {
  key: "gi" | "rashguard" | "shorts" | "backpack" | "casual";
  title: string;
  description: string;
  image: string;
  imageAlt: string;
};

export const academyContent = {
  lastVerified: "2026-12-23",
  sources: [
    "https://bptjersey.com/",
    "https://bptjersey.com/classes",
    "https://bptjersey.com/contact-us",
    "https://bptjersey.com/club-merchandise",
  ],
  identity: {
    title: "Brazilian Jiu-Jitsu & Self-Defence",
    titleLines: ["Brazilian", "Jiu-Jitsu &", "Self-Defence"] as const,
    intro:
      "Gi and No-Gi classes for adults and for kids from 3, in St Helier and the west of Jersey, from 6am sessions before work to evening classes. Your first class is free.",
  },
  /** Confirmed by Luis on 2026-12-29; keep it equal to the Google profile and the social pages. */
  contact: {
    phone: "07797 951117",
    phoneE164: "+447797951117",
    email: "bptjersey@gmail.com",
    instagram: "https://www.instagram.com/brazilianpowerteamjersey/",
    googleMaps: "https://www.google.com/maps?cid=10069562328066762798",
  },
  locations: [
    {
      key: "town",
      name: "Town",
      address: "Office 9, 13 Library Place",
      locality: "St Helier, Jersey",
      postcode: "JE2 3RR",
    },
    {
      key: "west",
      name: "West",
      address: "L'Avenue de la Reine Elizabeth II",
      locality: "St Peter, Jersey",
      postcode: "JE3 7BP",
    },
  ] satisfies readonly Location[],
  schedule: [
    {
      location: "Town",
      days: "Monday and Wednesday",
      time: "06:00-07:00",
      discipline: "No-Gi",
      level: "Adults",
    },
    {
      location: "Town",
      days: "Monday and Wednesday",
      time: "07:00-08:00",
      discipline: "Gi",
      level: "Adults",
    },
    {
      location: "Town",
      days: "Monday",
      time: "15:30-16:15",
      discipline: "Jiu-Jitsu",
      level: "Kids 3 to 6",
    },
    {
      location: "Town",
      days: "Wednesday",
      time: "15:30-16:15",
      discipline: "Jiu-Jitsu",
      level: "Kids 7 to 9",
    },
    {
      location: "Town",
      days: "Monday",
      time: "16:30-17:15",
      discipline: "Jiu-Jitsu",
      level: "Kids 7 to 9 and 10 to 12",
    },
    {
      location: "Town",
      days: "Wednesday",
      time: "16:30-17:15",
      discipline: "No-Gi",
      level: "Kids 7 to 9 and 10 to 12",
    },
    {
      location: "Town",
      days: "Monday and Wednesday",
      time: "17:30-18:30",
      discipline: "Gi",
      level: "Adults",
    },
    {
      location: "Town",
      days: "Tuesday and Thursday",
      time: "12:00-13:00",
      discipline: "Gi",
      level: "Adults",
    },
    {
      location: "Town",
      days: "Tuesday and Thursday",
      time: "17:30-18:30",
      discipline: "No-Gi",
      level: "Adults",
    },
    {
      location: "Town",
      days: "Tuesday and Thursday",
      time: "18:30-19:30",
      discipline: "MMA",
      level: "Adults",
    },
    {
      location: "Town",
      days: "Saturday",
      time: "09:00-09:45",
      discipline: "Jiu-Jitsu",
      level: "Kids 3 to 6",
    },
    {
      location: "Town",
      days: "Saturday",
      time: "10:00-10:45",
      discipline: "Jiu-Jitsu",
      level: "Kids 7 to 9",
    },
    {
      location: "Town",
      days: "Saturday",
      time: "11:00-12:00",
      discipline: "Jiu-Jitsu",
      level: "Kids 10 to 12",
    },
    {
      location: "Town",
      days: "Saturday",
      time: "12:00-13:00",
      discipline: "Open mat",
      level: "Free practice",
    },
    {
      location: "West",
      days: "Tuesday",
      time: "17:30-18:15",
      discipline: "Jiu-Jitsu",
      level: "Kids 3 to 7",
    },
    {
      location: "West",
      days: "Thursday",
      time: "17:30-18:15",
      discipline: "Jiu-Jitsu",
      level: "Kids 8 to 12",
    },
    {
      location: "West",
      days: "Tuesday and Thursday",
      time: "18:30-19:30",
      discipline: "Gi",
      level: "Adults",
    },
  ] satisfies readonly ScheduleEntry[],
  programs: [
    {
      label: "BJJ",
      title: "Brazilian Jiu-Jitsu",
      description: "Gi and No-Gi training for beginners and experienced students.",
    },
    {
      label: "Kids",
      title: "Kids self-defence",
      description:
        "Age-group programs based on Brazilian Jiu-Jitsu, with focus, coordination, teamwork, and confidence.",
    },
    {
      label: "Beginners",
      title: "Beginners",
      description:
        "No experience needed. A coach will help you pick the right class to start with.",
    },
  ] satisfies readonly ProgramItem[],
  instructors: [
    {
      id: "coach-miro",
      name: 'Professor Vladimiro "Miro" Afonso',
      credential: "4th degree black belt",
    },
    { id: "coach-charlie", name: "Charlie Tromans", credential: "Black belt" },
    { id: "coach-amone", name: "Amoné Mouton", credential: "Black belt" },
    { id: "coach-connor", name: "Connor Hoopes", credential: "Black belt" },
    { id: "coach-catalina", name: "Catalina Bruma", credential: "Brown belt" },
    { id: "coach-shayan", name: "Shayan Menezes", credential: "Purple belt" },
  ] satisfies readonly Instructor[],
  merchandise: [
    {
      key: "gi",
      title: "GIs (kimonos)",
      description: "BPT gis in blue, black and white with embroidered lettering.",
      image: "/shop/gis.jpg",
      imageAlt: "Blue BPT gi trousers hanging on a rail with Brazilian Power Team lettering.",
    },
    {
      key: "rashguard",
      title: "Rashguards",
      description: "No-Gi rashguards with the BPT tiger in team colours.",
      image: "/shop/rashguards.jpg",
      imageAlt: "Pink and black BPT rashguard sleeve showing the tiger emblem.",
    },
    {
      key: "shorts",
      title: "Shorts",
      description: "Lightweight grappling shorts for No-Gi classes and open mats.",
      image: "/shop/shorts.jpg",
      imageAlt: "Black BPT grappling shorts with Brazilian Power Team print.",
    },
    {
      key: "backpack",
      title: "Backpacks",
      description: "Training backpacks with a separate gi compartment and ventilated base.",
      image: "/shop/backpacks.jpg",
      imageAlt: "Grey Brazilian Power Team training backpack hanging on a rail.",
    },
    {
      key: "casual",
      title: "Casual clothing",
      description: "Joggers, hoodies and team wear for before and after training.",
      image: "/shop/casual.jpg",
      imageAlt: "Grey BPT joggers with the embroidered tiger patch.",
    },
  ] satisfies readonly MerchandiseCategory[],
  notes: {
    booking: "Times can change between terms. Check the week in your account before you come.",
    contact: "Book a free class and a coach will help you pick the right class to start with.",
    merchandise:
      "See sizes and prices in the club shop. Pay by bank transfer, or when you collect at Town or West.",
  },
} as const;
