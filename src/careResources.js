// Country-aware safety resources for the report flow and the Care Centre.
//
// Deliberately conservative: emergency numbers and national lines that are
// stable and widely published, each tagged with the topics it covers. Every
// card also links to Find A Helpline (ThroughLine), which verifies local
// services in 175+ countries daily, so people outside this curated list still
// get accurate help instead of a guessed number.
//
// Last reviewed: 2026-12-05. If you add a line, add a source in
// docs/TRANSPARENCY.md and bump that date.

export const FIND_A_HELPLINE_URL = "https://findahelpline.com/";
export const TRANSPARENCY_URL = "https://github.com/DenniiBoiii/sprkl/blob/main/docs/TRANSPARENCY.md";
export const GUIDELINES_URL = "https://github.com/DenniiBoiii/sprkl/blob/main/docs/COMMUNITY-GUIDELINES.md";
export const APPEALS_URL = "https://github.com/DenniiBoiii/sprkl/blob/main/docs/TRANSPARENCY.md#appeals";

const CRISIS = ["crisis", "self-harm", "bullying", "grief"];
const VIOLENCE = ["violence", "abuse", "sexual-violence"];
const CHILD = ["child", "bullying"];

export const COUNTRIES = [
  {
    code: "US",
    name: "United States",
    emergency: "911",
    emergencyLabel: "Police, fire, ambulance",
    lines: [
      { label: "988 Suicide & Crisis Lifeline", number: "988", tel: "988", topics: CRISIS },
      { label: "National Domestic Violence Hotline", number: "1-800-799-7233", tel: "+18007997233", topics: VIOLENCE },
      { label: "RAINN Sexual Assault Hotline", number: "1-800-656-4673", tel: "+18006564673", topics: ["sexual-violence"] },
      { label: "Childhelp National Child Abuse Hotline", number: "1-800-422-4453", tel: "+18004224453", topics: CHILD },
    ],
  },
  {
    code: "CA",
    name: "Canada",
    emergency: "911",
    emergencyLabel: "Police, fire, ambulance",
    lines: [
      { label: "988 Suicide Crisis Helpline", number: "988", tel: "988", topics: CRISIS },
      { label: "Kids Help Phone", number: "1-800-668-6868", tel: "+18006686868", topics: CHILD },
      { label: "Assaulted Women's Helpline (Ontario)", number: "1-866-863-0511", tel: "+18668630511", topics: VIOLENCE },
    ],
  },
  {
    code: "GB",
    name: "United Kingdom",
    emergency: "999",
    emergencyLabel: "Police, fire, ambulance (112 also works)",
    lines: [
      { label: "Samaritans", number: "116 123", tel: "116123", topics: CRISIS },
      { label: "National Domestic Abuse Helpline", number: "0808 2000 247", tel: "08082000247", topics: VIOLENCE },
      { label: "NSPCC Childline", number: "0800 1111", tel: "08001111", topics: CHILD },
      { label: "NSPCC Helpline", number: "0808 800 5000", tel: "08088005000", topics: ["child"] },
      { label: "Police non-emergency", number: "101", tel: "101", topics: ["violence", "abuse"] },
    ],
  },
  {
    code: "IE",
    name: "Ireland",
    emergency: "999",
    emergencyLabel: "Gardaí, fire, ambulance (112 also works)",
    lines: [
      { label: "Samaritans", number: "116 123", tel: "116123", topics: CRISIS },
      { label: "Women's Aid", number: "1800 341 900", tel: "1800341900", topics: VIOLENCE },
      { label: "Childline", number: "1800 66 66 66", tel: "1800666666", topics: CHILD },
    ],
  },
  {
    code: "AU",
    name: "Australia",
    emergency: "000",
    emergencyLabel: "Police, fire, ambulance",
    lines: [
      { label: "Lifeline", number: "13 11 14", tel: "131114", topics: CRISIS },
      { label: "1800RESPECT", number: "1800 737 732", tel: "1800737732", topics: VIOLENCE },
      { label: "Kids Helpline", number: "1800 55 1800", tel: "1800551800", topics: CHILD },
      { label: "Beyond Blue", number: "1300 22 4636", tel: "1300224636", topics: ["crisis"] },
    ],
  },
  {
    code: "NZ",
    name: "New Zealand",
    emergency: "111",
    emergencyLabel: "Police, fire, ambulance",
    lines: [
      { label: "Need to Talk? (1737)", number: "1737", tel: "1737", topics: CRISIS },
      { label: "Women's Refuge", number: "0800 733 843", tel: "0800733843", topics: VIOLENCE },
      { label: "Youthline", number: "0800 376 633", tel: "0800376633", topics: CHILD },
    ],
  },
  {
    code: "DE",
    name: "Germany",
    emergency: "112",
    emergencyLabel: "Fire, ambulance (police: 110)",
    lines: [
      { label: "Telefonseelsorge", number: "0800 111 0 111", tel: "08001110111", topics: CRISIS },
      { label: "Hilfetelefon (violence against women)", number: "116 016", tel: "116016", topics: VIOLENCE },
      { label: "Nummer gegen Kummer (children)", number: "116 111", tel: "116111", topics: CHILD },
      { label: "Police", number: "110", tel: "110", topics: ["violence", "abuse"] },
    ],
  },
  {
    code: "FR",
    name: "France",
    emergency: "112",
    emergencyLabel: "Police: 17 · Ambulance: 15 · Fire: 18",
    lines: [
      { label: "3114 (suicide prevention)", number: "3114", tel: "3114", topics: CRISIS },
      { label: "3919 (violence against women)", number: "3919", tel: "3919", topics: VIOLENCE },
      { label: "119 (children in danger)", number: "119", tel: "119", topics: CHILD },
      { label: "3018 (cyberharassment)", number: "3018", tel: "3018", topics: ["bullying"] },
    ],
  },
  {
    code: "ES",
    name: "Spain",
    emergency: "112",
    emergencyLabel: "Police, fire, ambulance",
    lines: [
      { label: "024 (suicide prevention)", number: "024", tel: "024", topics: CRISIS },
      { label: "016 (gender violence)", number: "016", tel: "016", topics: VIOLENCE },
      { label: "ANAR (children)", number: "900 20 20 10", tel: "900202010", topics: CHILD },
    ],
  },
  {
    code: "IT",
    name: "Italy",
    emergency: "112",
    emergencyLabel: "Police, fire, ambulance",
    lines: [
      { label: "Telefono Amico", number: "02 2327 2327", tel: "0223272327", topics: CRISIS },
      { label: "1522 (violence against women)", number: "1522", tel: "1522", topics: VIOLENCE },
      { label: "Telefono Azzurro (children)", number: "19696", tel: "19696", topics: CHILD },
    ],
  },
  {
    code: "NL",
    name: "Netherlands",
    emergency: "112",
    emergencyLabel: "Police, fire, ambulance",
    lines: [
      { label: "113 Zelfmoordpreventie", number: "113", tel: "113", topics: CRISIS },
      { label: "Veilig Thuis (domestic violence)", number: "0800 2000", tel: "08002000", topics: VIOLENCE },
      { label: "Kindertelefoon", number: "0800 0432", tel: "08000432", topics: CHILD },
    ],
  },
  {
    code: "SE",
    name: "Sweden",
    emergency: "112",
    emergencyLabel: "Police, fire, ambulance",
    lines: [
      { label: "Mind Självmordslinjen", number: "90101", tel: "90101", topics: CRISIS },
      { label: "Kvinnofridslinjen", number: "020 50 50 50", tel: "020505050", topics: VIOLENCE },
      { label: "BRIS (children)", number: "116 111", tel: "116111", topics: CHILD },
    ],
  },
  {
    code: "IN",
    name: "India",
    emergency: "112",
    emergencyLabel: "Police, fire, ambulance",
    lines: [
      { label: "AASRA", number: "+91 98204 66726", tel: "+919820466726", topics: CRISIS },
      { label: "Kiran Mental Health Helpline", number: "1800 599 0019", tel: "18005990019", topics: ["crisis"] },
      { label: "Women Helpline", number: "1091", tel: "1091", topics: VIOLENCE },
      { label: "Childline", number: "1098", tel: "1098", topics: CHILD },
    ],
  },
  {
    code: "BR",
    name: "Brazil",
    emergency: "190",
    emergencyLabel: "Police (ambulance: 192 · fire: 193)",
    lines: [
      { label: "CVV (emotional support)", number: "188", tel: "188", topics: CRISIS },
      { label: "Ligue 180 (violence against women)", number: "180", tel: "180", topics: VIOLENCE },
      { label: "Disque 100 (children)", number: "100", tel: "100", topics: CHILD },
    ],
  },
  {
    code: "JP",
    name: "Japan",
    emergency: "110",
    emergencyLabel: "Police (ambulance/fire: 119)",
    lines: [
      { label: "TELL Lifeline (English)", number: "03 5774 0992", tel: "0357740992", topics: CRISIS },
      { label: "Yorisoi Hotline", number: "0120 279 338", tel: "0120279338", topics: CRISIS },
      { label: "Childline Japan", number: "0120 99 7777", tel: "0120997777", topics: CHILD },
    ],
  },
  {
    code: "KR",
    name: "South Korea",
    emergency: "112",
    emergencyLabel: "Police (ambulance/fire: 119)",
    lines: [
      { label: "Suicide Prevention", number: "1393", tel: "1393", topics: CRISIS },
      { label: "Women's Emergency", number: "1366", tel: "1366", topics: VIOLENCE },
    ],
  },
  {
    code: "ZA",
    name: "South Africa",
    emergency: "10111",
    emergencyLabel: "Police (ambulance: 10177)",
    lines: [
      { label: "SADAG Mental Health Helpline", number: "0800 567 567", tel: "0800567567", topics: CRISIS },
      { label: "GBV Command Centre", number: "0800 428 428", tel: "0800428428", topics: VIOLENCE },
      { label: "Childline", number: "116", tel: "116", topics: CHILD },
    ],
  },
  {
    code: "MX",
    name: "Mexico",
    emergency: "911",
    emergencyLabel: "Police, fire, ambulance",
    lines: [
      { label: "Línea de la Vida", number: "800 911 2000", tel: "8009112000", topics: CRISIS },
    ],
  },
  {
    code: "SG",
    name: "Singapore",
    emergency: "999",
    emergencyLabel: "Police (ambulance/fire: 995)",
    lines: [
      { label: "Samaritans of Singapore (SOS)", number: "1767", tel: "1767", topics: CRISIS },
    ],
  },
  {
    code: "PH",
    name: "Philippines",
    emergency: "911",
    emergencyLabel: "Police, fire, ambulance",
    lines: [
      { label: "NCMH Crisis Hotline", number: "1553", tel: "1553", topics: CRISIS },
    ],
  },
  {
    code: "INTL",
    name: "Other country",
    emergency: null,
    emergencyLabel: "Call your local emergency number",
    lines: [],
  },
];

const BY_CODE = Object.fromEntries(COUNTRIES.map((c) => [c.code, c]));
const STORAGE_KEY = "sprkl.care.country";

// Reason → the topics whose lines are most useful while reporting. Spam and
// misinformation are not safety emergencies, so they get no card.
export const REASON_TOPICS = {
  NUDITY_SEXUAL_CONTENT: ["sexual-violence", "violence", "crisis"],
  HARASSMENT_BULLYING: ["bullying", "crisis"],
  HATE_SPEECH: ["abuse", "crisis"],
  VIOLENCE: ["violence", "crisis"],
  OTHER: ["crisis"],
  SPAM: [],
  MISINFORMATION: [],
};

const TZ_COUNTRY = {
  "Europe/London": "GB",
  "Europe/Dublin": "IE",
  "Europe/Berlin": "DE",
  "Europe/Paris": "FR",
  "Europe/Madrid": "ES",
  "Europe/Rome": "IT",
  "Europe/Amsterdam": "NL",
  "Europe/Stockholm": "SE",
  "America/New_York": "US",
  "America/Chicago": "US",
  "America/Denver": "US",
  "America/Los_Angeles": "US",
  "America/Phoenix": "US",
  "America/Anchorage": "US",
  "Pacific/Honolulu": "US",
  "America/Toronto": "CA",
  "America/Vancouver": "CA",
  "America/Edmonton": "CA",
  "America/Winnipeg": "CA",
  "America/Halifax": "CA",
  "Australia/Sydney": "AU",
  "Australia/Melbourne": "AU",
  "Australia/Brisbane": "AU",
  "Australia/Perth": "AU",
  "Pacific/Auckland": "NZ",
  "Asia/Kolkata": "IN",
  "Asia/Calcutta": "IN",
  "America/Sao_Paulo": "BR",
  "Asia/Tokyo": "JP",
  "Asia/Seoul": "KR",
  "Africa/Johannesburg": "ZA",
  "America/Mexico_City": "MX",
  "Asia/Singapore": "SG",
  "Asia/Manila": "PH",
};

export function saveCareCountry(code) {
  try {
    localStorage.setItem(STORAGE_KEY, code);
  } catch {
    // Private mode can throw; detection still works for this session.
  }
}

export function detectCountryCode() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored && BY_CODE[stored]) return stored;
  } catch {
    // ignore
  }
  const language = (typeof navigator !== "undefined" && navigator.language) || "";
  const region = language.split("-")[1]?.toUpperCase();
  if (region && BY_CODE[region]) return region;
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && TZ_COUNTRY[tz]) return TZ_COUNTRY[tz];
  } catch {
    // ignore
  }
  return "INTL";
}

export function getCountry(code) {
  return BY_CODE[code] ?? BY_CODE.INTL;
}

// Lines that match the reason first, then the country's remaining lines so
// the card still offers something useful in countries with a small dataset.
export function getResourceLines(countryCode, reason) {
  const country = getCountry(countryCode);
  const wanted = REASON_TOPICS[reason] ?? [];
  if (wanted.length === 0) return [];
  const matched = country.lines.filter((line) => line.topics.some((t) => wanted.includes(t)));
  if (matched.length >= 2) return matched.slice(0, 3);
  const seen = new Set(matched.map((line) => line.number));
  const extra = country.lines.filter((line) => !seen.has(line.number));
  return [...matched, ...extra].slice(0, 3);
}

// Country for a view row. Broader than detectCountryCode (which only returns a
// curated resource country): a two-letter locale region is preferred, with the
// timezone map as a fallback. Null means "unknown" and is still counted.
export function detectViewCountry() {
  const language = (typeof navigator !== "undefined" && navigator.language) || "";
  const region = language.split("-")[1]?.toUpperCase();
  if (region && /^[A-Z]{2}$/.test(region)) return region;
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && TZ_COUNTRY[tz]) return TZ_COUNTRY[tz];
  } catch {
    // ignore
  }
  return null;
}

export function countryName(code) {
  if (!code || code === "UNKNOWN") return "Unknown";
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}
