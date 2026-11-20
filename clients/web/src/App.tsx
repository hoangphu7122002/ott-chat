import { Suspense, lazy, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { getConfig } from '@web/configs';
import { PersistedQueryProvider } from '@web/configs/PersistedQueryProvider';
import { queryClient } from '@web/configs/tanstack-query.config';
import { AuthProvider, SignInPage, useAuthContext, useOnSessionEnd } from '@web/modules/auth';
import { DOWNLOAD_PAGE_PATH } from '@web/modules/download';
import { profileService, useProfileAvatarUpload } from '@web/modules/profile';
import { AvatarPicker } from '@web/shared/upload';
import { ClientStorageProvider } from '@web/shared/storage';
import {
  ChatRouterProvider,
  chatRouter,
  leaveEndedSessionLocation,
  ownerTag,
  pathKey,
  startHistoryGuard,
  startNativeShell,
} from '@web/routes';
import type { HistoryGuard } from '@web/routes';
import { guardedImport } from '@web/routes/chunkReload';
import { useClientStorage } from '@web/shared/storage';
import { resetClientState } from '@web/shared/storage/resetClientState';
import { I18nProvider, useI18n } from '@web/shared/i18n';
import type { MessageKey } from '@web/shared/i18n';
import { inviteFromPath, rememberPendingInvite, takePendingInvite } from '@web/shared/model/open-in-app';
import { OpenInAppBanner } from '@web/shared/ui/OpenInAppBanner';
import { useDisplayPreferences } from '@web/shared/theme/useDisplayPreferences';

/** Public and rare (a QR code, a shared link), so a chunk of its own, not main-chunk weight. */
const loadDownloadPage = guardedImport(() => import('@web/modules/download/pages/DownloadPage'));
const DownloadPage = lazy(async () => ({ default: (await loadDownloadPage()).DownloadPage }));

/**
 * The optional photo on the new-user name step: the same picker the profile
 * screen uses, which uploads through `/api/v1` with the session's token — the
 * session exists by now, only the app is held back. Says so once it is saved.
 */
function NewUserPhoto() {
  const { t } = useI18n();
  const upload = useProfileAvatarUpload();
  const [saved, setSaved] = useState(false);
  return (
    <div className="space-y-2">
      <AvatarPicker
        target={upload.target}
        shape="circle"
        onSaved={() => {
          setSaved(true);
          upload.refresh();
        }}
      />
      {saved && (
        <p role="status" className="text-sm text-text-secondary">
          {t('auth.photoAdded')}
        </p>
      )}
    </div>
  );
}

const currentPath = (): string => chatRouter.history.location.pathname;
const subscribePath = (onChange: () => void): (() => void) => chatRouter.history.subscribe(onChange);

/**
 * An invite link (`/add|join/<token>`) opened while signed out lands on the sign-in
 * screen, so this is where the app gets its chance to take it: the "Open in app" prompt
 * above the form, before anyone signs in on the web. It also parks the invite for after
 * sign-in, because Google's redirect comes back to `/` and the path would be lost.
 * Follows the router's history, so a link the native shell pushes is parked too.
 */
function InviteSignInNotice() {
  const path = useSyncExternalStore(subscribePath, currentPath);
  const link = inviteFromPath(path);
  useEffect(() => {
    rememberPendingInvite(sessionStorageOrNull(), path);
  }, [path]);
  return link === null ? null : <OpenInAppBanner link={link} />;
}

/** After sign-in: goes to the invite parked above, unless the person is already on an invite. Used once. */
function ResumePendingInvite() {
  useEffect(() => {
    const pending = takePendingInvite(sessionStorageOrNull());
    if (pending === null || inviteFromPath(chatRouter.history.location.pathname) !== null) return;
    chatRouter.history.replace(pending);
  }, []);
  return null;
}

/**
 * Providers outermost, then the one decision this level makes: signed in or
 * not. Signed in renders the one router (`ChatRouterProvider`) for the whole
 * app — `/`, `/c/:conversationId`, `/profile`, `/contacts` — wired here (T5)
 * because it is the one place that already knows both "signed in" and every
 * screen a Servant wave built. `ShellLayout` itself now lives inside that
 * router's root route (`routes/router.tsx`), not here — its nav needs the
 * router's own `Link`.
 */
function Routes() {
  const auth = useAuthContext();
  // Keeps the Android status-bar glyphs in step with the painted theme (system
  // flips included) on every screen, signed in or not. The attribute itself was
  // already set before first paint by the inline script in index.html.
  useDisplayPreferences();

  // `/download` is public and stands outside the signed-in router: a person
  // opening it from a QR code or a chat link has no session, and must not see
  // the sign-in form instead. Before the loading check so it never waits on auth.
  if (window.location.pathname.replace(/\/+$/, '') === DOWNLOAD_PAGE_PATH) {
    return (
      <Suspense fallback={null}>
        <DownloadPage />
      </Suspense>
    );
  }

  if (auth.status === 'loading') return null;

  if (auth.status === 'signedIn') {
    return (
      <>
        <ResumePendingInvite />
        <ChatRouterProvider />
      </>
    );
  }

  const googleSignInEnabled = getConfig().googleSignInEnabled;

  /**
   * The name step of the email-first flow: the code was right, the account has
   * no name. The server profile first (it is what other people see), then the
   * session's own metadata (what this app shows as "you"), then in.
   */
  const completeProfile = async (displayName: string): Promise<MessageKey | null> => {
    const saved = await profileService.updateMe({ displayName });
    if (!saved.ok) return 'auth.error.profileSaveFailed';
    await auth.completeProfile(displayName);
    return null;
  };

  return (
    <SignInPage
      error={auth.error}
      onSignIn={auth.signIn}
      onSignUp={auth.signUp}
      {...(googleSignInEnabled ? { onSignInWithOAuth: auth.signInWithOAuth } : {})}
      {...(auth.status === 'awaitingCode' ? { googleCode: { email: auth.email, sentAt: auth.sentAt } } : {})}
      onResendGoogleCode={auth.resendGoogleCode}
      onCancelGoogleCode={auth.cancelGoogleCode}
      onRequestEmailOtp={auth.requestEmailOtp}
      onVerifyEmailOtp={auth.verifyEmailOtp}
      onRequestPasswordReset={auth.requestPasswordReset}
      passwordRecovery={auth.status === 'passwordRecovery'}
      onCompletePasswordRecovery={auth.completePasswordRecovery}
      needsProfile={auth.status === 'needsProfile'}
      onCompleteProfile={completeProfile}
      photoPicker={<NewUserPhoto />}
      onSignOut={auth.signOut}
      inviteNotice={<InviteSignInNotice />}
    />
  );
}

/**
 * TanStack Query, persisted to the signed-in user's storage (D-119, release #10
 * T4). Inside the storage provider, because the persister writes to whatever
 * `useClientStorage()` holds; `null` persists nothing, as before.
 *
 * Remounts only when the user changes (Q-11): a storage that opens late, the
 * one change for one user, is restored into the running tree instead of
 * remounting it. `PersistedQueryProvider` says how.
 *
 * Also where a session ends (T5): the one place that holds both this user's
 * storage and the query client. The database is also deleted by name, so it
 * goes even when `storage` is still `null` (opening, or past T2's deadline). `useAuth` waits for the reset before it
 * renders the next state, so the next user never sees this one's data.
 *
 * The session-end handler reads `storage` through a ref (QA-6), not a
 * `useCallback` closure over it: a closure's handler is only replaced once
 * the registration effect re-runs, one render and one commit after `storage`
 * itself changes, so a same-tick race (this storage nulled by the very
 * sign-out the handler is about to run for) could hand `sessionEnd.run` a
 * handler still bound to the previous render's value. A ref read at call
 * time carries none of that lag — updated during render, before React has
 * committed anything — so the handler this registers once, at mount, always
 * closes over whichever storage is current the moment it actually runs.
 */
function QueryProvider({ children }: { children: ReactNode }) {
  const storage = useClientStorage();
  const storageRef = useRef(storage);
  storageRef.current = storage;
  const auth = useAuthContext();
  const userId = auth.status === 'signedIn' ? auth.user.id : null;
  useOnSessionEnd(
    useCallback(
      (previousUserId: string) =>
        resetClientState({ storage: storageRef.current, queryClient, previousUserId }),
      [],
    ),
  );
  return (
    <PersistedQueryProvider userId={userId} storage={storage} client={queryClient}>
      {children}
    </PersistedQueryProvider>
  );
}

/**
 * A session that ends in this tab leaves its URL behind (Q-8): registered
 * directly inside auth, outside the storage provider, so it is mounted even
 * while a storage is still opening. Arriving signed out is not a session end,
 * so a followed deep link survives sign-in.
 */
function SessionEndLocation() {
  useOnSessionEnd(leaveEndedSessionLocation);
  return null;
}

/**
 * Keeps Back off a conversation someone else opened in this tab (Q-12): Q-8's
 * replace covers only the entry the session ended on, and the redesign put
 * Sign out on `/profile`, one entry above the conversation.
 * `routes/historyOwners.ts` has the rule and why it is this fix and not a
 * reload. Directly inside auth, like `SessionEndLocation`: signed out, the
 * router is not mounted, and that is exactly when Back must be watched.
 */
function SessionHistoryGuard() {
  const auth = useAuthContext();
  const tag =
    auth.status === 'loading' ? undefined : auth.status === 'signedIn' ? ownerTag(auth.user.id) : null;
  const guard = useRef<HistoryGuard | null>(null);

  useEffect(() => {
    const started = startHistoryGuard(chatRouter.history, sessionStorageOrNull(), arrivedByTraversal());
    guard.current = started;
    // A page restored from the back/forward cache is the previous document,
    // with the previous session still in memory: never show it as it was.
    // Leaving a conversation for `/` rather than reloading it, because the
    // reload would count as a load, not a traversal.
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      window.location.replace(pathKey(window.location.pathname) === null ? window.location.href : '/');
    };
    window.addEventListener('pageshow', onPageShow);
    return () => {
      window.removeEventListener('pageshow', onPageShow);
      started.stop();
      guard.current = null;
    };
  }, []);

  useEffect(() => {
    guard.current?.setCurrent(tag);
  }, [tag]);

  // Beside `resetClientState`: when a session ends, its tags go with it.
  useOnSessionEnd(
    useCallback(async () => {
      guard.current?.clear();
    }, []),
  );

  return null;
}

/**
 * K2: the Capacitor shell's adapters (system bars, hardware Back, deep links),
 * mounted once for the whole app, signed in or not: a link opened while signed
 * out waits in the router's history and survives sign-in. A no-op in a browser.
 */
function NativeShell() {
  useEffect(() => startNativeShell(chatRouter.history), []);
  return null;
}

function sessionStorageOrNull(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** This document was reached by Back or Forward (possibly from another document). */
function arrivedByTraversal(): boolean {
  const [entry] = performance.getEntriesByType('navigation');
  return entry instanceof PerformanceNavigationTiming && entry.type === 'back_forward';
}

export function App() {
  return (
    // `I18nProvider` outermost of everything: the sign-in screen is rendered by
    // the branch below, *before* there is a session, and it has to be in the
    // same language as everything behind it. It owns no data, makes no request
    // and reads no cache, so nothing here depends on auth, on the query client
    // or on this user's storage — which is why it can sit outside all three.
    <I18nProvider>
      <AuthProvider>
        <SessionEndLocation />
        <SessionHistoryGuard />
        <NativeShell />
        {/* Inside auth: it opens the signed-in user's cache (D-119, T2). */}
        <ClientStorageProvider>
          {/* Inside the storage: it persists to it and wipes it on sign-out (T4, T5). */}
          <QueryProvider>
            <Routes />
          </QueryProvider>
        </ClientStorageProvider>
      </AuthProvider>
    </I18nProvider>
  );
}
