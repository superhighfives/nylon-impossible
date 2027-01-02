import { Menu } from "@base-ui/react/menu";
import { MoreHorizontal } from "lucide-react";
import { useRef, useState } from "react";
import { PHONE_MENU_ITEM, PHONE_MENU_POPUP } from "@/components/ui/styles";
import { Masthead } from "./Masthead";
import { FIELD_INSET } from "./Notes";

/**
 * One of your lists' pushed page masthead, with the iPhone's ⋯ menu ("List
 * options"): Rename, then Delete list. Rename edits the title in place, by
 * the wide board's rules: Return or leaving the field saves, Esc cancels,
 * and an empty or unchanged name saves nothing. Delete list has no
 * confirmation; its Undo toast is the caller's (Settled "Deleting a list").
 */
export function ListMasthead({
  name,
  subline,
  onRename,
  onDelete,
}: {
  name: string;
  subline: string;
  onRename: (name: string) => void;
  onDelete: () => void;
}) {
  const [renaming, setRenamingState] = useState(false);
  // Set once Return, Esc or blur has finished a rename, so the blur that
  // follows the field unmounting doesn't save twice.
  const finished = useRef(false);
  // Rename hands focus to the field, not back to the menu's button.
  const fromMenu = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const setRenaming = (on: boolean) => {
    finished.current = !on;
    setRenamingState(on);
  };

  const finish = (value: string | null) => {
    if (finished.current) return;
    setRenaming(false);
    fromMenu.current = false;
    const next = value?.replace(/\s+/g, " ").trim();
    if (next && next !== name) onRename(next);
    // Back to the ⋯, unless the rename ended by moving on (a tap elsewhere).
    requestAnimationFrame(() => {
      const at = document.activeElement;
      if (!at || at === document.body) trigger.current?.focus();
    });
  };

  const title = renaming ? (
    <textarea
      // biome-ignore lint/a11y/noAutofocus: opened by an explicit Rename
      autoFocus
      defaultValue={name}
      aria-label="List name"
      rows={1}
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          finish(e.currentTarget.value);
        }
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          finish(null);
        }
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
      // Wraps as the title does, and the inset keeps the text where the
      // title's was (principle 8).
      className={`field-sizing-content block ${FIELD_INSET} resize-none rounded-n-chip bg-transparent py-0 font-n-display text-n-phone-display text-n-ink n-focus`}
    />
  ) : (
    name
  );

  const menu = (
    <Menu.Root
      onOpenChange={(open) => {
        if (open) fromMenu.current = false;
      }}
    >
      <Menu.Trigger
        ref={trigger}
        aria-label="List options"
        data-list-options
        className="flex size-11 cursor-pointer items-center justify-center rounded-n-chip text-n-ink-muted n-focus"
      >
        <MoreHorizontal size={20} aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner sideOffset={4} align="end" className="z-50">
          <Menu.Popup
            finalFocus={() => !fromMenu.current}
            className={PHONE_MENU_POPUP}
          >
            <Menu.Item
              className={PHONE_MENU_ITEM}
              onClick={() => {
                fromMenu.current = true;
                setRenaming(true);
              }}
            >
              Rename
            </Menu.Item>
            <Menu.Item
              className={`${PHONE_MENU_ITEM} text-n-destructive`}
              onClick={() => {
                // The page leaves; Lists takes its place.
                fromMenu.current = true;
                onDelete();
              }}
            >
              Delete list
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );

  return <Masthead pushed title={title} subline={subline} accessory={menu} />;
}
