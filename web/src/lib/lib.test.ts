import { describe, expect, it } from "vitest";
import { totpAt } from "./totp";
import { decodeQr, encodeQr } from "./qrpayload";
import { normalizeNg, prettyNg } from "./phone";
import { signinLink } from "./signinMessage";

// RFC 6238 Appendix B, SHA1 seed "12345678901234567890" — last 6 digits of the 8-digit vectors.
const seed = new TextEncoder().encode("12345678901234567890");
const vectors: [number, string][] = [
  [59, "287082"], [1111111109, "081804"], [1111111111, "050471"],
  [1234567890, "005924"], [2000000000, "279037"], [20000000000, "353130"],
];

describe("totp", () => {
  it.each(vectors)("t=%i → %s", async (t, want) => {
    expect(await totpAt(seed, Math.floor(t / 30))).toBe(want);
  });
});

describe("qr payload", () => {
  const a = "6f1c7a0e-0d0b-4a4e-9a4b-1c2d3e4f5a6b", c = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
  it("round-trips", () => expect(decodeQr(encodeQr({ a, c, k: "012345" }))).toEqual({ a, c, k: "012345" }));
  it("rejects junk", () => {
    expect(decodeQr("hello")).toBeNull();
    expect(decodeQr(`LSC1:${a}:${c}:12345`)).toBeNull();
    expect(decodeQr(`LSC1:not-a-uuid:${c}:123456`)).toBeNull();
  });
});

describe("phone", () => {
  it.each([
    ["08031234567", "2348031234567"], ["+234 803 123 4567", "2348031234567"],
    ["8031234567", "2348031234567"], ["002348031234567", "2348031234567"],
    ["0803123456", null], ["2346031234567", null], ["", null],
  ])("%s → %s", (i, o) => expect(normalizeNg(i)).toBe(o));
  it("pretty", () => expect(prettyNg("2348031234567")).toBe("0803 123 4567"));
});

import { mmss } from "./hold";
import { verseMessage } from "./verse";
describe("verse pickup", () => {
  it("formats the hold countdown", () => {
    expect(mmss(120)).toBe("2:00");
    expect(mmss(65)).toBe("1:05");
    expect(mmss(0)).toBe("0:00");
  });
  it("builds the WhatsApp verse message", () => {
    const m = verseMessage({ full_name: "Grace Okafor", ref: "Psalms 23:1", body: "The LORD is my shepherd; I shall not want." }, "Tobi");
    expect(m).toContain("Hello Grace");
    expect(m).toContain("collect Tobi");
    expect(m).toContain("*Psalms 23:1*");
  });
});

import { greeting, shortName } from "./greeting";
describe("greeting", () => {
  const noon = new Date("2026-12-12T13:00:00Z"); // 14:00 Lagos
  it("parents by child", () => {
    expect(greeting({ role: "parent", fullName: "Ada Obaoye", relationship: "Mother", childName: "Darasimi Obaoye", now: noon })).toBe("Good afternoon, Mummy Darasimi Obaoye");
    expect(greeting({ role: "parent", fullName: "Samuel Obaoye", relationship: "Father", childName: "Darasimi", now: noon })).toBe("Good afternoon, Daddy Darasimi");
    expect(greeting({ role: "parent", fullName: "Kemi Ade", relationship: "Guardian", childName: "Tolu", now: noon })).toBe("Good afternoon, Kemi");
  });
  it("staff roles", () => {
    expect(greeting({ role: "csl", fullName: "Aunty Blessing", now: noon })).toBe("Good afternoon, Aunty Blessing");
    expect(greeting({ role: "csl", fullName: "Grace Johnson", now: noon })).toBe("Good afternoon, CSL Grace");
    expect(greeting({ role: "admin", fullName: "Samuel Obaoye", now: new Date("2026-12-12T07:00:00Z") })).toBe("Good morning, Admin Samuel");
    expect(shortName("Aunty Blessing Okoro")).toBe("Aunty Blessing");
  });
});

import { baby, babyFirst } from "./names";
describe("baby names", () => {
  it("prefixes once", () => {
    expect(baby("Darasimi Obaoye")).toBe("Baby Darasimi Obaoye");
    expect(baby("Baby Tolu")).toBe("Baby Tolu");
    expect(babyFirst("Darasimi Obaoye")).toBe("Baby Darasimi");
  });
});

import { ageAt, bigUnlocked, statusOf, type Milestone } from "./milestones";
describe("milestones", () => {
  const m = (o: Partial<Milestone>) => ({ id: "x", child_id: "c", code: "walks", label: null, close_at: null, close_by: null, seen_on: null, seen_where: null, seen_by: null, created_at: "", updated_at: "", ...o }) as Milestone;
  it("age at date", () => {
    expect(ageAt("2025-03-15", "2026-02-14")).toBe("at 10 months");
    expect(ageAt("2025-03-15", "2026-03-15")).toBe("at 12 months");
    expect(ageAt("2024-01-01", "2026-04-02")).toBe("at 2 yr 3 mo");
    expect(ageAt("2026-01-01", "2025-12-01")).toBe("");
  });
  it("status", () => {
    expect(statusOf(undefined)).toBe("none");
    expect(statusOf(m({ close_at: "2026-12-01T10:00:00Z" }))).toBe("close");
    expect(statusOf(m({ close_at: "2026-12-01T10:00:00Z", seen_on: "2026-12-05", seen_where: "home" }))).toBe("seen");
  });
  it("big firsts unlock for staff after 7 days", () => {
    const now = Date.parse("2026-12-12T10:00:00Z");
    expect(bigUnlocked(undefined, now)).toBe(false);
    expect(bigUnlocked(m({ close_at: "2026-12-06T10:00:00Z" }), now)).toBe(false);
    expect(bigUnlocked(m({ close_at: "2026-12-05T10:00:00Z" }), now)).toBe(true);
  });
});

import { note, niceName } from "./display";
describe("display", () => {
  it("treats none-like allergy text as no alert", () => {
    for (const t of ["None", "NONE", " nil ", "N/A", "n/a", "no", "-", "", null]) expect(note(t)).toBeNull();
    expect(note("Peanuts")).toBe("Peanuts");
    expect(note("None known, but eczema")).toBe("None known, but eczema");
  });
  it("tames all-caps names only", () => {
    expect(niceName("OBAOYE DARASIMI MENORAH")).toBe("Obaoye Darasimi Menorah");
    expect(niceName("THE OBAOYEs")).toBe("The Obaoyes");
    expect(niceName("Darasimi Obaoye")).toBe("Darasimi Obaoye");
    expect(niceName("Aunty Blessing")).toBe("Aunty Blessing");
  });
});

import { actsAsCsl, displayRole } from "./types";
describe("admin holding the CSL post", () => {
  it("admins get CSL powers; only the holder gets the CSL title", () => {
    expect(actsAsCsl({ role: "admin", holds_csl: true })).toBe(true);
    expect(actsAsCsl({ role: "admin" })).toBe(true);
    expect(actsAsCsl({ role: "staff" })).toBe(false);
    expect(actsAsCsl({ role: "deputy_csl" })).toBe(true);
    expect(actsAsCsl({ role: "staff", holds_csl: true })).toBe(false);
    expect(displayRole({ role: "admin", holds_csl: true })).toBe("csl");
    expect(displayRole({ role: "admin" })).toBe("admin");
  });
});

describe("sign-in WhatsApp message", () => {
  const text = (to: "parent" | "staff") => new URL(signinLink("2348030000000", "482913", to)).searchParams.get("text");
  it("sends staff to the staff link and parents to the parent link", () => {
    expect(text("staff")).toContain("Open https://lsc-creche.vercel.app/staff and");
    expect(text("parent")).toContain("Open https://lsc-creche.vercel.app and");
  });
});
