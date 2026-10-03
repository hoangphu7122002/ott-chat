/**
 * The source of truth for the key type (same rule as clients/web's `en.ts`):
 * `vi.ts` is typed `Record<keyof typeof en, string>`, so a missing Vietnamese
 * string is a compile error. No type annotation on `en`, on purpose.
 *
 * Duplicated from clients/web for now (the stats strings below); the admin app
 * never imports from clients/web.
 */
export const en = {
  'app.title': 'ott-chat admin',

  'nav.landmark': 'Admin sections',
  'nav.dashboard': 'Dashboard',
  'nav.users': 'Users',
  'nav.signOut': 'Sign out',
  'nav.signedInAs': 'Signed in as {name}',

  'settings.language': 'Language',
  'settings.languageVi': 'Tiếng Việt',
  'settings.languageEn': 'English',

  'signIn.title': 'Admin sign in',
  'signIn.email': 'Email',
  'signIn.password': 'Password',
  'signIn.submit': 'Sign in',
  'signIn.submitting': 'Signing in…',
  'signIn.failed': 'Could not sign in. Check the email and password.',
  'signIn.expired': 'Your session ended. Sign in again.',

  'guard.checking': 'Checking access…',
  'guard.notAdmin.title': 'This account is not an admin',
  'guard.notAdmin.body': 'You are signed in, but this account has no access to the admin app.',
  'guard.error.title': 'Could not check this account',
  'guard.error.body': 'The server could not be reached. Try again.',
  'guard.retry': 'Try again',

  'dashboard.title': 'System dashboard',
  'users.title': 'User activity',
  'users.col.name': 'Name',
  'users.col.email': 'Email',
  'users.col.messages': 'Messages',
  'users.col.reactions': 'Reactions',
  'users.col.activeDays': 'Active days',
  'users.empty': 'No user was active in this window.',
  'users.loadFailed': 'Could not load users.',
  'users.loading': 'Loading users…',
  'users.loadMore': 'Load more',
  'users.loadingMore': 'Loading…',
  'users.loadMoreFailed': 'Could not load more. Try again.',
  'users.shown': '{count} users shown',

  'stats.messagesPerDay': 'Messages per day',
  'stats.dau': 'Daily active users',
  'stats.byKind': 'Distribution by content type',
  'stats.reactions': 'Reaction counts by type',
  'stats.topGroups': 'Most active groups',
  'stats.topGroupsEmpty': 'No data yet — no group has been active in this window.',
  'stats.registrations': 'New registrations per day',
  'stats.window.label': 'Time range',
  'stats.windowDays': '{days} days',
  'stats.tile.messages': 'Messages sent',
  'stats.tile.activePeak': 'Active people, busiest day',
  'stats.tile.registrations': 'New sign-ups',
  'stats.vsPrevious': 'vs. the {days} days before',
  'stats.delta.none': 'No change',
  'stats.delta.increase': 'up by',
  'stats.delta.decrease': 'down by',
  'stats.kind.text': 'Text',
  'stats.kind.image': 'Photo',
  'stats.kind.video': 'Video',
  'stats.kind.document': 'File',
  'stats.kind.reaction': 'Reaction',
  'stats.reaction.like': 'Like',
  'stats.reaction.heart': 'Love',
  'stats.reaction.haha': 'Haha',
  'stats.reaction.wow': 'Wow',
  'stats.reaction.sad': 'Sad',
  'stats.reaction.angry': 'Angry',
  'stats.unknownCode': 'Code this app does not recognise: {code}',
  'stats.unknownCodesNote':
    'A label beginning with … is a reaction code this app has no name for. Its last six characters are shown; point at a bar for the whole code.',

  'chart.loading': 'Loading…',
  'chart.loadFailed': 'Could not load this figure.',
  'chart.empty': 'No data yet.',
  'chart.rangeUtc': '{from} – {to}, days counted in UTC',
  'chart.noActivity': 'Nothing happened on any day in this window.',
  'chart.summary': '{title}: highest {peak} on {peakDay}, {last} on {lastDay}.',
  'chart.summaryQuiet': '{title}: nothing on every day from {from} to {to}.',
} as const;

export type MessageKey = keyof typeof en;
