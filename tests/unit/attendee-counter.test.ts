import { describe, expect, it } from "vitest";
import { OFFLINE_ATTENDEES, attendeeCount, remainingAfterOffline, seatsTaken, workshopSeats } from "@/lib/attendee-counter";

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

describe("workshop seat counter", () => {
  it("reserved and left always add up to the capacity", () => {
    expect(workshopSeats(40, 300, 0)).toEqual({ reserved: 40, remaining: 260, capacity: 300 });
    expect(workshopSeats(40, 300, 100)).toEqual({ reserved: 140, remaining: 160, capacity: 300 });
  });

  it("stops at the capacity", () => {
    expect(workshopSeats(290, 300, 100)).toEqual({ reserved: 300, remaining: 0, capacity: 300 });
  });

  it("has nothing to show without a capacity or a count", () => {
    expect(workshopSeats(5, 0, 0)).toBeNull();
    expect(workshopSeats(Number.NaN, 300, 0)).toBeNull();
  });

  it("takes offline reservations off the seats the booking form offers", () => {
    expect(remainingAfterOffline(300, 100)).toBe(200);
    expect(remainingAfterOffline(50, 100)).toBe(0);
  });
});
