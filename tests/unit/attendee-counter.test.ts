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
  it("starts at 518 reserved and 982 left of 1,500", () => {
    expect(workshopSeats(0, 1000)).toEqual({ reserved: 518, remaining: 982, capacity: 1500 });
  });

  it("moves one seat from left to reserved per website booking", () => {
    expect(workshopSeats(1, 999)).toEqual({ reserved: 519, remaining: 981, capacity: 1500 });
  });

  it("shows the same numbers once the saved capacity is raised to 1,500", () => {
    expect(workshopSeats(10, 1490)).toEqual({ reserved: 528, remaining: 972, capacity: 1500 });
  });

  it("never offers more than the website may still sell, or goes below zero", () => {
    expect(workshopSeats(100, 200)).toEqual({ reserved: 618, remaining: 200, capacity: 818 });
    expect(workshopSeats(982, 18)?.remaining).toBe(0);
    expect(workshopSeats(990, 10)?.remaining).toBe(0);
  });

  it("has nothing to show without usable numbers", () => {
    expect(workshopSeats(Number.NaN, 300)).toBeNull();
    expect(workshopSeats(5, Number.NaN)).toBeNull();
  });
});
