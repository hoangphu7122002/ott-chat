import type { RouterHistory } from '@tanstack/react-router';
import { inviteRoutePath, parseOwnedInviteLink } from '@web/shared/model/invite-link';
import {
  applySafeAreaAndStatusBar,
  conversationPath,
  decideBack,
  isNativeApp,
  minimizeApp,
  onAppUrlOpen,
  onBackButton,
  onPushTap,
  parseDeepLink,
} from '@web/shared/platform';

/** The slice of the router's history the native shell drives. */
export type ShellHistory = Pick<RouterHistory, 'location' | 'back' | 'push' | 'replace' | 'canGoBack'>;

/** The platform adapters, injectable so the wiring is testable without Capacitor. */
export interface NativeShellPlatform {
  isNativeApp(): boolean;
  onBackButton(handler: () => void): () => void;
  onAppUrlOpen(handler: (url: string) => void): () => void;
  /** D-189: the in-app path of a notification the person tapped. */
  onPushTap(handler: (path: string) => void): () => void;
  minimizeApp(): Promise<void>;
  applySafeAreaAndStatusBar(): Promise<void>;
}

const defaultPlatform: NativeShellPlatform = {
  isNativeApp,
  onBackButton: (handler) => onBackButton(handler),
  onAppUrlOpen: (handler) => onAppUrlOpen(handler),
  onPushTap: (handler) => onPushTap(handler),
  minimizeApp: () => minimizeApp(),
  applySafeAreaAndStatusBar: () => applySafeAreaAndStatusBar(),
};

/** What one press of the hardware back button does to this history. */
export function handleBack(history: ShellHistory, platform: Pick<NativeShellPlatform, 'minimizeApp'>): void {
  const action = decideBack({ pathname: history.location.pathname, canGoBack: history.canGoBack() });
  if (action === 'minimize') void platform.minimizeApp();
  else if (action === 'back') history.back();
  else history.replace('/');
}

/**
 * An OS-delivered URL: opens that conversation, or a friend / group invite, if it is one of ours. A URL the
 * app is already showing is ignored (a cold start can deliver the same link
 * twice: once as the launch URL, once as `appUrlOpen`). Pushed, not replaced, so
 * Back returns to where the user was.
 */
export function handleDeepLink(url: string, history: ShellHistory): void {
  const conversationId = parseDeepLink(url);
  // F1, F2 (D-175, D-176): `ottchat://add/<token>` and `ottchat://join/<token>` — a friend's QR and
  // a group's invite link — open the same screens the web routes do.
  const invite = conversationId === null ? parseOwnedInviteLink(url) : null;
  if (conversationId === null && invite === null) return;
  const path = conversationId !== null ? conversationPath(conversationId) : inviteRoutePath(invite!);
  if (history.location.pathname === path) return;
  history.push(path);
}

/**
 * D-189: a tap on a new-message notification opens that conversation. The path is already the
 * validated `/c/<id>` (`parsePushTapPath`). Pushed, not replaced, so Back returns to where the person
 * was; ignored when it is the screen already showing.
 */
export function handlePushTap(path: string, history: ShellHistory): void {
  if (history.location.pathname === path) return;
  history.push(path);
}

/**
 * K2: everything the router needs to behave as a native shell: system bars and
 * safe areas, the hardware back button, and deep links. A no-op on the web
 * (returns at once, registers nothing). Returns the teardown.
 */
export function startNativeShell(
  history: ShellHistory,
  platform: NativeShellPlatform = defaultPlatform,
): () => void {
  if (!platform.isNativeApp()) return () => undefined;

  void platform.applySafeAreaAndStatusBar();
  const stopBack = platform.onBackButton(() => handleBack(history, platform));
  const stopLinks = platform.onAppUrlOpen((url) => handleDeepLink(url, history));
  const stopPush = platform.onPushTap((path) => handlePushTap(path, history));
  return () => {
    stopBack();
    stopLinks();
    stopPush();
  };
}
