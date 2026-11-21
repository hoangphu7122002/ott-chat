/**
 * The platform edge of "Android notification settings" (FR-8.7, D-193): the in-repo native plugin
 * `NotificationChannels` (`clients/mobile/android/.../NotificationChannelsPlugin.java`). Imported
 * dynamically so a web or PWA bundle never loads a native bridge. Never throws: a failure is `false`.
 */
export async function openAndroidNotificationSettings(): Promise<boolean> {
  try {
    const { registerPlugin } = await import('@capacitor/core');
    const raw = registerPlugin<{ openSettings(options?: { channelId?: string }): Promise<void> }>(
      'NotificationChannels',
    );
    await raw.openSettings();
    return true;
  } catch {
    return false;
  }
}
