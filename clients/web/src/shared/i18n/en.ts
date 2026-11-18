/**
 * **The source of truth for the key type.** `vi.ts` is typed as
 * `Record<keyof typeof en, string>`, so a Vietnamese string that does not exist
 * is a compile error rather than an English word appearing in a Vietnamese
 * sentence at runtime. That is the single decision this whole module rests on:
 * a catalogue with a runtime fallback rots, because nothing ever fails.
 *
 * Note there is deliberately **no type annotation on `en`**. Annotating it
 * `Record<string, string>` would widen `keyof typeof en` to `string` and take
 * every one of those errors away in one line.
 *
 * ### House rules for this file
 *
 * - Keys are `area.thing`, lower camel after the dot. The area is the screen or
 *   the component, so a key reads as an address.
 * - A key ending `_one`/`_other` is a plural pair — see `translate.ts`. Both
 *   halves must exist or `tp()` will not type-check.
 * - `{name}` is the only interpolation syntax.
 * - Nothing here is a class name, a route, a test id or an `ErrorCode`. Only
 *   what a person reads.
 */
export const en = {
  /* Shell — the nav rail, the tab bar, and the frame every screen sits in. */
  'nav.chats': 'Chats',
  'nav.contacts': 'Contacts',
  'nav.statistics': 'Statistics',
  'nav.profile': 'Profile',
  'nav.signOut': 'Sign out',
  'nav.signedInAs': 'Signed in as {name}',
  'nav.landmark': 'Main',
  'nav.skipToContent': 'Skip to main content',
  'nav.noConversationSelected': 'Pick a conversation to start reading',

  /* The shell's connection banner (a live region, so these are spoken). */
  'connection.offline': 'Connection lost — retrying…',
  'connection.restored': 'Reconnected',

  /* The language switch. The two language names are endonyms and are NOT
     translated: someone looking for their own language looks for its own name,
     and it is what lets one e2e selector find the control in either language. */
  'settings.language': 'Language',
  'settings.languageVi': 'Tiếng Việt',
  'settings.languageEn': 'English',
  'settings.appearance': 'Appearance',
  'settings.theme': 'Theme',
  'settings.themeSystem': 'System',
  'settings.themeLight': 'Light',
  'settings.themeDark': 'Dark',
  'settings.density': 'Density',
  'settings.densityComfy': 'Comfy',
  'settings.densityCompact': 'Compact',

  /* The one wording for a person identity has no profile row for (D-104).
     Not "deleted": a soft-deleted profile still resolves and keeps its name. */
  'person.unknown': 'Unknown user',

  /* The conversation list pane. `list.landmark` is the accessible name of
     BOTH the shell's <aside> and this pane's <nav> — `tests/e2e/support/fixtures.ts`
     tells them apart by role, and they must not drift apart by name. */
  'list.landmark': 'Conversations',
  'list.title': 'Chats',
  'list.newMessage': 'New message',
  'list.startConversation': 'Start a conversation',
  'list.loading': 'Loading conversations…',
  'list.empty': 'No conversations yet.',
  'list.noMatch': 'No conversation matches “{query}”.',
  'list.search': 'Search conversations',
  'list.clearSearch': 'Clear search',

  /* One row in that list. `row.yesterday` is the only WORD in the row's
     time column; the numeric forms stay hand-formatted — see `formatRowTime`. */
  'row.yesterday': 'Yesterday',
  'row.noMessages': 'No messages yet',
  'row.unnamedGroup': 'Unnamed group',
  'row.directMessage': 'Direct message',
  'row.previewFromYou': 'You: {text}',
  'row.previewFromSender': '{name}: {text}',
  'row.unread': '{count} unread',
  'row.menu': 'Conversation options',
  'row.pin': 'Pin conversation',
  'row.unpin': 'Unpin conversation',
  'row.mute': 'Mute conversation',
  'row.unmute': 'Unmute conversation',
  'row.pinned': 'Pinned',
  'row.muted': 'Muted',

  /* The thread: its header, its landmarks, its day separators, its empty and error states. */
  'thread.landmark': 'Conversation',
  /* The scrolling message list's landmark. NOT "Messages": `getByLabel` and
     `getByRole(name)` match on a SUBSTRING, so an English name containing
     "Message" collides with the composer (`getByLabel('Message')`) and one
     containing "Conversation" collides with the shell's thread section. Both
     are pinned by 34 e2e files. It used to read `Tin nhắn`, which collided
     with neither only because it was in the other language. */
  'thread.history': 'Chat history',
  'thread.back': 'Back to conversations',
  'thread.opening': 'Opening conversation',
  'thread.skipToComposer': 'Skip to the message box',
  'thread.today': 'Today',
  'thread.yesterday': 'Yesterday',
  'thread.members_one': '{count} member',
  'thread.members_other': '{count} members',
  'thread.emptyTitle': 'No messages yet',
  'thread.emptyGroup': 'Send the first message to the group.',
  'thread.emptyDirect': 'Say hello to start the conversation.',
  'thread.emptyDirectNamed': 'Say hello to {name} to start the conversation.',
  'thread.loadOlder': 'Load older messages',
  'thread.loadingOlder': 'Loading older messages…',
  /* Jump-to-latest pill, the unread divider, and what a screen reader hears per message. */
  'thread.jumpLatest': 'New messages ↓ ({count})',
  'thread.jumpLatestAria_one': 'Jump to the latest message, {count} new',
  'thread.jumpLatestAria_other': 'Jump to the latest message, {count} new',
  'thread.unreadDivider': 'Unread messages',
  'thread.srYou': 'You',
  'thread.srMessageMeta': '{who}, {time}',
  'thread.notFound': 'This conversation does not exist.',
  'thread.notMember': 'You are not a member of this conversation.',

  /* What the thread's live region says when a message arrives. Screen-reader
     only, so it is a sentence rather than a label. */
  'announce.someone': 'New message',
  'announce.body': '{who}: {body}',
  'announce.retracted': '{who}: retracted a message',
  'announce.attachment': '{who}: sent an attachment',

  /* One bubble, and the receipt under it. */
  'bubble.sending': 'Sending…',
  'bubble.retracted': 'Message retracted',
  'bubble.failed': 'Failed to send',
  'bubble.retry': 'Retry',
  'read.seenBy': 'Seen by {who}',
  'read.seenByLabel': 'seen by {count}',

  /* Reactions. `reaction.pick` and `reaction.chip` are accessible names built
     from a reaction CODE (`like`, `heart`) — the code is domain vocabulary and
     is never translated, only the words around it. */
  'reaction.add': 'Add reaction',
  'reaction.group': 'React to this message',
  'reaction.pick': 'react {code}',
  'reaction.chip': '{code} {count}',
  'reaction.chipMine': '{code} {count}, your reaction',
  'reaction.retract': 'Retract',
  'reaction.retracting': 'Retracting…',
  'reaction.retractLabel': 'retract message',

  /* Reply to a message (FR-5.7): the action, the bar above the composer, the quoted block. */
  'reply.action': 'Reply',
  'reply.actionLabel': 'Reply to message',
  'reply.replyingTo': 'Replying to {name}',
  'reply.cancel': 'Cancel reply',
  'reply.jump': 'Go to the original message from {name}',
  'reply.you': 'You',
  'reply.media.image': 'Photo',
  'reply.media.video': 'Video',
  'reply.media.document': 'Document',
  'reply.unavailable': 'Original message is not available',

  /* The composer, and what the attach strip says when a file will not go. */
  'composer.placeholder': 'Message',
  'composer.label': 'Message',
  'composer.send': 'Send',
  'composer.attach': 'Attach a file',
  'composer.dismiss': 'Dismiss',
  'composer.uploadStarting': 'starting…',
  'composer.attachments': 'Attached files',
  'composer.removeAttachment': 'Remove {name}',
  'composer.uploadingAttachment': 'Uploading {name}',
  'attach.unsupportedType': 'That file type is not supported.',
  'attach.tooLarge': 'Too large — the limit is {limit} MB.',
  'attach.posterFailed': 'Could not read that video to make a poster frame.',
  'attach.uploadFailed': 'Upload failed — check your connection and try again.',

  /* An attachment inside a bubble. */
  'attachment.image': 'Image',
  'attachment.imageUnavailable': 'Image unavailable',
  'attachment.loadingImage': 'Loading image…',
  'attachment.loading': 'Loading attachment…',
  'attachment.file': 'Attachment',
  'attachment.alt': 'attachment',

  /* Presence (FR-3.4) — a verdict, not a timestamp, so no "active 5 minutes ago". */
  'presence.online': 'Active now',
  'presence.offline': 'Offline',

  /* Typing. Two keys rather than a plural pair: English changes the whole
     sentence, not the noun's ending — "Someone is typing" has no number in it. */
  'typing.one': 'Someone is typing…',
  'typing.many': '{count} people are typing…',

  /* Sign in and register. `auth.appName` is the product's name and is the
     same word in both catalogues — it is here so that nothing on this screen is
     a bare literal, not because it is translated. */
  'auth.appName': 'ott chat',
  'auth.email': 'Email',
  'auth.password': 'Password',
  'auth.emailPlaceholder': 'you@example.com',
  'auth.signIn': 'Sign in',
  'auth.signingIn': 'Signing in…',
  'auth.createAccount': 'Create account',
  'auth.creatingAccount': 'Creating account…',
  'auth.signInTagline': 'Sign in to pick up your conversations.',
  'auth.signUpTagline': 'Create an account to start talking.',
  'auth.haveAccount': 'Already have an account?',
  'auth.newHere': 'New here?',
  'auth.createAnAccount': 'Create an account',
  'auth.checkYourEmail': 'Account created. Check your email to confirm it, then sign in.',

  /* Contacts. */
  'contacts.findPeople': 'Find people',
  'contacts.searchPlaceholder': 'Search by name or email',
  'contacts.searchFailed': 'Search failed.',
  'contacts.noMatches': 'No matches.',
  'contacts.yours': 'Your contacts',
  'contacts.loading': 'Loading contacts…',
  'contacts.loadFailed': 'Could not load your contacts.',
  'contacts.empty': 'No contacts yet.',
  'contacts.emptyCta': 'Find people',
  'contacts.message': 'Message',
  'contacts.messageLabel': 'message {name}',
  'contacts.add': 'Add',
  'contacts.remove': 'Remove',
  'contacts.openFailed': 'Could not open the conversation: {reason}',
  'contacts.actionFailed': 'That did not work — try again.',

  /* Your own profile. */
  'profile.loading': 'Loading profile…',
  'profile.loadFailed': 'Could not load your profile.',
  'profile.displayName': 'Display name',
  'profile.avatarUrl': 'Avatar URL',
  'profile.avatarLabel': 'Your avatar',
  'profile.avatarPlaceholder': 'https://…',
  'profile.saveFailed': 'Could not save your profile: {reason}',
  'profile.save': 'Save',
  'profile.saving': 'Saving…',

  /* Statistics (the caller's own figures; system-wide ones moved to the admin app, D-125). */
  'chart.loading': 'Loading…',
  'chart.loadFailed': 'Could not load this figure.',
  'chart.empty': 'No data yet.',
  'chart.lineLabel': 'line chart',
  'chart.range': '{from} – {to} (UTC)',

  /* Statistics, part two (T28). The screen used to open with six pictures and
     no totals, and the two line charts drew one picture for two different
     answers. These are the words for the numbers that fixes.

     `chart.range` above is kept — a catalogue key is never reworded or removed
     — but nothing renders it now: `chart.rangeUtc` says the same window in the
     reader's own date format and states the bucketing in words instead of
     pasting `(UTC)` under a local-looking date. */
  'stats.window.label': 'Time range',
  'stats.windowDays': '{days} days',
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
  'chart.rangeUtc': '{from} – {to}, days counted in UTC',
  'chart.noActivity': 'Nothing happened on any day in this window.',
  'chart.summary': '{title}: highest {peak} on {peakDay}, {last} on {lastDay}.',
  'chart.summaryQuiet': '{title}: nothing on every day from {from} to {to}.',

  /* The two sentences THIS CLIENT invents when the server said nothing.
     Anything the server did say is its own words and is quoted, not translated
     — see `FailureText` in `translate.ts`. */
  'error.network': 'Could not reach the server.',
  'error.unknown': 'Something went wrong.',
  // Release #11 (T0b): one reserved prefix per ticket. Append your keys directly
  // under your own line, so en.ts / vi.ts merges stay append-only.

  // group.* — C1
  'group.you': 'You',
  'group.youObject': 'you',
  'group.someone': 'someone',
  'group.list.two': '{a} and {b}',
  'group.list.more_one': '{a}, {b} and {count} other',
  'group.list.more_other': '{a}, {b} and {count} others',
  'group.system.created': '{actor} created the group “{name}”',
  'group.system.added': '{actor} added {people}',
  'group.system.removed': '{actor} removed {person}',
  'group.system.left': '{actor} left the group',
  'group.system.renamed': '{actor} renamed the group to “{name}”',
  'group.system.avatarChanged': '{actor} changed the group photo',
  'group.system.ownerTransferred': '{actor} made {person} the group owner',
  'group.system.pinned': '{actor} pinned a message',
  'group.system.unpinned': '{actor} unpinned the pinned message',
  'msg.copy': 'Copy text',
  'msg.copied': 'Copied',
  'msg.copyFailed': 'Could not copy',
  'msg.forward': 'Forward',
  'msg.forwarded': 'Forwarded',
  'msg.pin': 'Pin message',
  'msg.unpin': 'Unpin message',
  'pin.bar.label': 'Pinned message',
  'pin.bar.from': 'Pinned · {name}',
  'pin.bar.goTo': 'Go to pinned message: {text}',
  'pin.bar.unpin': 'Unpin message',
  'pin.kind.image': 'Photo',
  'pin.kind.video': 'Video',
  'pin.kind.document': 'File',
  'forward.title': 'Forward message',
  'forward.pick': 'Forward to',
  'forward.group': 'Group',
  'forward.empty': 'You have no other conversation to forward to.',
  'forward.cancel': 'Cancel',
  'forward.send': 'Forward',
  'forward.sending': 'Forwarding…',
  'forward.done': 'Done',
  'forward.sentTo': 'Forwarded to {name}',
  'forward.sentGeneric': 'Message forwarded',
  'group.new': 'New group',
  'group.cancel': 'Cancel',
  'group.confirm': 'Confirm',
  'group.save': 'Save',
  'group.actionFailed': 'That did not work: {reason}',
  'group.create.title': 'New group',
  'group.create.nameLabel': 'Group name',
  'group.create.namePlaceholder': 'Name the group',
  'group.create.nameInvalid': 'A group name is 1–60 characters.',
  'group.create.pickFriends': 'Add friends',
  'group.create.pickAtLeastOne': 'Pick at least one friend.',
  'group.create.selected_one': '{count} selected',
  'group.create.selected_other': '{count} selected',
  'group.create.submit': 'Create group',
  'group.create.creating': 'Creating…',
  'group.create.failed': 'Could not create the group: {reason}',
  'group.friends.search': 'Search friends',
  'group.friends.loading': 'Loading friends…',
  'group.friends.loadFailed': 'Could not load your friends.',
  'group.friends.empty': 'No friends to add yet. Add friends from Contacts first.',
  'group.friends.noMatch': 'No friend matches “{query}”.',
  'group.friends.noneLeft': 'All your friends are already in this group.',
  'group.info.open': 'Conversation info',
  'group.info.title': 'Conversation info',
  'group.info.back': 'Back to the conversation',
  'group.info.loading': 'Loading…',
  'group.members.title': 'Members',
  'group.members.owner': 'Owner',
  'group.members.add': 'Add members',
  'group.members.actionsFor': 'Options for {name}',
  'group.members.remove': 'Remove from group',
  'group.members.makeOwner': 'Make owner',
  'group.members.confirmRemove': 'Remove {name} from the group?',
  'group.members.confirmMakeOwner': 'Make {name} the owner? You will become an ordinary member.',
  'group.add.title': 'Add members',
  'group.add.submit_one': 'Add {count} person',
  'group.add.submit_other': 'Add {count} people',
  'group.add.adding': 'Adding…',
  'group.add.partial': 'Added {added} of {total}. {reason}',
  'group.rename.action': 'Rename group',
  'group.leave.action': 'Leave group',
  'group.leave.ownerMustTransfer': 'You own this group. Make someone else the owner before you leave.',
  'group.leave.ownerAlone': 'You are the only member. Add someone and make them the owner before you leave.',
  'group.members.loading': 'Loading members…',

  // avatar.* — C2
  'avatar.change': 'Change photo',
  'avatar.choose': 'Choose a photo',
  'avatar.cropTitle': 'Position your photo',
  'avatar.cropArea': 'Photo preview',
  'avatar.cropHint': 'Drag to move it, or use the arrow keys.',
  'avatar.use': 'Use photo',
  'avatar.saving': 'Saving photo…',
  'avatar.cancel': 'Cancel',
  'avatar.saved': 'Photo updated.',
  'avatar.remove': 'Remove photo',
  'avatar.removing': 'Removing…',
  'avatar.removeFailed': 'The photo could not be removed: {reason}',
  'avatar.groupTitle': 'Group photo',
  'avatar.error.wrongType': 'Choose a JPEG, PNG, WebP or GIF image.',
  'avatar.error.inputTooLarge': 'That file is too large. Choose one under 20 MB.',
  'avatar.error.unreadable': 'That image could not be read. Try another one.',
  'avatar.error.tooLarge': 'The photo is still too large after resizing. Try another one.',
  'avatar.error.expired': 'The upload link expired. Try again.',
  'avatar.error.network': 'Could not reach the server. Check your connection and try again.',
  'avatar.error.failed': 'The photo could not be saved.',
  'avatar.error.failedReason': 'The photo could not be saved: {reason}',

  // people.* — C3
  'people.profileTitle': 'Profile',
  'people.loading': 'Loading profile…',
  'people.loadFailed': 'Could not load this profile.',
  'people.notFound': 'This person does not exist.',
  'people.isYou': 'This is you.',
  'people.editProfile': 'Edit your profile',
  'people.viewProfile': 'view profile of {name}',
  'people.groupsInCommon': 'Groups in common',
  'people.noGroupsInCommon': 'No groups in common.',
  'people.groupsLoadFailed': 'Could not load groups in common.',
  'people.addFriend': 'Add friend',
  'people.cancelRequest': 'Cancel request',
  'people.accept': 'Accept',
  'people.decline': 'Decline',
  'people.message': 'Message',
  'people.unfriend': 'Unfriend',
  'people.block': 'Block',
  'people.unblock': 'Unblock',
  'people.blockConfirmTitle': 'Block {name}?',
  'people.blockConfirmBody':
    'You will no longer be friends, and neither of you will be able to message the other directly. Groups are not affected.',
  'people.dialogCancel': 'Cancel',
  'people.stateOutgoing': 'Friend request sent',
  'people.stateIncoming': 'Sent you a friend request',
  'people.stateFriends': 'Friends',
  'people.stateBlocked': 'You blocked this person',
  'people.actionFailed': 'That did not work — try again.',
  'people.blockedNotice': 'You can’t message this person right now.',
  'people.requestsTitle': 'Friend requests',
  'people.requestsEntry': 'Friend requests',
  'people.requestsNew_one': '{count} new friend request',
  'people.requestsNew_other': '{count} new friend requests',
  'people.incoming': 'Received',
  'people.outgoing': 'Sent',
  'people.noIncoming': 'No friend requests.',
  'people.noOutgoing': 'No pending requests.',
  'people.blockedList': 'Blocked',
  'people.noBlocked': 'You have not blocked anyone.',
  'people.requestsLoading': 'Loading…',
  'people.requestsLoadFailed': 'Could not load friend requests.',
  'people.requestSent': 'Request sent',
  'people.nowFriends': 'Friends',

  // browse.* — C4
  'browse.tabs': 'Shared in this conversation',
  'browse.tab.media': 'Photos/Videos',
  'browse.tab.files': 'Files',
  'browse.media.empty': 'No photos or videos shared yet.',
  'browse.files.empty': 'No files shared yet.',
  'browse.media.failed': 'Could not load what was shared.',
  'browse.media.photo': 'Photo, {date}',
  'browse.media.video': 'Video, {date}',
  'browse.loading': 'Loading…',
  'browse.loadMore': 'Load more',
  'browse.retry': 'Try again',
  'browse.search.title': 'Search in conversation',
  'browse.search.label': 'Search messages in this conversation',
  'browse.search.placeholder': 'Search messages',
  'browse.search.clear': 'Clear search',
  'browse.search.hint': 'Accents are optional: “tran” finds “Trần”.',
  'browse.search.searching': 'Searching…',
  'browse.search.noResults': 'No messages match “{query}”.',
  'browse.search.failed': 'Search failed.',
  'browse.search.loadMore': 'More results',
  'browse.search.result': 'Message from {name}, {date}. Show it in the chat',

  // stats.me.* — release #12 W1 (D-124).
  'stats.me.tile.messages': 'Messages sent',
  'stats.me.tile.reactions': 'Reactions given',
  'stats.me.tile.activeDays': 'Active days',
  'stats.me.messagesPerDay': 'Your messages per day',
  'stats.me.byKind': 'Your activity by content type',
  'stats.me.empty': 'No activity in this period',

  // feedback.* / forms — confirm dialog, undo toast, sign-in, profile sections (UX forms slice).
  'feedback.undo': 'Undo',
  'feedback.dismiss': 'Dismiss',
  'feedback.working': 'Working…',
  'auth.showPassword': 'Show',
  'auth.hidePassword': 'Hide',
  'auth.passwordToggleSuffix': 'password',
  'auth.passwordHint': 'At least 8 characters, with a letter and a digit.',
  'auth.errorSummary_one': '1 thing to fix:',
  'auth.errorSummary_other': '{count} things to fix:',
  'profile.section.profile': 'Profile',
  'profile.section.security': 'Security',
  'profile.section.danger': 'Danger zone',
  'profile.saved': 'Profile saved.',
  'profile.avatarRules':
    'Accepts {types}, up to {size} MB. Photos are cropped square and resized before upload.',
  'profile.removePhotoHint':
    'Your picture is removed and your initials are shown instead. You can upload a new one at any time.',
  'profile.noPhotoYet': 'You have not set a profile photo.',
  'profile.removePhotoConfirmTitle': 'Remove your profile photo?',
  'profile.removePhotoConfirmBody':
    'Your photo is removed from your profile. You can upload another one at any time.',
  'people.blockConfirmLabel': 'Block {name}',
  'people.requestCancelled': 'Friend request cancelled.',
  'group.leave.confirmTitle': 'Leave “{name}”?',
  'group.leave.confirmNamed': 'You will leave “{name}” and stop getting its messages.',

  // auth.* / profile.* — OAuth, Email OTP & validators (FR-1.1, FR-1.2, FR-1.3).
  'auth.displayNamePlaceholder': 'Your name (optional)',
  'auth.continueWithGoogle': 'Continue with Google',
  'auth.redirectingToGoogle': 'Redirecting to Google…',
  'auth.useEmailCode': 'Email me a one-time code',
  'auth.usePasswordInstead': 'Use password instead',
  'auth.otpTagline': 'Enter your email to receive a 6-digit login code.',
  'auth.otpVerifyTagline': 'Enter the 6-digit code sent to {email}.',
  'auth.sendCode': 'Send code',
  'auth.sendingCode': 'Sending code…',
  'auth.otpCode': 'One-time code',
  'auth.otpCodePlaceholder': '123456',
  'auth.verifyCode': 'Verify code',
  'auth.verifyingCode': 'Verifying…',
  'auth.codeSentNotice': 'If that address can receive mail, a 6-digit code is on its way.',
  'auth.resendCode': 'Send a new code',
  'auth.error.invalidEmail': 'Enter a valid email address.',
  'auth.error.passwordRequired': 'Enter your password.',
  'auth.error.passwordTooShort': 'Password must be at least 8 characters.',
  'auth.error.passwordTooLong': 'Password must be at most 72 characters.',
  'auth.error.passwordMissingLetter': 'Password must include at least one letter.',
  'auth.error.passwordMissingDigit': 'Password must include at least one digit.',
  'auth.error.invalidDisplayName': 'Display name must be 1–50 characters.',
  'auth.error.invalidOtpCode': 'Enter the 6-digit code from your email.',
  'auth.error.invalidCredentials': 'Incorrect email or password.',
  'auth.error.emailNotConfirmed':
    'Your email is not confirmed yet. Open the confirmation link we emailed you, then sign in.',
  'auth.error.invalidOtp': 'That code is wrong or has expired. Check the latest email, or send a new code.',
  'auth.error.rateLimited': 'Too many attempts. Wait a minute, then try again.',
  'auth.error.network': 'Could not reach the server. Check your connection and try again.',
  'auth.error.emailTaken': 'An account with this email already exists. Sign in instead.',
  'auth.error.signUpFailed': 'Could not create your account. Try again.',
  'profile.displayNameInvalid': 'Display name must be 1–50 characters.',

  // auth.* / profile.* — password reset & change password (FR-1.4, FR-1.7).
  'auth.forgotPassword': 'Forgot password?',
  'auth.forgotTagline': 'Enter your email and we will send a link to reset your password.',
  'auth.sendResetLink': 'Send reset link',
  'auth.sendingResetLink': 'Sending link…',
  'auth.resetLinkSentNotice': 'If an account exists for that email, we sent a password reset link.',
  'auth.backToSignIn': 'Back to sign in',
  'auth.resetPasswordTagline': 'Choose a new password for your account.',
  'auth.newPassword': 'New password',
  'auth.confirmPassword': 'Confirm new password',
  'auth.updatePassword': 'Set new password',
  'auth.updatingPassword': 'Setting password…',
  'auth.error.passwordMismatch': 'Passwords do not match.',
  'auth.error.passwordUnchanged': 'New password must be different from your current password.',
  'auth.error.passwordUpdateFailed': 'Could not update your password. Request a new link and try again.',
  'profile.passwordSection': 'Change password',
  'profile.currentPassword': 'Current password',
  'profile.newPassword': 'New password',
  'profile.confirmPassword': 'Confirm new password',
  'profile.changePassword': 'Change password',
  'profile.changingPassword': 'Changing password…',
  'profile.passwordChanged': 'Password updated.',
  'profile.error.currentPasswordRequired': 'Enter your current password.',
  'profile.error.currentPasswordWrong': 'Current password is incorrect.',
  'profile.error.passwordUpdateFailed': 'Could not change your password. Try again.',
  'profile.oauthPasswordHint':
    'You signed in with Google; set a password with “Forgot password?” on the sign-in screen to enable password sign-in.',

  // ai.* — E18 Summarize & translate on demand (FR-10, D-142, D-143).
  'ai.translate.action': 'Translate',
  'ai.translate.translating': 'Translating…',
  'ai.translate.showOriginal': 'Show original',
  'ai.translate.sameLanguage': 'Already in this language.',
  'ai.summarize.action': 'Summarize',
  'ai.summarize.label': 'Summarize conversation',
  'ai.summarize.unreadBanner': 'Summarize unread ({count})',
  'ai.summarize.dismissBanner': 'Dismiss summary suggestion',
  'ai.summarize.title': 'Conversation summary',
  'ai.summarize.basedOn_one': 'Based on {count} message',
  'ai.summarize.basedOn_other': 'Based on {count} messages',
  'ai.summarize.loading': 'Summarizing…',
  'ai.summarize.close': 'Close summary',
  'ai.summarize.truncated': 'Partial (length limit)',
  'ai.badge.generated': 'AI-generated',
  'ai.badge.cached': 'Cached',
  'ai.lang.vi': 'VI',
  'ai.lang.en': 'EN',
  'ai.lang.switchTo': 'Switch language to {lang}',
  'ai.consent.title': 'AI Data Processing Notice',
  'ai.consent.version': 'Notice version: {version}',
  'ai.consent.agree': 'I Agree',
  'ai.consent.agreeing': 'Saving…',
  'ai.consent.cancel': 'Cancel',
  'ai.error.rateLimitUserDaily': 'Daily AI limit reached. Resets at {resetTime}.',
  'ai.error.rateLimitGlobal': 'AI service budget reached. Try again at {resetTime}.',
  'ai.error.rateLimitGeneric': 'Too many AI requests. Please try again later.',
  'ai.error.unavailable': 'AI features are temporarily unavailable.',
  'ai.error.consentRequired': 'Please agree to the updated AI notice first.',
  'ai.error.retry': 'Retry',
  'ai.status.summaryReady': 'Conversation summary ready',
  'ai.status.summaryFailed': 'Could not summarize conversation',
  'ai.status.translationReady': 'Message translation ready',
  'ai.status.translationFailed': 'Could not translate message',
  // Pages layout — the two-pane Contacts and the Settings layout.
  'contacts.menuLabel': 'Contacts sections',
  'contacts.friends': 'Friends',
  'contacts.selectPrompt': 'Select a contact',
  'contacts.selectHint': 'Pick someone from the list to see their profile and start a conversation.',
  'contacts.back': 'Back to contacts',
  'profile.nav.label': 'Settings sections',
  'profile.section.appearance': 'Appearance and language',
  'stats.section.overview': 'Overview',
  'stats.section.trends': 'Trends',
};

export type MessageKey = keyof typeof en;
