import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { api, apiErrorMessage, BagWallet, Dashboard, USER_UNEXPECTED_RESPONSE } from "@/src/api";
import { useAuth } from "@/src/context/AuthContext";
import { useWorkingDate } from "@/src/context/WorkingDateContext";
import { storage } from "@/src/utils/storage";
import { dashboardCacheKey, isDashboardPayload } from "@/src/utils/dashboard-data";
import { useShopLiveRefresh } from "@/src/hooks/use-shop-live-refresh";
import { colors, font, money, spacing } from "@/src/theme";
import { DatePickerModal } from "@/src/components/DatePickerModal";

type DashboardCache = {
  shop_id: string;
  date: string;
  data: Dashboard;
  wallet: BagWallet | null;
  fetchedAt: string;
};

export default function Home() {
  const { session } = useAuth();
  const router = useRouter();
  const { workingDate, workingDateISO, displayDate, isWorkingToday, setWorkingDate } = useWorkingDate();
  const [data, setData] = useState<Dashboard | null>(null);
  const [wallet, setWallet] = useState<BagWallet | null>(null);
  const [partyCounts, setPartyCounts] = useState<{ farmers: number; vendors: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [dataDate, setDataDate] = useState<string | null>(null);
  const [showPicker, setShowPicker] = useState(false);
  const loadGen = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const dataDateRef = useRef<string | null>(null);
  const walletRef = useRef<BagWallet | null>(null);
  const isOwner = session?.role === "owner";
  const bagBalanceOn = !!wallet && wallet.purchase_enabled !== false;
  const shopId = session?.shop_id || "";

  useEffect(() => {
    dataDateRef.current = dataDate;
  }, [dataDate]);

  useEffect(() => {
    walletRef.current = wallet;
  }, [wallet]);

  useEffect(() => {
    if (dataDateRef.current && dataDateRef.current !== workingDateISO) {
      setData(null);
      setDataDate(null);
      dataDateRef.current = null;
      setStale(false);
    }
  }, [workingDateISO]);

  useEffect(() => {
    // Never keep another shop's in-memory dashboard figures.
    setData(null);
    setWallet(null);
    walletRef.current = null;
    setPartyCounts(null);
    setDataDate(null);
    dataDateRef.current = null;
    setLoadError(null);
    setStale(false);
  }, [shopId]);

  const applyCache = useCallback(async (day: string, gen: number) => {
    if (!shopId) return false;
    const raw = await storage.getItem<string>(dashboardCacheKey(shopId), "");
    if (!raw || gen !== loadGen.current) return false;
    let cached: DashboardCache | null = null;
    try {
      cached = JSON.parse(raw) as DashboardCache;
    } catch {
      return false;
    }
    if (!cached || cached.shop_id !== shopId || !isDashboardPayload(cached.data)) return false;
    setPartyCounts({
      farmers: cached.data.total_farmers,
      vendors: cached.data.total_vendors,
    });
    if (cached.date === day) {
      setData(cached.data);
      setWallet(isOwner ? cached.wallet : null);
      walletRef.current = isOwner ? cached.wallet : null;
      setDataDate(cached.date);
      dataDateRef.current = cached.date;
      setStale(true);
      return true;
    }
    // Different date: keep shop-wide farmer/vendor counts, do not reuse another day's totals.
    if (dataDateRef.current !== day) {
      setData(null);
      setDataDate(null);
      dataDateRef.current = null;
    }
    return false;
  }, [shopId, isOwner]);

  const load = useCallback(async (iso?: string, quiet = false) => {
    const day = iso || workingDateISO;
    const gen = ++loadGen.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      if (!quiet) setLoading(true);
      setLoadError(null);
      await applyCache(day, gen);
      if (gen !== loadGen.current) return;
      const dashReq = api.get<unknown>(`/dashboard?date=${day}`, {
        signal: controller.signal,
        timeoutMs: 60_000,
      });
      const walletReq = session?.role === "owner"
        ? api.get<BagWallet>("/billing/wallet", { signal: controller.signal, timeoutMs: 60_000 })
            .then((w) => ({ ok: true as const, wallet: w }))
            .catch(() => ({ ok: false as const, wallet: null }))
        : Promise.resolve({ ok: true as const, wallet: null });
      const [raw, walletResult] = await Promise.all([dashReq, walletReq]);
      if (gen !== loadGen.current) return;
      if (!isDashboardPayload(raw)) {
        throw { status: 0, code: "UNEXPECTED", detail: USER_UNEXPECTED_RESPONSE };
      }
      const d = raw;
      setData(d);
      setPartyCounts({ farmers: d.total_farmers, vendors: d.total_vendors });
      const nextWallet = session?.role === "owner"
        ? (walletResult.ok ? walletResult.wallet : walletRef.current)
        : null;
      setWallet(nextWallet);
      walletRef.current = nextWallet;
      setDataDate(day);
      dataDateRef.current = day;
      setStale(false);
      if (shopId) {
        void storage.setItem(dashboardCacheKey(shopId), JSON.stringify({
          shop_id: shopId,
          date: day,
          data: d,
          wallet: nextWallet,
          fetchedAt: new Date().toISOString(),
        } satisfies DashboardCache));
      }
    } catch (e: any) {
      if (gen !== loadGen.current) return;
      if (e?.code === "ABORTED") return;
      setLoadError(apiErrorMessage(e, "Unable to load dashboard"));
      if ((e?.status === 401 || e?.status === 403) && e?.code !== "UNEXPECTED") {
        // A rejected session must not keep showing cached figures.
        setData(null);
        setWallet(null);
        walletRef.current = null;
        setPartyCounts(null);
        setDataDate(null);
        dataDateRef.current = null;
        setStale(false);
        if (shopId) void storage.removeItem(dashboardCacheKey(shopId));
        return;
      }
      setStale(true);
      if (dataDateRef.current !== day) {
        setData(null);
      }
    } finally {
      if (!quiet && gen === loadGen.current) setLoading(false);
    }
  }, [workingDateISO, session?.role, shopId, applyCache]);

  useFocusEffect(useCallback(() => {
    if (shopId) load();
    return () => {
      loadGen.current += 1;
      abortRef.current?.abort();
      setLoading(false);
    };
  }, [load, shopId]));

  useShopLiveRefresh(!!shopId, () => { void load(undefined, true); });

  const onApplyDate = (d: Date | null) => {
    setShowPicker(false);
    if (d) setWorkingDate(d);
  };

  return (
    <SafeAreaView style={styles.root} edges={["top"]}>
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.hello}>
            {session?.role === "counter" ? "COUNTER" : "OWNER"} · {session?.display_name}
          </Text>
          <Text style={styles.shop} numberOfLines={1} testID="home-shop-name">{session?.shop_name || "—"}</Text>
        </View>
        <Pressable style={styles.dateBox} onPress={() => setShowPicker(true)} testID="home-date-picker">
          <Text style={styles.dateLabel}>{isWorkingToday ? "TODAY" : "WORKING DATE"}</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Text style={styles.dateValue}>{displayDate}</Text>
            <Ionicons name="calendar-outline" size={14} color={colors.onSurface} />
          </View>
        </Pressable>
      </View>

      {showPicker ? (
        <DatePickerModal
          visible={showPicker}
          value={workingDate}
          onCancel={() => setShowPicker(false)}
          onApply={onApplyDate}
          title="WORKING DATE"
          maximumDate={new Date(2100, 11, 31)}
        />
      ) : null}

      <ScrollView
        contentContainerStyle={{ padding: spacing.lg, paddingBottom: 140 }}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => load()} tintColor={colors.brandPrimary} />}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.sectionLabel}>{isWorkingToday ? "Today · Snapshot" : `${displayDate} · Snapshot`}</Text>
        {loading && !data ? (
          <Text style={styles.loadNote} testID="dashboard-loading">Loading figures…</Text>
        ) : null}
        {loadError ? (
          <Text style={styles.loadNote} testID="dashboard-load-error">{loadError}</Text>
        ) : null}
        {stale && data && dataDate === workingDateISO ? (
          <Text style={styles.loadNote} testID="dashboard-stale">
            Showing last loaded figures for {dataDate}. Pull to refresh.
          </Text>
        ) : null}
        {!stale && data && dataDate === workingDateISO ? (
          <Text style={styles.loadNote} testID="dashboard-live">Figures update automatically while this screen is open.</Text>
        ) : null}

        <View style={styles.kpiGrid}>
          {isOwner ? (
            <>
              <KPI big label="Farmer Payout" value={kpiMoney(data?.today_farmer_payout, !!data)} accent testID="kpi-payout" />
              <KPI label="Gross" value={kpiMoney(data?.today_gross, !!data)} testID="kpi-gross" />
            </>
          ) : null}
          <KPI label="Pattis" value={kpiCount(data?.today_pattis, !!data)} testID="kpi-pattis" />
          <KPI label="Lots" value={kpiCount(data?.today_lots, !!data)} testID="kpi-lots" />
          <KPI label="Bags" value={kpiCount(data?.today_bags, !!data)} testID="kpi-bags" />
          <KPI label="Pending" value={kpiCount(data?.today_pending, !!data)} accent={!!data && (data.today_pending ?? 0) > 0} testID="kpi-pending" />
        </View>

        {/* Free Bags claim stays available even when Admin disables bag purchase. */}
        {isOwner && wallet && (wallet.free_available_to_claim || 0) > 0 ? (
          <>
            <Text style={[styles.sectionLabel, { marginTop: spacing.xl }]}>Free Bags</Text>
            <Pressable
              style={styles.freeClaimHome}
              onPress={() => router.push({ pathname: "/billing", params: { tab: "free" } })}
              testID="home-free-bags-claim"
            >
              <Text style={styles.freeClaimHomeTitle}>
                🎁 You have received {wallet.free_available_to_claim!.toLocaleString()} free bags
              </Text>
              <Text style={styles.freeClaimHomeSub}>Claim them now to add them to your Bag Balance.</Text>
              <Text style={styles.freeClaimHomeCta}>CLAIM FREE BAGS →</Text>
            </Pressable>
          </>
        ) : null}

        {/* Bag Balance purchase card — hidden when Admin disables bag purchase. */}
        {isOwner && wallet && bagBalanceOn ? (
          <>
            <Text style={[styles.sectionLabel, { marginTop: spacing.xl }]}>Bag Balance</Text>
            <Pressable
              style={styles.bagCard}
              onPress={() => router.push("/billing")}
              testID="home-bag-wallet"
            >
              <Text style={styles.bagAvailLabel}>TOTAL AVAILABLE</Text>
              <Text style={styles.bagAvailValue}>{wallet.total_available.toLocaleString()} BAGS</Text>
              {wallet.low_balance ? (
                <Text style={styles.bagWarn}>Only {wallet.total_available} bags remaining.</Text>
              ) : null}
              <Text style={styles.bagLine}>
                POOL {(wallet.free_allocated + wallet.purchased_bags).toLocaleString()} · USED {(wallet.free_used + wallet.purchased_used).toLocaleString()} · REMAINING {wallet.total_available.toLocaleString()}
              </Text>
              <Text style={styles.bagLine}>
                FREE {wallet.free_used.toLocaleString()} / {wallet.free_allocated.toLocaleString()} · PURCHASED {wallet.purchased_used.toLocaleString()} / {wallet.purchased_bags.toLocaleString()} · {money(wallet.price_per_bag)} / BAG
              </Text>
              <Text style={styles.bagCta}>PURCHASE BAGS →</Text>
            </Pressable>
          </>
        ) : null}

        {isOwner ? (
          <>
            <Text style={[styles.sectionLabel, { marginTop: spacing.xl }]}>Shop</Text>
            <View style={styles.kpiGrid}>
              <KPI label="Farmers" value={kpiCount(partyCounts?.farmers ?? data?.total_farmers, !!(partyCounts || data))} onPress={() => router.push("/(tabs)/directory")} testID="kpi-farmers" />
              <KPI label="Vendors" value={kpiCount(partyCounts?.vendors ?? data?.total_vendors, !!(partyCounts || data))} onPress={() => router.push("/vendors")} testID="kpi-vendors" />
            </View>
          </>
        ) : (
          <>
            <Text style={[styles.sectionLabel, { marginTop: spacing.xl }]}>Vendors</Text>
            <View style={styles.kpiGrid}>
              <KPI label="Vendors" value={kpiCount(partyCounts?.vendors ?? data?.total_vendors, !!(partyCounts || data))} onPress={() => router.push("/vendors")} testID="kpi-vendors" />
            </View>
          </>
        )}

        <Text style={[styles.sectionLabel, { marginTop: spacing.xl }]}>Driver</Text>
        <Pressable
          style={({ pressed }) => [styles.setDriverBtn, pressed && { opacity: 0.9 }]}
          onPress={() =>
            router.push({
              pathname: "/(tabs)/auction",
              params: { editDrivers: "1", source: "dashboard" },
            })
          }
          testID="quick-set-driver"
        >
          <Ionicons name="car-outline" size={22} color={colors.onBrandPrimary} />
          <View style={{ flex: 1 }}>
            <Text style={styles.setDriverTitle}>SET DRIVER</Text>
            <Text style={styles.setDriverSub}>Driver Day Setup · lot ranges for {displayDate}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.onBrandPrimary} />
        </Pressable>

        {/* Cash Book — owner only; full CREDIT/DEBIT UI lives on /cash-book */}
        {isOwner ? (
          <>
            <Text style={[styles.sectionLabel, { marginTop: spacing.xl }]}>Cash Book</Text>
            <Pressable
              style={({ pressed }) => [styles.cashBookCard, pressed && { backgroundColor: colors.surfaceSecondary }]}
              onPress={() => router.push("/cash-book")}
              testID="home-cash-book"
            >
              <View style={styles.cashBookIconBox}>
                <Ionicons name="wallet-outline" size={28} color={colors.onSurface} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.cashBookTitle}>CASH BOOK</Text>
                <Text style={styles.cashBookDesc}>Credit & debit entries by selected date</Text>
              </View>
              <Ionicons name="chevron-forward" size={22} color={colors.muted} />
            </Pressable>
          </>
        ) : null}

        <Text style={[styles.sectionLabel, { marginTop: spacing.xl }]}>Quick Actions</Text>
        <View style={styles.quickRow}>
          <QuickTile icon="search-outline" label="Search" onPress={() => router.push("/search")} testID="quick-search" />
          <QuickTile icon="qr-code-outline" label="Scan Patti" onPress={() => router.push("/scan")} testID="quick-scan" />
          <QuickTile icon="add-circle-outline" label="Create Action Diary" onPress={() => router.push("/action-diary")} testID="quick-action-diary" />
          <QuickTile icon="document-text-outline" label="Patti Details" onPress={() => router.push("/(tabs)/history")} testID="quick-pattis" />
          <QuickTile icon="cash-outline" label="Vendors" onPress={() => router.push("/vendors")} testID="quick-vendors" />
          <QuickTile icon="grid-outline" label="Chart" onPress={() => router.push("/chart" as any)} testID="quick-chart" />
          {isOwner && <QuickTile icon="book-outline" label="Account Ledger" onPress={() => router.push("/account-ledger")} testID="quick-ledger" />}
          {isOwner && bagBalanceOn && <QuickTile icon="bag-handle-outline" label="Bag Balance" onPress={() => router.push("/billing")} testID="quick-billing" />}
        </View>
      </ScrollView>

      <Pressable
        style={({ pressed }) => [styles.fab, { opacity: pressed ? 0.85 : 1 }]}
        onPress={() => router.push("/action-diary")}
        testID="home-create-diary-fab"
      >
        <Ionicons name="add-circle" size={20} color={colors.onBrandPrimary} />
        <Text style={styles.fabText}>CREATE ACTION DIARY</Text>
      </Pressable>
    </SafeAreaView>
  );
}

function kpiCount(value: number | undefined, ready: boolean): string {
  if (!ready || value === undefined || value === null) return "—";
  return String(value);
}

function kpiMoney(value: number | undefined, ready: boolean): string {
  if (!ready || value === undefined || value === null) return "—";
  return money(value);
}

function KPI({ label, value, big, accent, onPress, testID }: { label: string; value: string; big?: boolean; accent?: boolean; onPress?: () => void; testID?: string }) {
  const C: any = onPress ? Pressable : View;
  return (
    <C
      testID={testID}
      onPress={onPress}
      style={[styles.kpi, big && styles.kpiBig, accent && { backgroundColor: colors.surfaceInverse, borderColor: colors.surfaceInverse }]}
    >
      <Text style={[styles.kpiLabel, accent && { color: "#9CA3AF" }]}>{label}</Text>
      <Text style={[styles.kpiValue, big && styles.kpiValueBig, accent && { color: colors.onSurfaceInverse }]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
    </C>
  );
}

function QuickTile({ icon, label, onPress, testID }: { icon: any; label: string; onPress?: () => void; testID?: string }) {
  return (
    <Pressable style={({ pressed }) => [styles.quickTile, pressed && { backgroundColor: colors.surfaceSecondary }]} onPress={onPress} testID={testID}>
      <Ionicons name={icon} size={22} color={colors.onSurface} />
      <Text style={styles.quickLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  header: {
    flexDirection: "row", alignItems: "flex-end", gap: spacing.md,
    paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.md,
    borderBottomWidth: 2, borderBottomColor: colors.borderStrong, backgroundColor: colors.surface,
  },
  hello: { fontSize: 11, letterSpacing: 1.5, color: colors.muted, textTransform: "uppercase", fontFamily: font.display, fontWeight: "800" },
  shop: { fontSize: 24, fontWeight: "900", color: colors.onSurface, fontFamily: font.display, letterSpacing: -0.3 },
  dateBox: { borderWidth: 2, borderColor: colors.borderStrong, paddingHorizontal: 10, paddingVertical: 6, alignItems: "flex-end" },
  dateLabel: { fontSize: 9, fontFamily: font.display, letterSpacing: 1, color: colors.muted, fontWeight: "800" },
  dateValue: { fontSize: 13, fontFamily: font.mono, color: colors.onSurface, fontWeight: "700" },
  sectionLabel: { fontSize: 11, letterSpacing: 2, color: colors.muted, textTransform: "uppercase", marginBottom: spacing.sm, fontFamily: font.display, fontWeight: "800" },
  loadNote: { fontSize: 12, color: colors.muted, fontFamily: font.display, marginBottom: spacing.sm, fontWeight: "600" },
  kpiGrid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  kpi: {
    flexBasis: "48%", flexGrow: 1, borderWidth: 2, borderColor: colors.borderStrong,
    padding: spacing.md, minHeight: 88, justifyContent: "space-between", backgroundColor: colors.surface,
  },
  kpiBig: { flexBasis: "100%", minHeight: 120 },
  kpiLabel: { fontSize: 11, letterSpacing: 1.5, textTransform: "uppercase", color: colors.muted, fontFamily: font.display, fontWeight: "800" },
  kpiValue: { fontSize: 22, fontWeight: "800", color: colors.onSurface, fontFamily: font.mono },
  kpiValueBig: { fontSize: 32 },
  setDriverBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: colors.brandPrimary,
    borderWidth: 2,
    borderColor: colors.brand,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    minHeight: 64,
  },
  setDriverTitle: {
    color: colors.onBrandPrimary,
    fontFamily: font.display,
    fontWeight: "900",
    letterSpacing: 1.2,
    fontSize: 15,
  },
  setDriverSub: {
    color: colors.onBrandPrimary,
    opacity: 0.9,
    fontFamily: font.display,
    fontWeight: "600",
    fontSize: 12,
    marginTop: 2,
  },
  quickRow: { flexDirection: "row", gap: spacing.sm, flexWrap: "wrap" },
  quickTile: {
    flexBasis: "31%", flexGrow: 1, borderWidth: 2, borderColor: colors.borderStrong, padding: spacing.md,
    alignItems: "center", justifyContent: "center", gap: 6, minHeight: 78,
  },
  quickLabel: { fontSize: 11, fontFamily: font.display, fontWeight: "800", letterSpacing: 1, color: colors.onSurface, textTransform: "uppercase", textAlign: "center" },
  fab: {
    position: "absolute", left: spacing.lg, right: spacing.lg, bottom: spacing.lg + 62,
    backgroundColor: colors.brandPrimary, borderWidth: 2, borderColor: colors.brand,
    paddingVertical: 16, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8,
  },
  fabText: { color: colors.onBrandPrimary, fontFamily: font.display, fontWeight: "900", letterSpacing: 1, fontSize: 14 },
  bagCard: {
    borderWidth: 2, borderColor: colors.borderStrong, padding: spacing.md, gap: 4, backgroundColor: colors.surface,
  },
  freeClaimHome: {
    borderWidth: 2,
    borderColor: colors.brandPrimary,
    backgroundColor: colors.brandSecondary,
    padding: spacing.md,
    marginBottom: spacing.sm,
    gap: 4,
  },
  freeClaimHomeTitle: { fontSize: 14, fontWeight: "900", fontFamily: font.display, color: colors.onBrandSecondary },
  freeClaimHomeSub: { fontSize: 12, fontFamily: font.display, color: colors.onBrandSecondary },
  freeClaimHomeCta: {
    marginTop: 6,
    fontSize: 12,
    letterSpacing: 1,
    fontWeight: "900",
    fontFamily: font.display,
    color: colors.brandPrimary,
  },
  bagAvailLabel: { fontSize: 11, letterSpacing: 1.5, color: colors.muted, fontFamily: font.display, fontWeight: "800" },
  bagAvailValue: { fontSize: 26, fontWeight: "900", fontFamily: font.mono, color: colors.onSurface },
  bagWarn: { fontSize: 13, color: "#B45309", fontFamily: font.display, fontWeight: "700", marginTop: 2 },
  bagLine: { fontSize: 12, color: colors.onSurface, fontFamily: font.mono, marginTop: 2 },
  bagCta: { marginTop: 8, fontSize: 12, letterSpacing: 1, fontWeight: "900", fontFamily: font.display, color: colors.brandPrimary },
  cashBookCard: {
    flexDirection: "row", alignItems: "center", gap: spacing.md,
    borderWidth: 2, borderColor: colors.borderStrong, padding: spacing.md, backgroundColor: colors.surface,
  },
  cashBookIconBox: {
    width: 52, height: 52, borderWidth: 2, borderColor: colors.borderStrong,
    alignItems: "center", justifyContent: "center",
  },
  cashBookTitle: { fontSize: 15, fontWeight: "900", fontFamily: font.display, letterSpacing: 0.8, color: colors.onSurface },
  cashBookDesc: { fontSize: 12, color: colors.muted, fontFamily: font.display, marginTop: 2, fontWeight: "600" },
});
