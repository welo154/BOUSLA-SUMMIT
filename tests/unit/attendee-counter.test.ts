import { describe, expect, it } from "vitest";
import { OFFLINE_ATTENDEES, attendeeCount, remainingAfterOffline, seatsTaken } from "@/lib/attendee-counter";

describe("attendee counter", () => {
  it("starts at the 450 people confirmed offline", () => {
    expect(OFFLINE_ATTENDEES).toBe(450);
    expect(attendeeCount(0)).toBe(450);
  });

  it("adds every seat booked online", () => {
    expect(attendeeCount(1)).toBe(451);
    expect(attendeeCount(37)).toBe(487);
  });

  it("counts the same seats that use up capacity", () => {
    expect(seatsTaken({ active: 10, checked_in: 3, pending_payment: 4 })).toBe(17);
    expect(seatsTaken({ active: 5 })).toBe(5);
  });

  it("never goes below the starting number on bad input", () => {
    expect(attendeeCount(-5)).toBe(450);
    expect(attendeeCount(Number.NaN)).toBe(450);
    expect(seatsTaken({ active: -2, checked_in: Number.NaN })).toBe(0);
  });

  it("counts the offline attendees against the seats left", () => {
    expect(remainingAfterOffline(1000)).toBe(550);
    expect(remainingAfterOffline(998)).toBe(548);
    expect(remainingAfterOffline(300)).toBe(0);
  });
});
