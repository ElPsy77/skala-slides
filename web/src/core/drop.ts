/** Номер места, куда встанет перетащенное, если считать его уже убранным. null — порядок не изменится.
 *  from — старое место в том же списке или null, если пришли из другого. */
export function landing(from: number | null, over: number, after: boolean): number | null {
  const at = after ? over + 1 : over;
  if (from === null) return at;
  const to = from < at ? at - 1 : at;
  return to === from ? null : to;
}
