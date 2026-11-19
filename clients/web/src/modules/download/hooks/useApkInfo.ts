import { useEffect, useState } from 'react';
import type { ApkInfo } from '@web/modules/download/model/apkInfo';
import { fetchApkInfo } from '@web/modules/download/services/apkInfoService';

/** `undefined` while loading, `null` when no app is published (or `enabled` is off), else the info. */
export function useApkInfo(enabled = true): ApkInfo | null | undefined {
  const [info, setInfo] = useState<ApkInfo | null | undefined>(undefined);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void fetchApkInfo().then((next) => {
      if (live) setInfo(next);
    });
    return () => {
      live = false;
    };
  }, [enabled]);
  return enabled ? info : null;
}
