import React, { useCallback, useEffect, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet, ActivityIndicator, ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useLocalSearchParams, useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Feather, Ionicons } from "@expo/vector-icons";

import { Screen, BrandButton, brandTextStyle } from "@/src/components/ui";
import { COLORS, BRAND_GRADIENT, FONTS, RADIUS, glowShadow, panelShadow } from "@/src/theme/colors";
import { useAuth } from "@/src/context/AuthContext";
import { api } from "@/src/api/client";

type Plan = {
  code: string;
  name: string;
  price_usd: number;
  credits: number;
  duration_days: number;
  features_ar: string[];
};

type PaymentSettings = {
  company_name: string;
  whatsapp: string;
  instructions_ar: string;
  transfer_details_ar: string;
  contact_phone: string;
};

/**
 * Subscription Request form (in-app). Never sends credits — just creates a
 * pending request that Admin approves/rejects. On success the user sees a
 * confirmation card and can open WhatsApp to complete the manual payment.
 */
export default function SubscribeScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();
  const params = useLocalSearchParams<{ code?: string }>();

  const [plans, setPlans] = useState<Plan[]>([]);
  const [settings, setSettings] = useState<PaymentSettings | null>(null);
  const [code, setCode] = useState<string>(String(params?.code || "pro"));
  const [name, setName] = useState<string>(user?.name || "");
  const [whatsapp, setWhatsapp] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  const [busy, setBusy] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<any | null>(null);

  const load = useCallback(async () => {
    try {
      setBusy(true);
      const [ps, s] = await Promise.all([
        api<Plan[]>("/api/plans"),
        api<PaymentSettings>("/api/payment-settings"),
      ]);
      setPlans(ps);
      setSettings(s);
      if (!ps.find((p) => p.code === code) && ps.length > 0) setCode(ps[0].code);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [code]);
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const chosen = plans.find((p) => p.code === code);
  const canSubmit = !!chosen && name.trim().length >= 2 && whatsapp.trim().length >= 5 && !submitting;

  const submit = async () => {
    if (!canSubmit || !chosen) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await api<any>("/api/subscriptions/request", {
        method: "POST",
        body: JSON.stringify({
          plan_code: chosen.code,
          name: name.trim(),
          whatsapp: whatsapp.trim(),
          notes: notes.trim(),
        }),
      });
      setSubmitted({ ...res, plan: chosen });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  if (busy) {
    return (
      <Screen>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><ActivityIndicator color={COLORS.primary} /></View>
      </Screen>
    );
  }

  if (submitted) {
    return (
      <Screen>
        <View style={{ paddingTop: insets.top }}>
          <TopBar title="طلب الاشتراك" onBack={() => router.replace("/")} />
        </View>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: insets.bottom + 32 }}>
          <View style={[styles.successCard, panelShadow]} testID="subscribe-success">
            <LinearGradient colors={BRAND_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.successBadge, glowShadow]}>
              <Feather name="check" size={28} color={COLORS.primaryForeground} />
            </LinearGradient>
            <Text style={styles.successTitle}>تم إرسال طلبك بنجاح</Text>
            <Text style={styles.successText}>
              سيتم التواصل معك قريبًا لتأكيد الدفع وتفعيل اشتراكك في باقة {submitted.plan?.name}. عند الموافقة سيتم إضافة {submitted.plan?.credits} نقطة إلى رصيدك تلقائيًا.
            </Text>

            <View style={{ flexDirection: "row", gap: 10, marginTop: 20 }}>
              <Pressable testID="go-home" onPress={() => router.replace("/")} style={styles.homeBtn}>
                <Text style={styles.homeBtnText}>العودة للرئيسية</Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </Screen>
    );
  }

  return (
    <Screen>
      <View style={{ paddingTop: insets.top }}>
        <TopBar title="طلب الاشتراك" onBack={() => router.canGoBack() ? router.back() : router.replace("/upgrade")} />
      </View>

      <KeyboardAwareScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: insets.bottom + 40 }} bottomOffset={20}>

        {/* Plan selector */}
        <View style={[styles.panel, panelShadow]}>
          <Text style={styles.label}>اختر الباقة</Text>
          <View style={styles.planRow}>
            {plans.map((p) => {
              const active = p.code === code;
              return (
                <Pressable key={p.code} testID={`sub-plan-${p.code}`} onPress={() => setCode(p.code)} style={[styles.planOption, active && styles.planOptionActive]}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Ionicons name={p.code === "premium" ? "diamond" : "sparkles"} size={14} color={active ? COLORS.primary : COLORS.mutedForeground} />
                    <Text style={[styles.planOptionName, active && { color: COLORS.primary }]}>{p.name}</Text>
                  </View>
                  <Text style={styles.planOptionPrice}>${p.price_usd.toFixed(0)}</Text>
                  <Text style={styles.planOptionCredits}>{p.credits.toLocaleString()} نقطة</Text>
                </Pressable>
              );
            })}
          </View>

          {chosen && (
            <View style={styles.summaryBox} testID="plan-summary">
              <Text style={styles.summaryTitle}>ملخّص</Text>
              <View style={styles.summaryRow}><Text style={styles.summaryKey}>السعر</Text><Text style={styles.summaryVal}>${chosen.price_usd.toFixed(0)}</Text></View>
              <View style={styles.summaryRow}><Text style={styles.summaryKey}>الرصيد</Text><Text style={styles.summaryVal}>{chosen.credits.toLocaleString()} نقطة</Text></View>
              <View style={styles.summaryRow}><Text style={styles.summaryKey}>المدة</Text><Text style={styles.summaryVal}>{chosen.duration_days} يوم</Text></View>
            </View>
          )}
        </View>

        {/* User details */}
        <View style={[styles.panel, panelShadow]}>
          <Text style={styles.label}>الاسم الكامل</Text>
          <TextInput testID="sub-name" value={name} onChangeText={setName} placeholder="اسمك الكامل" placeholderTextColor={COLORS.mutedForeground} textAlign="right" style={styles.input} />

          <Text style={[styles.label, { marginTop: 16 }]}>رقم الجوال / واتساب</Text>
          <TextInput
            testID="sub-whatsapp"
            value={whatsapp}
            onChangeText={setWhatsapp}
            placeholder="مثال: +967 730 000 000"
            placeholderTextColor={COLORS.mutedForeground}
            keyboardType="phone-pad"
            textAlign="right"
            style={styles.input}
          />

          <Text style={[styles.label, { marginTop: 16 }]}>ملاحظات (اختياري)</Text>
          <TextInput testID="sub-notes" value={notes} onChangeText={setNotes} placeholder="أضف أي تفاصيل تودّ إخبار الإدارة بها…" placeholderTextColor={COLORS.mutedForeground} textAlign="right" multiline style={[styles.input, { minHeight: 80, textAlignVertical: "top" }]} />
        </View>

        {/* Payment instructions from Admin */}
        {settings && (settings.instructions_ar || settings.transfer_details_ar) && (
          <View style={[styles.panel, panelShadow]} testID="payment-settings">
            <Text style={styles.sectionTitle}>تعليمات الدفع</Text>
            {settings.instructions_ar ? <Text style={styles.instructions}>{settings.instructions_ar}</Text> : null}
            {settings.transfer_details_ar ? (
              <View style={styles.detailsBox}>
                <Text style={styles.detailsLabel}>بيانات التحويل</Text>
                <Text style={styles.detailsText}>{settings.transfer_details_ar}</Text>
              </View>
            ) : null}
          </View>
        )}

        {error && (
          <View style={styles.errorBox}><Text style={styles.errorText}>{error}</Text></View>
        )}

        <BrandButton testID="sub-submit" onPress={submit} disabled={!canSubmit} style={{ marginTop: 8 }}>
          {submitting ? <ActivityIndicator color={COLORS.primaryForeground} /> : <Feather name="send" size={18} color={COLORS.primaryForeground} />}
          <Text style={[brandTextStyle(), { fontFamily: FONTS.extra, fontSize: 16 }]}>{submitting ? "جارٍ الإرسال…" : "إرسال طلب الاشتراك"}</Text>
        </BrandButton>

        <Text style={styles.smallNote}>
          لن يتم خصم أي مبلغ من التطبيق. الدفع يدوي عبر واتساب/تحويل، وبعد موافقة الإدارة تُضاف النقاط إلى رصيدك تلقائيًا.
        </Text>
      </KeyboardAwareScrollView>
    </Screen>
  );
}

function TopBar({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <View style={styles.header}>
      <Pressable testID="sub-back" onPress={onBack} hitSlop={8} style={styles.backBtn}>
        <Feather name="chevron-right" size={20} color={COLORS.foreground} />
      </Pressable>
      <View style={{ flex: 1, alignItems: "center" }}>
        <View style={styles.titleRow}>
          <LinearGradient colors={BRAND_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.titleBadge, glowShadow]}>
            <Feather name="credit-card" size={14} color={COLORS.primaryForeground} />
          </LinearGradient>
          <Text style={styles.title}>{title}</Text>
        </View>
      </View>
      <View style={styles.backBtn} />
    </View>
  );
}

const styles = StyleSheet.create({
  header: { height: 56, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, gap: 12 },
  backBtn: { width: 38, height: 38, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  titleBadge: { width: 28, height: 28, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" },
  title: { fontFamily: FONTS.extra, fontSize: 16, color: COLORS.foreground },
  panel: { marginTop: 16, borderRadius: RADIUS.xxxl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.card, padding: 18 },
  label: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.mutedForeground, textAlign: "right", marginBottom: 8 },
  input: { borderRadius: RADIUS.xl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, padding: 14, fontFamily: FONTS.body, fontSize: 14, color: COLORS.foreground },
  planRow: { flexDirection: "row", gap: 10 },
  planOption: { flex: 1, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, padding: 12, alignItems: "center", gap: 4 },
  planOptionActive: { borderColor: "rgba(242,178,60,0.6)", backgroundColor: "rgba(242,178,60,0.10)" },
  planOptionName: { fontFamily: FONTS.extra, fontSize: 14, color: COLORS.foreground },
  planOptionPrice: { fontFamily: FONTS.bold, fontSize: 14, color: COLORS.foreground },
  planOptionCredits: { fontFamily: FONTS.medium, fontSize: 11, color: COLORS.mutedForeground },
  summaryBox: { marginTop: 14, borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, padding: 12 },
  summaryTitle: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.mutedForeground, textAlign: "right", marginBottom: 6 },
  summaryRow: { flexDirection: "row", justifyContent: "space-between", marginTop: 4 },
  summaryKey: { fontFamily: FONTS.body, fontSize: 12, color: COLORS.mutedForeground },
  summaryVal: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.foreground },
  sectionTitle: { fontFamily: FONTS.extra, fontSize: 14, color: COLORS.foreground, textAlign: "right", marginBottom: 8 },
  instructions: { fontFamily: FONTS.body, fontSize: 13, color: COLORS.foreground, textAlign: "right", lineHeight: 20 },
  detailsBox: { marginTop: 12, borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, padding: 10 },
  detailsLabel: { fontFamily: FONTS.bold, fontSize: 11, color: COLORS.mutedForeground, textAlign: "right" },
  detailsText: { marginTop: 4, fontFamily: FONTS.body, fontSize: 12, color: COLORS.foreground, textAlign: "right", lineHeight: 18 },
  waBtn: { marginTop: 12, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: RADIUS.md, borderWidth: 1, borderColor: "rgba(37,211,102,0.35)", backgroundColor: "rgba(37,211,102,0.10)", paddingVertical: 12 },
  waBtnText: { fontFamily: FONTS.bold, fontSize: 13, color: COLORS.foreground },
  errorBox: { marginTop: 12, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: "rgba(225,75,59,0.4)", backgroundColor: COLORS.destructiveBg, padding: 14 },
  errorText: { fontFamily: FONTS.medium, fontSize: 13, color: "#FCA5A5", textAlign: "right" },
  smallNote: { marginTop: 14, fontFamily: FONTS.body, fontSize: 11, color: COLORS.mutedForeground, textAlign: "center", paddingHorizontal: 8, lineHeight: 18 },
  successCard: { marginTop: 20, alignItems: "center", borderRadius: RADIUS.xxxl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.card, padding: 24 },
  successBadge: { width: 60, height: 60, borderRadius: RADIUS.xl, alignItems: "center", justifyContent: "center" },
  successTitle: { marginTop: 16, fontFamily: FONTS.extra, fontSize: 20, color: COLORS.foreground, textAlign: "center" },
  successText: { marginTop: 8, fontFamily: FONTS.body, fontSize: 13, color: COLORS.mutedForeground, textAlign: "center", lineHeight: 22 },
  homeBtn: { flex: 1, borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border, paddingVertical: 12, alignItems: "center" },
  homeBtnText: { fontFamily: FONTS.bold, fontSize: 13, color: COLORS.foreground },
});
