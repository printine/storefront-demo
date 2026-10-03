import sanitizeHtml from "sanitize-html";

const imageId = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const imagePath = new RegExp(`^/api/store/catalog-images/(${imageId})$`);
const imageSource = new RegExp(`src="/api/store/catalog-images/(${imageId})"`, "g");

export function sanitizeProductDescriptionHtml(value: string) {
  return sanitizeHtml(value, {
    allowedTags: ["p", "br", "h2", "h3", "strong", "em", "u", "s", "ul", "ol", "li", "blockquote", "code", "pre", "hr", "a", "img", "table", "tbody", "thead", "tr", "th", "td"],
    allowedAttributes: {
      p: ["style"], h2: ["style"], h3: ["style"],
      a: ["href", "target", "rel"], img: ["src", "alt"],
      th: ["colspan", "rowspan"], td: ["colspan", "rowspan"],
    },
    allowedStyles: {
      p: { "text-align": [/^(left|center|right)$/] },
      h2: { "text-align": [/^(left|center|right)$/] },
      h3: { "text-align": [/^(left|center|right)$/] },
    },
    allowedSchemes: ["http", "https", "mailto"],
    allowProtocolRelative: false,
    exclusiveFilter: (frame) => {
      if (frame.tag !== "img") return false;
      const match = imagePath.exec(frame.attribs.src ?? "");
      return !match;
    },
  }).trim();
}

export function descriptionImageIds(html: string) {
  const ids = new Set<string>();
  for (const match of html.matchAll(imageSource)) ids.add(match[1]);
  return [...ids];
}
