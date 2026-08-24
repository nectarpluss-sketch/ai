import React, { useCallback, useEffect, useMemo, useState } from "react";
import { View, Text, Pressable, StyleSheet, ActivityIndicator, ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Feather, Ionicons } from "@expo/vector-icons";

import { Screen } from "@/src/components/ui";
import { COLORS, BRAND_GRADIENT, FONTS, RADIUS, glowShadow, panelShadow } from "@/src/theme/colors";
import { useAuth } from "@/src/context/AuthContext";
import { api } from "@/src/api/client";

type Plan = {
  id: string;
  code: string;
  name: string;
  price_usd: number;
  credits: number;
  duration_days: number;
  features_ar: string[];
  order: number;
};

type SubStatus = {
  requests: any[];
  active: any | null;
};

/**
 * Upgrade screen — shows PRO/PREMIUM plans + estimated operations remaining.
 * Reached from the video/images screens when credits are insufficient, or
 * from library → "طلب اشتراك" button. Credits are added ONLY server-side
 * when Admin approves — this screen never grants credits itself.
 */
export default function UpgradeScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();
  const params = useLocalSearchParams<{ needed?: string; reason?: string; from?: string }>();

  const [plans, setPlans] = useState<Plan[]>([]);
  const [status, setStatus] = useState<SubStatus | null>(null);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setBusy(true);
      const [ps, st] = await Promise.all([
        api<Plan[]>("/api/plans"),
        api<SubStatus>("/api/subscriptions/my"),
      ]);
      setPlans(ps);
      setStatus(st);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const pending = useMemo(() => (status?.requests || []).find((r: any) => r.status === "pending"), [status]);
  const activeSub = status?.active;

  const needed = Number(params?.needed || 0);
  const reason = String(params?.reason || "");

  const onRequest = (plan: Plan) => {
    if (pending) return; // rate-limited by backend anyway
    router.push({ pathname: "/subscribe", params: { code: plan.code } } as any);
  };

  return (
    <Screen>
      <View style={{ paddingTop: insets.top }}>
        <View style={styles.header}>
          <Pressable testID="upgrade-back" onPress={() => router.canGoBack() ? router.back() : router.replace("/")} hitSlop={8} style={styles.backBtn}>
            <Feather name="chevron-right" size={20} color={COLORS.foreground} />
          </Pressable>
          <View style={{ flex: 1, alignItems: "center" }}>
            <View style={styles.titleRow}>
              <LinearGradient colors={BRAND_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.titleBadge, glowShadow]}>
                <Ionicons name="rocket" size={16} color={COLORS.primaryForeground} />
              </LinearGradient>
              <Text style={styles.title}>ترقية الحساب</Text>
            </View>
            <Text style={styles.subtitle}>اختر الباقة المناسبة لك</Text>
          </View>
          <View style={styles.backBtn} />
        </View>
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 32 }} showsVerticalScrollIndicator={false}>
        {/* Context banner (only when navigated here due to insufficient credits) */}
        {needed > 0 && (
          <View style={[styles.contextBox, panelShadow]} testID="upgrade-context">
            <Feather name="alert-circle" size={16} color={COLORS.primary} />
            <View style={{ flex: 1 }}>
              <Text style={styles.contextTitle}>الرصيد غير كافٍ</Text>
              <Text style={styles.contextText}>
                تحتاج {needed} نقطة إضافية{reason ? ` لإكمال ${reason}` : ""}. 
                {typeof user?.credits === "number" ? ` رصيدك الحالي: ${user.credits}.` : ""}
              </Text>
            </View>
          </View>
        )}

        {/* Balance chip */}
        <View style={styles.balanceRow}>
          <View style={styles.balanceChip}>
            <Feather name="credit-card" size={14} color={COLORS.primary} />
            <Text style={styles.balanceText}>رصيدك: {user?.credits ?? 0} نقطة</Text>
          </View>
          {activeSub && (
            <View style={[styles.balanceChip, { backgroundColor: "rgba(52,203,206,0.14)" }]} testID="active-subscription">
              <Feather name="check-circle" size={14} color={COLORS.accent} />
              <Text style={[styles.balanceText, { color: COLORS.accent }]}>اشتراك نشط: {activeSub.plan_name}</Text>
            </View>
          )}
        </View>

        {pending && (
          <View style={[styles.pendingBox, panelShadow]} testID="pending-request">
            <View style={styles.pendingHead}>
              <Feather name="clock" size={16} color={COLORS.primary} />
              <Text style={styles.pendingTitle}>طلبك قيد المراجعة</Text>
            </View>
            <Text style={styles.pendingText}>
              لديك طلب اشتراك <Text style={{ color: COLORS.primary }}>{pending.plan_name}</Text> بانتظار موافقة الإدارة. سيتم إضافة {pending.credits} نقطة بعد التأكيد.
            </Text>
          </View>
        )}

        {busy && <ActivityIndicator color={COLORS.primary} style={{ marginTop: 24 }} />}
        {err && (
          <View style={styles.errorBox}><Text style={styles.errorText}>{err}</Text></View>
        )}

        {!busy && plans.map((p, i) => {
          const isPremium = p.code === "premium";
          const perCreditUsd = p.credits > 0 ? (p.price_usd / p.credits) : 0;
          // Estimate images (5 credits) and videos (100 credits for 8s @720p, rough)
          const imagesCount = Math.floor(p.credits / 5);
          const videosCount = Math.floor(p.credits / 100);
          return (
            <View key={p.code} style={[styles.planCard, panelShadow, isPremium && styles.planCardPremium]} testID={`plan-${p.code}`}>
              <View style={styles.planHead}>
                <LinearGradient
                  colors={isPremium ? [COLORS.accent, COLORS.brandStart] : BRAND_GRADIENT}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={[styles.planBadge, glowShadow]}
                >
                  <Ionicons name={isPremium ? "diamond" : "sparkles"} size={18} color={COLORS.primaryForeground} />
                </LinearGradient>
                <View style={{ flex: 1 }}>
                  <Text style={styles.planName}>{p.name}</Text>
                  <Text style={styles.planSubtitle}>${p.price_usd.toFixed(0)} / شهر · {p.credits.toLocaleString()} نقطة</Text>
                </View>
              </View>

              <View style={styles.metricsRow}>
                <View style={styles.metric}>
                  <Text style={styles.metricValue}>{p.credits.toLocaleString()}</Text>
                  <Text style={styles.metricLabel}>نقطة شهريًا</Text>
                </View>
                <View style={styles.metricDivider} />
                <View style={styles.metric}>
                  <Text style={styles.metricValue}>~{imagesCount.toLocaleString()}</Text>
                  <Text style={styles.metricLabel}>صورة تقريبًا</Text>
                </View>
                <View style={styles.metricDivider} />
                <View style={styles.metric}>
                  <Text style={styles.metricValue}>~{videosCount}</Text>
                  <Text style={styles.metricLabel}>فيديو تقريبًا</Text>
                </View>
              </View>

              <View style={{ marginTop: 12, gap: 8 }}>
                {(p.features_ar || []).map((f, idx) => (
                  <View key={idx} style={styles.featureRow}>
                    <Feather name="check-circle" size={14} color={isPremium ? COLORS.accent : COLORS.primary} />
                    <Text style={styles.featureText}>{f}</Text>
                  </View>
                ))}
              </View>

              <Pressable
                testID={`plan-request-${p.code}`}
                onPress={() => onRequest(p)}
                disabled={!!pending}
                style={({ pressed }) => [{ marginTop: 16, opacity: pending ? 0.5 : pressed ? 0.9 : 1 }]}
              >
                <LinearGradient
                  colors={isPremium ? [COLORS.accent, COLORS.brandStart] : BRAND_GRADIENT}
                  start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
                  style={styles.requestBtn}
                >
                  <Feather name="send" size={16} color={COLORS.primaryForeground} />
                  <Text style={styles.requestBtnText}>{pending ? "لديك طلب قيد المراجعة" : "طلب اشتراك"}</Text>
                </LinearGradient>
              </Pressable>

              <Text style={styles.priceHint}>
                ≈ {(perCreditUsd * 1000).toFixed(2)} سنت لكل ١٠٠٠ نقطة · تفعيل خلال ساعات بعد الموافقة
              </Text>
            </View>
          );
        })}

        <View style={styles.notesBox}>
          <Feather name="info" size={13} color={COLORS.mutedForeground} />
          <Text style={styles.notesText}>
            الدفع يدوي عبر واتساب/تحويل بنكي. بعد إرسال الطلب سيتم التواصل معك، ثم تُضاف النقاط تلقائيًا فور موافقة الإدارة.
          </Text>
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { height: 56, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, gap: 12 },
  backBtn: { width: 38, height: 38, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  titleBadge: { width: 28, height: 28, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" },
  title: { fontFamily: FONTS.extra, fontSize: 16, color: COLORS.foreground },
  subtitle: { fontFamily: FONTS.body, fontSize: 11, color: COLORS.mutedForeground, marginTop: 2 },
  contextBox: { marginTop: 16, flexDirection: "row", alignItems: "flex-start", gap: 10, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: "rgba(242,178,60,0.35)", backgroundColor: "rgba(242,178,60,0.10)", padding: 14 },
  contextTitle: { fontFamily: FONTS.bold, fontSize: 13, color: COLORS.foreground, textAlign: "right" },
  contextText: { marginTop: 4, fontFamily: FONTS.body, fontSize: 12, color: COLORS.mutedForeground, textAlign: "right", lineHeight: 18 },
  balanceRow: { marginTop: 16, flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "flex-end" },
  balanceChip: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "rgba(242,178,60,0.12)", paddingHorizontal: 12, paddingVertical: 6, borderRadius: RADIUS.pill },
  balanceText: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.primary },
  pendingBox: { marginTop: 12, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: "rgba(242,178,60,0.4)", backgroundColor: COLORS.card, padding: 14 },
  pendingHead: { flexDirection: "row", alignItems: "center", gap: 8, justifyContent: "flex-end" },
  pendingTitle: { fontFamily: FONTS.bold, fontSize: 13, color: COLORS.foreground },
  pendingText: { marginTop: 6, fontFamily: FONTS.body, fontSize: 12, color: COLORS.mutedForeground, textAlign: "right", lineHeight: 18 },
  planCard: { marginTop: 16, borderRadius: RADIUS.xxxl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.card, padding: 18 },
  planCardPremium: { borderColor: "rgba(52,203,206,0.35)" },
  planHead: { flexDirection: "row", alignItems: "center", gap: 12 },
  planBadge: { width: 44, height: 44, borderRadius: RADIUS.lg, alignItems: "center", justifyContent: "center" },
  planName: { fontFamily: FONTS.extra, fontSize: 20, color: COLORS.foreground, textAlign: "right" },
  planSubtitle: { marginTop: 2, fontFamily: FONTS.bold, fontSize: 12, color: COLORS.mutedForeground, textAlign: "right" },
  metricsRow: { marginTop: 14, flexDirection: "row", alignItems: "center", borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, paddingVertical: 12 },
  metric: { flex: 1, alignItems: "center" },
  metricDivider: { width: 1, height: 28, backgroundColor: COLORS.border },
  metricValue: { fontFamily: FONTS.extra, fontSize: 16, color: COLORS.foreground },
  metricLabel: { marginTop: 2, fontFamily: FONTS.body, fontSize: 10, color: COLORS.mutedForeground },
  featureRow: { flexDirection: "row-reverse", alignItems: "center", gap: 8, justifyContent: "flex-end" },
  featureText: { fontFamily: FONTS.medium, fontSize: 12, color: COLORS.foreground, textAlign: "right", flex: 1 },
  requestBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: RADIUS.xl, paddingVertical: 14 },
  requestBtnText: { fontFamily: FONTS.extra, fontSize: 14, color: COLORS.primaryForeground },
  priceHint: { marginTop: 10, fontFamily: FONTS.body, fontSize: 11, color: COLORS.mutedForeground, textAlign: "center" },
  errorBox: { marginTop: 16, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: "rgba(225,75,59,0.4)", backgroundColor: COLORS.destructiveBg, padding: 14 },
  errorText: { fontFamily: FONTS.medium, fontSize: 13, color: "#FCA5A5", textAlign: "right" },
  notesBox: { marginTop: 20, flexDirection: "row", alignItems: "flex-start", gap: 8, padding: 12 },
  notesText: { flex: 1, fontFamily: FONTS.body, fontSize: 11, color: COLORS.mutedForeground, textAlign: "right", lineHeight: 18 },
});
