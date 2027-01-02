import { useCallback, useRef } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";

import { api } from "@/src/api";

/** Shop screens reload when another device saves, within a few seconds. */
export const SHOP_SYNC_POLL_MS = 5000;

type RevisionOut = { shop_id: string; revision: string };

/** Only the focused screen may poll. A later focus replaces the previous owner. */
let pollOwner = 0;

export function useShopLiveRefresh(enabled: boolean, reload: () => void) {
  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  useFocusEffect(useCallback(() => {
    if (!enabled) return undefined;
    const owner = ++pollOwner;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;
    let revision: string | null = null;
    let delay = SHOP_SYNC_POLL_MS;

    const ownsPoll = () => !stopped && pollOwner === owner;

    const stopTimer = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };

    const check = async (forceReload: boolean) => {
      if (!ownsPoll() || inFlight) return;
      if (AppState.currentState !== "active") return;
      inFlight = true;
      try {
        const row = await api.get<RevisionOut>("/sync/revision", { retries: 0, timeoutMs: 15_000 });
        if (!ownsPoll()) return;
        delay = SHOP_SYNC_POLL_MS;
        const changed = revision != null && row.revision !== revision;
        revision = row.revision;
        if (forceReload || changed) reloadRef.current();
      } catch (e: any) {
        if (!ownsPoll()) return;
        // Keep the last successful figures. Back off so a 429 is not retried immediately.
        if (e?.status === 429) {
          const wait = typeof e?.retryAfterMs === "number" ? e.retryAfterMs : 15_000;
          delay = Math.min(60_000, Math.max(SHOP_SYNC_POLL_MS, wait));
        } else {
          delay = Math.min(30_000, delay * 2);
        }
      } finally {
        inFlight = false;
      }
    };

    const schedule = () => {
      stopTimer();
      if (!ownsPoll() || AppState.currentState !== "active") return;
      timer = setTimeout(async () => {
        await check(false);
        schedule();
      }, delay);
    };

    void check(false);
    schedule();
    const sub = AppState.addEventListener("change", (state) => {
      if (!ownsPoll()) return;
      if (state !== "active") {
        stopTimer();
        return;
      }
      delay = SHOP_SYNC_POLL_MS;
      void check(true);
      schedule();
    });
    return () => {
      stopped = true;
      stopTimer();
      sub.remove();
    };
  }, [enabled]));
}
