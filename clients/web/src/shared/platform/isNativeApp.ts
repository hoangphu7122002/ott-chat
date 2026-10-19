/**
 * K2: is this document running inside a Capacitor Android/iOS shell?
 *
 * Read from the `window.Capacitor` global that the native shell injects before
 * any page script runs, instead of importing `@capacitor/core`: the answer is
 * needed synchronously, at module load (`supabaseClient.ts`), and a plain web
 * build must not pull a native bridge in just to learn it is not native. In a
 * browser the global is absent, so this is `false` and every platform adapter
 * in this folder stays a no-op: that is the whole "zero behaviour change on the
 * web" argument.
 */
interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
}

export function isNativeApp(): boolean {
  const capacitor = (globalThis as { Capacitor?: CapacitorGlobal }).Capacitor;
  try {
    return capacitor?.isNativePlatform?.() === true;
  } catch {
    return false;
  }
}
