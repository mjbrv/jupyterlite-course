// The notebook toolbar's buttons can be turned on and off in the settings, so
// "Play lesson" finds its place by its neighbours' names, not by counting.

/**
 * Where "Play lesson" goes among the toolbar's items, given their names in
 * order: right after the cell type list, or else just before the gap that
 * pushes the kernel name to the right, or else at the end.
 */
export function lessonButtonIndex(names: readonly string[]): number {
  const cellType = names.indexOf('cellType');
  if (cellType >= 0) {
    return cellType + 1;
  }
  const spacer = names.indexOf('spacer');
  if (spacer >= 0) {
    return spacer;
  }
  return names.length;
}
