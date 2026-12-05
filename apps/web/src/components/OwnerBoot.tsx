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
    >
      <div className="boot-side" />
      <div className="boot-main">
        <span className="boot-bone" style={{ height: "1.75rem", width: "6rem" }} />
        <span className="boot-bone" style={{ height: "1.5rem", width: "8rem" }} />
        <span className="boot-bone" style={{ height: "1rem", width: "18rem", maxWidth: "100%" }} />
        <div className="boot-card boot-panel">
          <span className="boot-well" />
          <span className="boot-bone" style={{ height: "0.875rem", flex: 1 }} />
        </div>
        <div className="boot-grid">
          {["a", "b", "c", "d", "e", "f", "g", "h"].map((id) => (
            <div key={id} className="boot-card" />
          ))}
        </div>
      </div>
    </div>
  );
}

/** True on an owner screen (theme.js marks those paths before first paint). */
export function isOwnerShell(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.shell === "owner";
}
