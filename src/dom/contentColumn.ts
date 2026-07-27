// Tabby nests two `.content` elements under <app-root>; the deeper one (index 1)
// is the terminal/tab column. SidebarService locates the same element to fix its
// width; the status bar appends itself to the bottom of it.
export function findContentColumn(appRoot: Element): HTMLElement | null {
  const els = appRoot.querySelectorAll('.content');
  if (els.length > 1) {
    return els[1] as HTMLElement;
  }
  if (els.length === 1) {
    return els[0] as HTMLElement;
  }
  return null;
}

/**
 * The direct child of <app-root> that contains the tab area — the element that has to
 * flex-grow once SidebarService flips app-root to a row.
 *
 * Do NOT hardcode a selector for it. It used to be `.content.main` itself, but Tabby's
 * profile-tree release wrapped everything in a new `.window.h-100.d-flex` child, whose
 * class list contains no "content" — so a `app-root > [class*="content"]` rule silently
 * stopped matching and the terminal column collapsed to its content width. Walking up
 * from the column instead survives any further wrapper Tabby inserts.
 */
export function findLayoutHost(appRoot: Element): HTMLElement | null {
  let el = findContentColumn(appRoot);
  while (el && el.parentElement && el.parentElement !== appRoot) {
    el = el.parentElement;
  }
  return el?.parentElement === appRoot ? el : null;
}
