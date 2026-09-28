/**
 * What the two browse sections (release #11 C4) read from the info drawer's
 * section context. A structural subset of C1's `InfoSectionContext`
 * (`infoSections.tsx`), so the drawer passes its own `ctx` straight in and
 * these components do not depend on the fields they never read.
 */
export interface BrowseSectionContext {
  readonly conversation: { readonly id: string };
  /** `userId → displayName` over current and former members — names search results. */
  readonly namesByUserId: ReadonlyMap<string, string>;
  /** Leaves `/c/$id/info` for the thread underneath. */
  close(): void;
}
