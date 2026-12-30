import { describe, expect, it } from "vitest";
import { parseCsv, toCsv } from "../shared/csv.ts";
import { addMonths, dueState, localDate } from "../shared/dates.ts";

describe("dates", () => {
  it.each([["2026-01-31", 1, "2026-02-28"], ["2028-01-31", 1, "2028-02-29"], ["2026-12-30", 24, "2028-12-30"], ["2026-11-15", 3, "2027-02-15"], ["2024-02-29", 12, "2025-02-28"]])(
    "%s plus %i months is %s", (date, months, expected) => expect(addMonths(date, months)).toBe(expected));
  it("tells overdue, soon and ok apart at the edges", () => {
    expect(["2026-12-29", "2026-12-30", "2027-01-29", "2027-01-30"].map((d) => dueState(d, "2026-12-30"))).toEqual(["overdue", "soon", "soon", "ok"]);
  });
  it("uses the clinic's calendar day", () => expect(localDate(Date.parse("2026-12-30T23:30:00Z"), "Europe/Berlin")).toBe("2026-12-31"));
});

describe("CSV", () => {
  it("survives a round trip with awkward text", () => {
    const rows = [["a", "b"], ['say "hi"; ok', "two\nlines"], ["ümlaut", "x,y"]];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });
  it("reads commas, tabs and semicolons", () => {
    for (const s of [",", ";", "\t"]) expect(parseCsv(`a${s}b\r\n1${s}2\n\n`)).toEqual([["a", "b"], ["1", "2"]]);
  });
  it("stops spreadsheet formulas", () => expect(toCsv([["=1+1", "@x", -5]])).toContain("'=1+1;'@x;-5"));
  it("rejects an unclosed quote", () => expect(() => parseCsv('a,b\n"1,2')).toThrow(/never closed/));
});
