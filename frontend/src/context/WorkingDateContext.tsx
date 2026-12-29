import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";

import { storage } from "@/src/utils/storage";
import {
  WORKING_DATE_KEY,
  formatDisplayDate,
  isToday,
  parseISODate,
  startOfDay,
  toISODate,
  todayDate,
  todayISO,
} from "@/src/utils/date";

type WorkingDateState = {
  /** Selected working calendar day (local midnight). */
  workingDate: Date;
  /** YYYY-MM-DD for API calls. */
  workingDateISO: string;
  displayDate: string;
  isWorkingToday: boolean;
  setWorkingDate: (d: Date) => void;
};

const Ctx = createContext<WorkingDateState | null>(null);

export function WorkingDateProvider({ children }: { children: React.ReactNode }) {
  // Fresh launch always starts on today's Asia/Kolkata date.
  const [workingDate, setWorkingDateState] = useState<Date>(() => todayDate());
  /** When true, midnight / foreground rollover advances the working date to the new today. */
  const followsTodayRef = useRef(true);
  const lastTodayISORef = useRef(todayISO());

  const applyToday = useCallback(() => {
    const next = todayDate();
    setWorkingDateState(next);
    followsTodayRef.current = true;
    lastTodayISORef.current = todayISO();
    void storage.removeItem(WORKING_DATE_KEY);
  }, []);

  const maybeRollToToday = useCallback(() => {
    const nowToday = todayISO();
    if (nowToday === lastTodayISORef.current) return;
    lastTodayISORef.current = nowToday;
    // Only auto-advance when the user was working on "today". Historical dates stay put
    // during the active session.
    if (followsTodayRef.current) {
      setWorkingDateState(todayDate());
    }
  }, []);

  useEffect(() => {
    // Drop any previously persisted historical date so a relaunch cannot stay on an old day.
    void storage.removeItem(WORKING_DATE_KEY);
    applyToday();
  }, [applyToday]);

  useEffect(() => {
    const onChange = (status: AppStateStatus) => {
      if (status === "active") maybeRollToToday();
    };
    const sub = AppState.addEventListener("change", onChange);
    const timer = setInterval(maybeRollToToday, 60_000);
    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, [maybeRollToToday]);

  const setWorkingDate = useCallback((d: Date) => {
    const next = startOfDay(d);
    setWorkingDateState(next);
    followsTodayRef.current = isToday(next);
    lastTodayISORef.current = todayISO();
    // Persist only for diagnostics / account cleanup; launch ignores a stale saved day.
    void storage.setItem(WORKING_DATE_KEY, toISODate(next));
  }, []);

  const value = useMemo<WorkingDateState>(() => ({
    workingDate,
    workingDateISO: toISODate(workingDate),
    displayDate: formatDisplayDate(workingDate),
    isWorkingToday: isToday(workingDate),
    setWorkingDate,
  }), [workingDate, setWorkingDate]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWorkingDate(): WorkingDateState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useWorkingDate must be used within WorkingDateProvider");
  return ctx;
}
