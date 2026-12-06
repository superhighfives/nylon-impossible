/** What a rendered `Keys` stands for, back as symbols: "⇧N". */
export function keysText(el: Element | null | undefined): string {
  if (!el) return "";
  let out = "";
  for (const node of el.childNodes) {
    if (node instanceof Element) {
      const key = node.getAttribute("data-key");
      out += key ?? keysText(node);
    } else {
      out += node.textContent ?? "";
    }
  }
  return out;
}
