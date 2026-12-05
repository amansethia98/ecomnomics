import { BOOT_INNER } from "./boot-markup";

/**
 * The owner screens' still first-paint skeleton, as React draws it while a page
 * chunk or the session is still loading: the same markup index.html paints
 * before any script, styled by the same inline rules there (they apply when
 * theme.js has marked the page `data-shell="owner"`). So the Aurora backdrop
 * holds from the first frame to the live skeleton, with no white page between.
 */
export function OwnerBoot({
  label,
  ...rest
}: { label?: string } & React.ComponentPropsWithoutRef<"div">) {
  return (
    <div
      {...rest}
      className="boot"
      role="status"
      aria-busy="true"
      aria-label={label || undefined}
      data-boot="owner"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: a fixed, static string (boot-markup.ts), never user input.
      dangerouslySetInnerHTML={{ __html: BOOT_INNER }}
    />
  );
}

/** True on an owner screen (theme.js marks those paths before first paint). */
export function isOwnerShell(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.shell === "owner";
}
