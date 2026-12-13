import { describe, expect, it } from "vitest";
import type { VideoProject } from "@finch-studio/core";
import {
  addReviewComment,
  buildShareReviewUrl,
  deleteReviewComment,
  disableShareLink,
  enableShareLink,
  formatTimestampMs,
  getProjectReview,
  parseShareReviewToken,
  toggleResolveReviewComment,
} from "../shareReview";

function makeProject(name = "Demo"): VideoProject {
  return {
    id: "p1",
    name,
    scenes: [],
  };
}

describe("shareReview (#35)", () => {
  it("enables and disables a shareable review link without requiring an account", () => {
    const p0 = makeProject("Demo");
    const p1 = enableShareLink(p0);
    const rev1 = getProjectReview(p1);
    expect(rev1.share?.enabled).toBe(true);
    expect(rev1.share?.token).toBeTruthy();

    const url = buildShareReviewUrl("https://studio.finchlearn.com/", rev1.share!.token);
    expect(url).toBe(`https://studio.finchlearn.com/?review=${rev1.share!.token}`);
    expect(parseShareReviewToken(`?review=${rev1.share!.token}`)).toBe(rev1.share!.token);

    const p2 = disableShareLink(p1);
    expect(getProjectReview(p2).share?.enabled).toBe(false);
    expect(getProjectReview(p2).share?.token).toBe(rev1.share?.token);
  });

  it("adds, sorts, resolves, and deletes timestamped comments", () => {
    let p = makeProject("Demo");
    p = addReviewComment(p, { timeMs: 5200, body: "Second note" });
    p = addReviewComment(p, { timeMs: 1200, authorName: "Alex", body: "First note" });

    const comments = getProjectReview(p).comments ?? [];
    expect(comments).toHaveLength(2);
    expect(comments[0].body).toBe("First note");
    expect(comments[0].authorName).toBe("Alex");
    expect(comments[1].authorName).toBe("Reviewer");

    p = toggleResolveReviewComment(p, comments[0].id);
    expect(getProjectReview(p).comments?.[0].resolved).toBe(true);

    p = deleteReviewComment(p, comments[0].id);
    expect(getProjectReview(p).comments).toHaveLength(1);
  });

  it("formats timestamps as mm:ss", () => {
    expect(formatTimestampMs(0)).toBe("00:00");
    expect(formatTimestampMs(65000)).toBe("01:05");
  });
});
