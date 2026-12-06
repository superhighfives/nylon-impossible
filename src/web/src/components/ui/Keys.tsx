import {
  ArrowBigUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowRightToLine,
  ArrowUp,
  Command,
  CornerDownLeft,
  Delete,
  type LucideIcon,
  Option,
} from "lucide-react";

/**
 * The key symbols the web writes shortcuts with, and the Lucide icon each is
 * drawn as. The symbols stay the source (the command registry,
 * `aria-keyshortcuts`, tooltips); only what's drawn changes (#969).
 */
export const KEY_ICONS: Record<string, { Icon: LucideIcon; name: string }> = {
  "⌘": { Icon: Command, name: "Command" },
  "⇧": { Icon: ArrowBigUp, name: "Shift" },
  "⌥": { Icon: Option, name: "Option" },
  "↵": { Icon: CornerDownLeft, name: "Return" },
  "↩": { Icon: CornerDownLeft, name: "Return" },
  "⌫": { Icon: Delete, name: "Delete" },
  "⇥": { Icon: ArrowRightToLine, name: "Tab" },
  "↑": { Icon: ArrowUp, name: "Up arrow" },
  "↓": { Icon: ArrowDown, name: "Down arrow" },
  "←": { Icon: ArrowLeft, name: "Left arrow" },
  "→": { Icon: ArrowRight, name: "Right arrow" },
};

/** "⇧F10" → ["⇧", "F10"]: each symbol on its own, other text in runs. */
export function splitKeys(keys: string): string[] {
  const parts: string[] = [];
  let text = "";
  for (const ch of keys) {
    if (KEY_ICONS[ch]) {
      if (text) parts.push(text);
      parts.push(ch);
      text = "";
    } else {
      text += ch;
    }
  }
  if (text) parts.push(text);
  return parts;
}

/** Each part with where it starts, a key that's stable for the string. */
function withOffsets(parts: string[]): [string, number][] {
  let at = 0;
  return parts.map((part) => {
    const start = at;
    at += part.length;
    return [part, start];
  });
}

/**
 * A shortcut as it's shown: "⌘K" draws the Command icon, then K. Each icon
 * is an image named for the key ("Command"), with the symbol in
 * `data-key`.
 */
export function Keys({ keys }: { keys: string }) {
  return (
    <span className="inline-flex items-center gap-0.5">
      {withOffsets(splitKeys(keys)).map(([part, at]) => {
        const icon = KEY_ICONS[part];
        if (!icon) return <span key={at}>{part}</span>;
        const { Icon, name } = icon;
        return (
          <span
            key={at}
            role="img"
            aria-label={name}
            data-key={part}
            className="inline-flex"
          >
            <Icon size="1em" aria-hidden="true" />
          </span>
        );
      })}
    </span>
  );
}

/** What a rendered `Keys` stands for, back as symbols: "⇧N". For tests. */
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
