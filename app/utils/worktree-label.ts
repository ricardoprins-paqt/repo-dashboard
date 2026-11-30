/**
 * A worktree is labelled "Session 4" when a session owns it, else by its folder. Long folders are cut to their last three
 * parts ("…/sizing/a/paqt-ds"); callers put the full label in a tooltip.
 */
export function shortWorktree(label: string): string {
  if (!label.startsWith('~') && !label.startsWith('/')) return label
  const parts = label.split('/').filter(Boolean)
  return parts.length > 3 ? `…/${parts.slice(-3).join('/')}` : label
}
