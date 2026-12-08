import { addDaysYmd, weekdayOfYmd } from "../lib/time.js";

const WEEKDAYS: [RegExp, number][] = [
  [/^sun(day)?$/, 0],
  [/^mon(day)?$/, 1],
  [/^tue(s|sday)?$/, 2],
  [/^wed(s|nesday)?$/, 3],
  [/^thu(r|rs|rsday)?$/, 4],
  [/^fri(day)?$/, 5],
  [/^sat(urday)?$/, 6],
];

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const NUMBER_WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };

export interface DateMatch {
  ymd: string;
  /** The matched text, so callers can remove it before matching tasks. */
  text: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

function weekdayIndex(word: string): number | null {
  for (const [re, idx] of WEEKDAYS) if (re.test(word)) return idx;
  return null;
}

function monthDay(today: string, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const year = Number(today.slice(0, 4));
  let ymd = `${year}-${pad(month)}-${pad(day)}`;
  if (ymd < today) ymd = `${year + 1}-${pad(month)}-${pad(day)}`;
  return ymd;
}

export interface TimeMatch {
  /** "HH:MM" wall-clock time, or null when the phrase is relative ("in 2 hours"). */
  hhmm: string | null;
  /** Minutes from now, for relative phrases. */
  inMinutes: number | null;
  text: string;
}

/** Finds a time of day ("11:00", "11am", "3:30 pm", "noon") or a relative time ("in 2 hours", "in 30 min"). */
export function parseTimePhrase(input: string): TimeMatch | null {
  const text = input.toLowerCase();
  let m: RegExpMatchArray | null;
  if ((m = text.match(/\bin (\d+|an?|one|two|three|four|five|six) (hours?|hrs?|h|minutes?|mins?|m)\b/))) {
    const n = NUMBER_WORDS[m[1]!] ?? Number(m[1]);
    const minutes = m[2]!.startsWith("h") ? n * 60 : n;
    return { hhmm: null, inMinutes: minutes, text: m[0] };
  }
  if ((m = text.match(/\b(noon|midday)\b/))) return { hhmm: "12:00", inMinutes: null, text: m[0] };
  if ((m = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/))) {
    let h = Number(m[1]);
    const min = Number(m[2] ?? "0");
    const pm = m[3]!.startsWith("p");
    if (h === 12) h = pm ? 12 : 0;
    else if (pm) h += 12;
    if (h > 23 || min > 59) return null;
    return { hhmm: `${pad(h)}:${pad(min)}`, inMinutes: null, text: m[0] };
  }
  if ((m = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/))) {
    return { hhmm: `${pad(Number(m[1]))}:${m[2]}`, inMinutes: null, text: m[0] };
  }
  return null;
}

/**
 * Finds the first date phrase in a message, relative to `today` (YYYY-MM-DD in the user's timezone).
 * Handles: ISO dates, today/tomorrow, weekday names ("Thursday", "next Fri"), "next week",
 * "end of week", "in 3 days", "10 Dec", "Dec 10th".
 */
export function parseDatePhrase(input: string, today: string): DateMatch | null {
  const text = input.toLowerCase();
  let m: RegExpMatchArray | null;

  if ((m = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/))) {
    return { ymd: `${m[1]}-${m[2]}-${m[3]}`, text: m[0] };
  }
  if ((m = text.match(/\b(?:the )?day after tomorrow\b/))) return { ymd: addDaysYmd(today, 2), text: m[0] };
  if ((m = text.match(/\b(?:tomorrow|tmrw|tmr)\b/))) return { ymd: addDaysYmd(today, 1), text: m[0] };
  if ((m = text.match(/\b(?:today|tonight|eod|end of (?:the )?day)\b/))) return { ymd: today, text: m[0] };
  if ((m = text.match(/\bnext week\b/))) {
    const wd = weekdayOfYmd(today);
    const toMonday = ((8 - wd) % 7) || 7;
    return { ymd: addDaysYmd(today, toMonday), text: m[0] };
  }
  if ((m = text.match(/\b(?:end of (?:the |this )?week|eow)\b/))) {
    const wd = weekdayOfYmd(today);
    const toFriday = (5 - wd + 7) % 7;
    return { ymd: addDaysYmd(today, toFriday), text: m[0] };
  }
  if ((m = text.match(/\bin (\d+|an?|one|two|three|four|five|six|seven) (day|days|week|weeks)\b/))) {
    const n = NUMBER_WORDS[m[1]!] ?? Number(m[1]);
    const days = m[2]!.startsWith("week") ? n * 7 : n;
    return { ymd: addDaysYmd(today, days), text: m[0] };
  }
  if ((m = text.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/))) {
    const ymd = monthDay(today, MONTHS.indexOf(m[2]!.slice(0, 3)) + 1, Number(m[1]));
    if (ymd) return { ymd, text: m[0] };
  }
  if ((m = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?\b/))) {
    const ymd = monthDay(today, MONTHS.indexOf(m[1]!.slice(0, 3)) + 1, Number(m[2]));
    if (ymd) return { ymd, text: m[0] };
  }
  const weekdayRe =
    /\b(?:(next|this|on|coming)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tues|tue|weds|wed|thurs|thur|thu|fri|sat)\b/;
  if ((m = text.match(weekdayRe))) {
    const target = weekdayIndex(m[2]!);
    if (target !== null) {
      const wd = weekdayOfYmd(today);
      const diff = (target - wd + 7) % 7 || 7;
      return { ymd: addDaysYmd(today, diff), text: m[0] };
    }
  }
  return null;
}
