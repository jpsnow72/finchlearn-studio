import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "../accessibility";

/**
 * Contrast pins for the workspace shell surfaces (issues #159, #170,
 * #177, updated for the Studio design language in #530).
 *
 * The shell page sits on the Studio stage (#090b0e) and project cards
 * are frosted glass panels (#14171d with a 16px blur), so card text
 * binds to the dark theme text token, which passes AA on glass where
 * it failed on the old white card. jsdom has no cascade for external
 * stylesheets, so these pins read the shipped stylesheet, resolve the
 * theme tokens the rules actually bind, and lock every shell text seat
 * at WCAG AA (>= 4.5:1) against the background it really sits on.
 */
const CSS = readFileSync(
  fileURLToPath(new URL("../studio.css", import.meta.url)),
  "utf8",
);

function rootVar(name: string): string {
  const m = CSS.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{3,6})\\s*;`));
  expect(m, `--${name} token`).not.toBeNull();
  return m![1];
}

function ruleBody(selector: string): string {
  const start = CSS.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThan(-1);
  return CSS.slice(start, CSS.indexOf("}", start));
}

function resolveValue(value: string): string {
  const varMatch = value.trim().match(/^var\(--([a-z0-9-]+)\)$/i);
  return varMatch ? rootVar(varMatch[1]) : value.trim();
}

function resolveColor(rule: string): string {
  const m = rule.match(/color:\s*([^;]+);/);
  expect(m, "color declaration").not.toBeNull();
  return resolveValue(m![1]);
}

function backgroundOf(rule: string): string {
  const m = rule.match(/background:\s*([^;]+);/);
  expect(m, "background declaration").not.toBeNull();
  return resolveValue(m![1]);
}

describe("workspace shell card contrast", () => {
  it("paints the shell page on the Studio stage token", () => {
    expect(rootVar("studio-stage").toLowerCase()).toBe("#090b0e");
    expect(ruleBody(".shell")).toContain("background: var(--studio-stage)");
  });

  it("binds shell-card text to a token that passes AA on the glass card", () => {
    const card = ruleBody(".shell-card");
    const bg = backgroundOf(card);
    expect(bg.toLowerCase()).toBe("#14171d");
    const ratio = contrastRatio(resolveColor(card), bg);
    expect(ratio).not.toBeNull();
    expect(ratio!).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps the glass card frosted with the Studio border token", () => {
    const card = ruleBody(".shell-card");
    expect(card).toContain("backdrop-filter: blur(16px)");
    expect(card).toContain("border: 1px solid var(--studio-line)");
    expect(rootVar("studio-line").toLowerCase()).toBe("#2b303a");
  });

  it("does not resurrect the old white card surface", () => {
    // --text on the white card was the original 1.2:1 failure.
    expect(contrastRatio(rootVar("text"), "#ffffff")!).toBeLessThan(4.5);
    expect(backgroundOf(ruleBody(".shell-card")).toLowerCase()).not.toBe("#fff");
  });

  it("keeps the muted note inside a card passing AA on glass", () => {
    const inner = ruleBody(".shell-card .shell-empty");
    const ratio = contrastRatio(resolveColor(inner), "#14171d");
    expect(ratio!).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps page level shell-empty text passing AA on the stage", () => {
    const page = ruleBody(".shell-empty");
    const ratio = contrastRatio(resolveColor(page), rootVar("studio-stage"));
    expect(ratio!).toBeGreaterThanOrEqual(4.5);
  });

  it("paints primary shell actions in the lavender primary pair", () => {
    for (const selector of [".shell-cta", ".shell-card button"]) {
      const rule = ruleBody(selector);
      expect(backgroundOf(rule).toLowerCase()).toBe("#b7abff");
      const ratio = contrastRatio(resolveColor(rule), backgroundOf(rule));
      expect(ratio!).toBeGreaterThanOrEqual(4.5);
    }
    expect(rootVar("studio-on-primary").toLowerCase()).toBe("#1b1333");
  });

  it("paints the secondary shell action as the deep plum pill", () => {
    const rule = ruleBody(".shell-cta.secondary");
    expect(backgroundOf(rule).toLowerCase()).toBe("#2d263f");
    expect(rule).toContain("border-color: var(--studio-pill-line)");
    expect(rootVar("studio-pill-line").toLowerCase()).toBe("#7e6ba4");
    const ratio = contrastRatio(resolveColor(rule), backgroundOf(rule));
    expect(ratio!).toBeGreaterThanOrEqual(4.5);
  });

  it("differentiates the card Delete action from the lavender primary (#634)", () => {
    const del = ruleBody(".shell-card button.shell-card-delete");
    // Subordinate: no fill at all, so it can never read as the solid
    // lavender primary the Open button carries.
    expect(backgroundOf(del)).toBe("transparent");
    expect(del).not.toContain("var(--studio-primary)");
    // Destructive: danger token text on the glass card, past AA.
    expect(rootVar("danger").toLowerCase()).toBe("#ef7d72");
    const ratio = contrastRatio(resolveColor(del), "#14171d");
    expect(ratio!).toBeGreaterThanOrEqual(4.5);
    // And it must not collapse back to the primary pair.
    const primary = ruleBody(".shell-card button");
    expect(resolveColor(del).toLowerCase()).not.toBe(
      resolveColor(primary).toLowerCase(),
    );
  });

  it("paints the cloud badge in the emerald pass pair", () => {
    const rule = ruleBody(".shell-badge");
    expect(backgroundOf(rule).toLowerCase()).toBe("#133129");
    const ratio = contrastRatio(resolveColor(rule), backgroundOf(rule));
    expect(ratio!).toBeGreaterThanOrEqual(4.5);
  });
});

describe("shell CTA link treatment (#637 residual)", () => {
  it("shell CTAs never render the UA anchor underline at rest", () => {
    // The hub FinchVideo Advanced entry and the landing Sign in entry are
    // anchors styled as buttons via .shell-cta; without an explicit reset
    // the browser default underline shows at rest (#637 residual, Dec 24).
    expect(ruleBody(".shell-cta")).toContain("text-decoration: none");
  });

  it("shell CTA anchors underline on hover only, like the other link-buttons", () => {
    expect(ruleBody("a.shell-cta:hover")).toContain("text-decoration: underline");
  });
});
