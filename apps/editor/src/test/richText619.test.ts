/**
 * Issue #619: imported project text must not run active HTML in Studio.
 * The sanitizer is the rendering and storage boundary for text object
 * content, and import validation rejects malformed project documents.
 */
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  richTextToPlainText,
  sanitizeProjectText,
  sanitizeRichText,
  validateImportedProject,
} from "../richText.js";
import { useStudioStore } from "../store.js";

describe("sanitizeRichText (issue #619)", () => {
  it("drops active elements with their contents", () => {
    const out = sanitizeRichText(
      '<p>Hi</p><script>alert(1)</script><style>body{display:none}</style>' +
        '<iframe srcdoc="<script>alert(2)</script>"></iframe>' +
        '<svg onload="alert(3)"><circle /></svg>' +
        '<math><mi//xlink:href="data:x,<script>alert(4)</script>">' +
        '<form><button formaction="javascript:alert(5)">go</button></form>',
    );
    expect(out).toBe("<p>Hi</p>");
  });

  it("strips event handlers and unknown attributes from allowed tags", () => {
    const out = sanitizeRichText(
      '<p onclick="alert(1)" id="x" class="y">Hello</p>' +
        '<img src="x" onerror="alert(2)">' +
        '<span onmouseover="alert(3)">there</span>',
    );
    expect(out).toBe("<p>Hello</p><span>there</span>");
    expect(out).not.toContain("onerror");
    expect(out).not.toContain("onclick");
  });

  it("rejects script and data URLs in links, keeps web links", () => {
    expect(sanitizeRichText('<a href="javascript:alert(1)">x</a>')).toBe("<a>x</a>");
    expect(sanitizeRichText('<a href="JaVaScRiPt:alert(1)">x</a>')).toBe("<a>x</a>");
    expect(sanitizeRichText('<a href="&#106;avascript:alert(1)">x</a>')).toBe("<a>x</a>");
    expect(sanitizeRichText('<a href="java\tscript:alert(1)">x</a>')).toBe("<a>x</a>");
    expect(sanitizeRichText('<a href="data:text/html,<script>alert(1)</script>">x</a>')).toBe(
      "<a>x</a>",
    );
    expect(sanitizeRichText('<a href="https://example.com/a?b=1&c=2">x</a>')).toContain(
      'href="https://example.com/a?b=1&amp;c=2"',
    );
  });

  it("keeps only allowlisted style properties with safe values", () => {
    const out = sanitizeRichText(
      '<p style="color: #595959; font-size: 8px; position: fixed; ' +
        'background-image: url(javascript:alert(1)); width: expression(alert(2))">Hi</p>',
    );
    expect(out).toBe('<p style="color: #595959; font-size: 8px">Hi</p>');
  });

  it("preserves legitimate rich text formatting", () => {
    const html =
      "<h1>Your title here</h1><p>Read <strong>the signs</strong> and " +
      "<em>stay calm</em>.</p><ul><li>One</li><li>Two</li></ul>" +
      '<p><span style="color:#2563eb">Blue</span><br>next line</p>';
    const out = sanitizeRichText(html);
    expect(out).toContain("<h1>Your title here</h1>");
    expect(out).toContain("<strong>the signs</strong>");
    expect(out).toContain("<em>stay calm</em>");
    expect(out).toContain("<li>One</li><li>Two</li>");
    expect(out).toContain('<span style="color: #2563eb">Blue</span><br>next line');
  });

  it("escapes text that only looks like markup, including entities", () => {
    expect(sanitizeRichText("1 < 2 & 3 > 2")).toBe("1 &lt; 2 &amp; 3 &gt; 2");
    expect(sanitizeRichText("&lt;img src=x onerror=alert(1)&gt;")).toBe(
      "&lt;img src=x onerror=alert(1)&gt;",
    );
    expect(sanitizeRichText("&#60;script&#62;alert(1)")).toBe(
      "&lt;script&gt;alert(1)",
    );
  });

  it("repairs unclosed and misnested allowed tags", () => {
    expect(sanitizeRichText("<p><strong>bold")).toBe("<p><strong>bold</strong></p>");
    expect(sanitizeRichText("<strong><em>x</strong>y</em>")).toBe(
      "<strong><em>x</em></strong>y",
    );
  });

  it("returns empty string for non-string content", () => {
    expect(sanitizeRichText(undefined)).toBe("");
    expect(sanitizeRichText(null)).toBe("");
    expect(sanitizeRichText(42)).toBe("");
    expect(sanitizeRichText({ toString: () => "<script>alert(1)</script>" })).toBe("");
  });
});

describe("richTextToPlainText (issue #619)", () => {
  it("extracts text without ever building active DOM", () => {
    expect(
      richTextToPlainText('<p>Hello <strong>world</strong></p><img src=x onerror="alert(1)">'),
    ).toBe("Hello world");
    expect(richTextToPlainText("<script>alert(1)</script>Visible")).toBe("Visible");
  });
});

describe("validateImportedProject (issue #619)", () => {
  const projectWith = (content: unknown) => ({
    id: "p1",
    name: "Shared project",
    scenes: [
      {
        id: "s1",
        name: "Scene 1",
        objects: [{ id: "t1", type: "text", content }],
      },
    ],
  });

  it("stores only supported markup from an imported project", () => {
    const imported = validateImportedProject<ReturnType<typeof projectWith>>(
      projectWith('<p onclick="alert(1)">Hi</p><script>alert(2)</script>'),
    );
    expect(imported?.scenes[0].objects[0].content).toBe("<p>Hi</p>");
  });

  it("rejects documents that are not a safe project shape", () => {
    expect(validateImportedProject(null)).toBeNull();
    expect(validateImportedProject({ scenes: "nope" })).toBeNull();
    expect(validateImportedProject({ scenes: [] })).toBeNull();
    expect(validateImportedProject({ scenes: [{ id: "s1" }] })).toBeNull();
    expect(
      validateImportedProject({ scenes: [{ id: "s1", objects: ["nope"] }] }),
    ).toBeNull();
    expect(
      validateImportedProject({
        scenes: [{ id: "s1", objects: [{ type: "text", content: "<p>x</p>" }] }],
      }),
    ).toBeNull();
    expect(validateImportedProject(projectWith(42))).toBeNull();
    expect(validateImportedProject(projectWith({ html: "<p>x</p>" }))).toBeNull();
  });

  it("keeps a legitimate imported project intact", () => {
    const project = projectWith("<h1>Welcome</h1><p>Edit this text</p>");
    expect(validateImportedProject(project)).toEqual(project);
  });
});

describe("project text sanitization in the store (issue #619)", () => {
  it("loadProject stores only supported markup, so reopening is safe", () => {
    const state = useStudioStore.getState();
    const project = JSON.parse(JSON.stringify(state.project)) as typeof state.project;
    project.scenes[0].objects = [
      {
        id: "evil-text",
        type: "text",
        content: '<p>Hi</p><img src=x onerror="alert(1)">',
      } as never,
    ];
    state.loadProject(project);
    const stored = useStudioStore.getState().project.scenes[0].objects[0] as {
      content?: string;
    };
    expect(stored.content).toBe("<p>Hi</p>");
    const persisted = localStorage.getItem("ocf.video-studio.project.v1") ?? "";
    expect(persisted).not.toContain("onerror");
  });

  it("sanitizeProjectText preserves identity when nothing changes", () => {
    const project = {
      scenes: [
        { id: "s1", objects: [{ id: "t1", type: "text", content: "<p>Fine</p>" }] },
      ],
    };
    expect(sanitizeProjectText(project)).toBe(project);
  });
});
