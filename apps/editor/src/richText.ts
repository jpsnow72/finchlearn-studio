/**
 * Rich-text sanitization for Studio text objects (issue #619).
 *
 * Text object `content` is HTML authored in the properties panel, but it
 * also arrives inside imported, cloud, snapshot, and locally stored
 * project JSON, so it is untrusted at every boundary. The stage renders
 * it as HTML, therefore this module rebuilds it from a strict allowlist
 * before it is stored or rendered:
 *
 * - Only simple formatting tags survive (paragraphs, headings, emphasis,
 *   lists, spans, line breaks, and links to http, https, or mailto).
 * - The only attributes kept are a validated `style` (a small set of
 *   presentation properties with strictly shaped values), a validated
 *   link `href`, and `dir`. Event handlers, ids, classes, and every
 *   other attribute are dropped.
 * - Active or embedding elements (script, style, iframe, svg, math,
 *   form, object, and similar) are dropped with their contents. Other
 *   unknown tags are unwrapped so their text still shows.
 * - Text is entity-decoded and then re-escaped, so nothing the parser
 *   treated as text can be reinterpreted as markup by the browser.
 *
 * The output is assembled only from allowlisted tag names, validated
 * attribute values, and escaped text, which keeps it safe regardless of
 * parser quirks in the input. No DOM is needed, so the same code runs
 * in the store, the renderer, and node-based tests.
 */

const ALLOWED_TAGS = new Set([
  "p",
  "div",
  "span",
  "br",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "sub",
  "sup",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "blockquote",
  "a",
]);

/** Elements removed together with everything inside them. */
const DROP_CONTENT_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "form",
  "textarea",
  "title",
  "noscript",
  "template",
  "svg",
  "math",
  "video",
  "audio",
  "canvas",
  "select",
  "button",
  "head",
  "frame",
  "frameset",
  "applet",
  "base",
  "link",
  "meta",
]);

const BLOCK_TAGS = new Set([
  "p",
  "div",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "blockquote",
]);

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  copy: "\u00a9",
  reg: "\u00ae",
  trade: "\u2122",
  hellip: "\u2026",
  mdash: "\u2014",
  ndash: "\u2013",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201c",
  rdquo: "\u201d",
  laquo: "\u00ab",
  raquo: "\u00bb",
  deg: "\u00b0",
  middot: "\u00b7",
  bull: "\u2022",
  eacute: "\u00e9",
  egrave: "\u00e8",
  agrave: "\u00e0",
  ccedil: "\u00e7",
  ntilde: "\u00f1",
  ouml: "\u00f6",
  uuml: "\u00fc",
  auml: "\u00e4",
  szlig: "\u00df",
  Tab: "\t",
  NewLine: "\n",
};

/** Decode numeric and common named entities; leave unknown ones literal. */
export function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]+);?/g,
    (match, body: string) => {
      if (body.startsWith("#x") || body.startsWith("#X")) {
        return codePointToString(parseInt(body.slice(2), 16));
      }
      if (body.startsWith("#")) {
        return codePointToString(parseInt(body.slice(1), 10));
      }
      const named = NAMED_ENTITIES[body];
      // A named entity without its semicolon is only decoded for the
      // few names browsers also decode that way in text.
      if (named !== undefined && (match.endsWith(";") || body.length <= 4)) {
        return named;
      }
      return match;
    },
  );
}

function codePointToString(code: number): string {
  if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return "\ufffd";
  if (code >= 0xd800 && code <= 0xdfff) return "\ufffd";
  return String.fromCodePoint(code);
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtmlAttribute(text: string): string {
  return escapeHtmlText(text).replace(/"/g, "&quot;");
}

const COLOR_VALUE =
  /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{1,30}|rgba?\(\s*[0-9]{1,3}\s*,\s*[0-9]{1,3}\s*,\s*[0-9]{1,3}\s*(,\s*(0|1|0?\.[0-9]+)\s*)?\)|hsla?\(\s*[0-9]{1,3}(deg)?\s*,\s*[0-9]{1,3}%\s*,\s*[0-9]{1,3}%\s*(,\s*(0|1|0?\.[0-9]+)\s*)?\))$/;
const LENGTH_VALUE = /^[0-9]+(\.[0-9]+)?(px|pt|em|rem|%)$/;

const STYLE_VALIDATORS: Record<string, (value: string) => boolean> = {
  color: (v) => COLOR_VALUE.test(v),
  "background-color": (v) => COLOR_VALUE.test(v),
  "font-size": (v) =>
    LENGTH_VALUE.test(v) ||
    /^(xx-small|x-small|small|medium|large|x-large|xx-large|smaller|larger)$/.test(v),
  "font-weight": (v) => /^(normal|bold|bolder|lighter|[1-9]00)$/.test(v),
  "font-style": (v) => /^(normal|italic|oblique)$/.test(v),
  "text-decoration": (v) =>
    /^(none|underline|line-through|underline line-through|line-through underline)$/.test(v),
  "text-align": (v) => /^(left|right|center|justify|start|end)$/.test(v),
  "line-height": (v) => /^[0-9]+(\.[0-9]+)?$/.test(v) || LENGTH_VALUE.test(v),
  "font-family": (v) => /^[a-zA-Z0-9 ,\-'"]{1,120}$/.test(v),
};

/** Keep only allowlisted style declarations with strictly shaped values. */
function sanitizeStyle(raw: string): string {
  const kept: string[] = [];
  for (const declaration of decodeHtmlEntities(raw).split(";")) {
    const colon = declaration.indexOf(":");
    if (colon < 0) continue;
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration
      .slice(colon + 1)
      .trim()
      .replace(/\s*!important\s*$/i, "")
      .replace(/\s+/g, " ");
    const validate = STYLE_VALIDATORS[property];
    if (validate && validate(value)) kept.push(`${property}: ${value}`);
  }
  return kept.join("; ");
}

/** Only web and mail links survive; script and data URLs never do. */
function sanitizeHref(raw: string): string | null {
  const href = decodeHtmlEntities(raw).replace(/[\u0000-\u0020\u007f]/g, "");
  if (/^(https?:|mailto:)/i.test(href)) return href;
  if (href.startsWith("#")) return href;
  if (href.startsWith("/") && !href.startsWith("//")) return href;
  return null;
}

interface ParsedTag {
  name: string;
  closing: boolean;
  selfClosing: boolean;
  attrs: Map<string, string>;
  end: number;
}

/**
 * Parse a tag starting at `start` (which points at "<"), respecting
 * quoted attribute values. Returns null when the "<" does not begin a
 * well-formed tag, in which case it is treated as literal text.
 */
function parseTag(html: string, start: number): ParsedTag | null {
  let i = start + 1;
  let closing = false;
  if (html[i] === "/") {
    closing = true;
    i += 1;
  }
  while (i < html.length && /\s/.test(html[i])) i += 1;
  const nameMatch = /^[a-zA-Z][a-zA-Z0-9-]*/.exec(html.slice(i));
  if (!nameMatch) return null;
  const name = nameMatch[0].toLowerCase();
  i += nameMatch[0].length;

  const attrs = new Map<string, string>();
  let selfClosing = false;
  while (i < html.length) {
    while (i < html.length && /\s/.test(html[i])) i += 1;
    if (i >= html.length) return null;
    if (html[i] === ">") {
      return { name, closing, selfClosing, attrs, end: i + 1 };
    }
    if (html[i] === "/" && html[i + 1] === ">") {
      return { name, closing, selfClosing: true, attrs, end: i + 2 };
    }
    if (closing) {
      // Attributes on a closing tag are meaningless; skip to ">".
      const gt = html.indexOf(">", i);
      if (gt < 0) return null;
      return { name, closing, selfClosing, attrs, end: gt + 1 };
    }
    const attrMatch = /^[^\s"'<>/=]+/.exec(html.slice(i));
    if (!attrMatch) {
      // Stray character inside the tag; skip it and keep scanning.
      i += 1;
      continue;
    }
    const attrName = attrMatch[0].toLowerCase();
    i += attrMatch[0].length;
    while (i < html.length && /\s/.test(html[i])) i += 1;
    let attrValue = "";
    if (html[i] === "=") {
      i += 1;
      while (i < html.length && /\s/.test(html[i])) i += 1;
      const quote = html[i];
      if (quote === '"' || quote === "'") {
        const close = html.indexOf(quote, i + 1);
        if (close < 0) return null;
        attrValue = html.slice(i + 1, close);
        i = close + 1;
      } else {
        const valueMatch = /^[^\s"'<>=`]+/.exec(html.slice(i));
        if (valueMatch) {
          attrValue = valueMatch[0];
          i += valueMatch[0].length;
        }
      }
    }
    if (!attrs.has(attrName)) attrs.set(attrName, attrValue);
  }
  return null;
}

function renderAttributes(tag: ParsedTag): string {
  const parts: string[] = [];
  if (tag.name === "a") {
    const href = tag.attrs.get("href");
    const safeHref = href === undefined ? null : sanitizeHref(href);
    if (safeHref) {
      parts.push(`href="${escapeHtmlAttribute(safeHref)}"`);
      parts.push('rel="noopener noreferrer"');
    }
  }
  const dir = tag.attrs.get("dir")?.trim().toLowerCase();
  if (dir === "ltr" || dir === "rtl" || dir === "auto") {
    parts.push(`dir="${dir}"`);
  }
  const style = tag.attrs.get("style");
  if (style !== undefined) {
    const safeStyle = sanitizeStyle(style);
    if (safeStyle) parts.push(`style="${escapeHtmlAttribute(safeStyle)}"`);
  }
  return parts.length > 0 ? ` ${parts.join(" ")}` : "";
}

/**
 * Rebuild rich text from the allowlist. Non-string input becomes "".
 * Legitimate formatting (headings, paragraphs, emphasis, lists, inline
 * color and size, web links) is preserved.
 */
export function sanitizeRichText(html: unknown): string {
  if (typeof html !== "string" || html === "") return "";
  let out = "";
  const open: string[] = [];
  let dropDepth = 0;
  let i = 0;

  const closeThrough = (name: string) => {
    const index = open.lastIndexOf(name);
    if (index < 0) return;
    while (open.length > index) out += `</${open.pop()}>`;
  };

  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt < 0) {
      if (dropDepth === 0) out += escapeHtmlText(decodeHtmlEntities(html.slice(i)));
      break;
    }
    if (lt > i && dropDepth === 0) {
      out += escapeHtmlText(decodeHtmlEntities(html.slice(i, lt)));
    }
    // Comments, doctypes, processing instructions, and CDATA markers
    // never survive; their text is not shown either.
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      i = end < 0 ? html.length : end + 3;
      continue;
    }
    if (html.startsWith("<![CDATA[", lt)) {
      const end = html.indexOf("]]>", lt + 9);
      const text = end < 0 ? html.slice(lt + 9) : html.slice(lt + 9, end);
      if (dropDepth === 0) out += escapeHtmlText(text);
      i = end < 0 ? html.length : end + 3;
      continue;
    }
    if (html[lt + 1] === "!" || html[lt + 1] === "?") {
      const end = html.indexOf(">", lt + 1);
      i = end < 0 ? html.length : end + 1;
      continue;
    }
    const tag = parseTag(html, lt);
    if (!tag) {
      if (dropDepth === 0) out += "&lt;";
      i = lt + 1;
      continue;
    }
    i = tag.end;

    if (DROP_CONTENT_TAGS.has(tag.name)) {
      if (tag.closing) {
        if (dropDepth > 0) dropDepth -= 1;
      } else if (!tag.selfClosing) {
        // Void members of the drop set (meta, link, base, embed, frame)
        // have no contents to skip.
        if (!["meta", "link", "base", "embed", "frame"].includes(tag.name)) {
          dropDepth += 1;
        }
      }
      continue;
    }
    if (dropDepth > 0) continue;

    // Legacy <font color="..."> becomes a styled span so the color the
    // accessibility checks read is the color that renders.
    if (tag.name === "font") {
      if (tag.closing) {
        closeThrough("span");
      } else {
        const color = tag.attrs.get("color");
        const style = color ? sanitizeStyle(`color: ${decodeHtmlEntities(color)}`) : "";
        out += style ? `<span style="${escapeHtmlAttribute(style)}">` : "<span>";
        if (tag.selfClosing) out += "</span>";
        else open.push("span");
      }
      continue;
    }

    if (!ALLOWED_TAGS.has(tag.name)) continue; // unwrap unknown tags

    if (tag.closing) {
      if (tag.name !== "br") closeThrough(tag.name);
      continue;
    }
    if (tag.name === "br") {
      out += "<br>";
      continue;
    }
    // A new block ends an open paragraph, and a new item ends the
    // previous item, matching how browsers repair this markup.
    if (BLOCK_TAGS.has(tag.name)) closeThrough("p");
    if (tag.name === "li") closeThrough("li");
    out += `<${tag.name}${renderAttributes(tag)}>`;
    if (tag.selfClosing) out += `</${tag.name}>`;
    else open.push(tag.name);
  }
  while (open.length > 0) out += `</${open.pop()}>`;
  return out;
}

/**
 * Plain text of rich-text content, for export and kinetic reveal.
 * Derived from the sanitized form, so active markup can never reach a
 * DOM sink on the way to text (issue #619).
 */
export function richTextToPlainText(html: unknown): string {
  const sanitized = sanitizeRichText(html);
  return decodeHtmlEntities(sanitized.replace(/<[^>]*>/g, "")).trim();
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Sanitize the text content of every object in a project-shaped value,
 * including nested object lists. Returns the original reference when
 * nothing changed, so store identity checks keep working.
 */
export function sanitizeProjectText<T>(project: T): T {
  if (!isRecord(project) || !Array.isArray(project.scenes)) return project;
  let projectChanged = false;
  const scenes = project.scenes.map((scene: unknown) => {
    if (!isRecord(scene) || !Array.isArray(scene.objects)) return scene;
    let sceneChanged = false;
    const objects = scene.objects.map((object: unknown) => {
      const next = sanitizeObjectText(object);
      if (next !== object) sceneChanged = true;
      return next;
    });
    if (!sceneChanged) return scene;
    projectChanged = true;
    return { ...scene, objects };
  });
  return projectChanged ? ({ ...project, scenes } as T) : project;
}

const MAX_OBJECT_NESTING = 32;

function sanitizeObjectText(object: unknown, depth = 0): unknown {
  if (!isRecord(object) || depth > MAX_OBJECT_NESTING) return object;
  let next: UnknownRecord = object;
  if (object.type === "text" && typeof object.content === "string") {
    const content = sanitizeRichText(object.content);
    if (content !== object.content) next = { ...next, content };
  } else if (object.type === "text" && object.content !== undefined) {
    // A non-string content can never render; store only supported markup.
    next = { ...next, content: "" };
  }
  if (Array.isArray(object.objects)) {
    let changed = false;
    const nested = object.objects.map((child: unknown) => {
      const sanitized = sanitizeObjectText(child, depth + 1);
      if (sanitized !== child) changed = true;
      return sanitized;
    });
    if (changed) next = { ...next, objects: nested };
  }
  return next;
}

function isValidImportedObject(object: unknown, depth = 0): boolean {
  if (!isRecord(object) || depth > MAX_OBJECT_NESTING) return false;
  if (typeof object.id !== "string" || object.id === "") return false;
  if (typeof object.type !== "string" || object.type === "") return false;
  if (
    object.type === "text" &&
    object.content !== undefined &&
    typeof object.content !== "string"
  ) {
    return false;
  }
  if (object.objects !== undefined) {
    if (!Array.isArray(object.objects)) return false;
    if (!object.objects.every((child) => isValidImportedObject(child, depth + 1))) return false;
  }
  return true;
}

/**
 * Validate an imported project document and return it with only
 * supported rich-text markup stored, or null when the document is not
 * a Studio project shape the editor can safely open (issue #619).
 * Optional fields stay permissive so older exports still import; the
 * structure the renderer dereferences is checked strictly.
 */
export function validateImportedProject<T>(parsed: unknown): T | null {
  if (!isRecord(parsed)) return null;
  if (!Array.isArray(parsed.scenes) || parsed.scenes.length === 0) return null;
  for (const scene of parsed.scenes) {
    if (!isRecord(scene)) return null;
    if (!Array.isArray(scene.objects)) return null;
    if (!scene.objects.every(isValidImportedObject)) return null;
  }
  return sanitizeProjectText(parsed) as T;
}
