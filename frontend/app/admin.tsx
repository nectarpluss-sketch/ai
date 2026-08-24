import React, { useCallback, useEffect, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet, ActivityIndicator, ScrollView, Switch } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Feather, Ionicons } from "@expo/vector-icons";

import { Screen } from "@/src/components/ui";
import { COLORS, BRAND_GRADIENT, FONTS, RADIUS, glowShadow, panelShadow } from "@/src/theme/colors";
import { useAuth } from "@/src/context/AuthContext";
import { api } from "@/src/api/client";

type Tab = "stats" | "users" | "generations" | "subscriptions" | "payments" | "settings" | "logs";

export default function AdminDashboard() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user, logout } = useAuth();
  const [tab, setTab] = useState<Tab>("stats");
  const [pendingSubs, setPendingSubs] = useState<number>(0);

  // guard non-admins
  useEffect(() => {
    if (user && user.role !== "admin") {
      router.replace("/");
    }
  }, [user, router]);

  // Poll pending subscription count so the badge stays fresh.
  const loadPendingCount = useCallback(async () => {
    try {
      const list = await api<any[]>("/api/admin/subscription-requests?status=pending&limit=200");
      setPendingSubs(list.length);
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => {
    if (user?.role !== "admin") return;
    loadPendingCount();
    const t = setInterval(loadPendingCount, 30000);
    return () => clearInterval(t);
  }, [user, loadPendingCount]);

  if (!user) {
    return <Screen><View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><ActivityIndicator color={COLORS.primary} /></View></Screen>;
  }
  if (user.role !== "admin") return null;

  return (
    <Screen>
      <View style={{ paddingTop: insets.top }}>
        <View style={styles.header}>
          <Pressable testID="admin-back" onPress={() => router.replace("/")} hitSlop={8} style={styles.backBtn}>
            <Feather name="chevron-right" size={20} color={COLORS.foreground} />
          </Pressable>
          <View style={{ flex: 1, alignItems: "center" }}>
            <View style={styles.headTitleRow}>
              <LinearGradient colors={BRAND_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.headBadge, glowShadow]}>
                <Ionicons name="shield-checkmark" size={16} color={COLORS.primaryForeground} />
              </LinearGradient>
              <Text style={styles.headTitle}>لوحة تحكم Admin</Text>
            </View>
            <Text style={styles.headSub}>{user.email}</Text>
          </View>
          <Pressable testID="admin-logout" onPress={async () => { await logout(); router.replace("/"); }} hitSlop={8} style={styles.backBtn}>
            <Feather name="log-out" size={18} color={COLORS.foreground} />
          </Pressable>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabsRow}>
          <TabPill id="stats" active={tab === "stats"} label="الإحصائيات" icon="bar-chart-2" onPress={() => setTab("stats")} />
          <TabPill id="users" active={tab === "users"} label="المستخدمون" icon="users" onPress={() => setTab("users")} />
          <TabPill id="subscriptions" active={tab === "subscriptions"} label="طلبات الاشتراك" icon="credit-card" onPress={() => setTab("subscriptions")} badge={pendingSubs} />
          <TabPill id="payments" active={tab === "payments"} label="إعدادات الدفع" icon="dollar-sign" onPress={() => setTab("payments")} />
          <TabPill id="generations" active={tab === "generations"} label="عمليات الذكاء" icon="cpu" onPress={() => setTab("generations")} />
          <TabPill id="settings" active={tab === "settings"} label="الإعدادات" icon="settings" onPress={() => setTab("settings")} />
          <TabPill id="logs" active={tab === "logs"} label="السجلات" icon="file-text" onPress={() => setTab("logs")} />
        </ScrollView>
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 40 }} showsVerticalScrollIndicator={false}>
        {tab === "stats" && <StatsTab />}
        {tab === "users" && <UsersTab />}
        {tab === "subscriptions" && <SubscriptionsTab onCountChange={setPendingSubs} />}
        {tab === "payments" && <PaymentsTab />}
        {tab === "generations" && <GenerationsTab />}
        {tab === "settings" && <SettingsTab />}
        {tab === "logs" && <LogsTab />}
      </ScrollView>
    </Screen>
  );
}

function TabPill({ id, label, icon, active, onPress, badge = 0 }: { id: string; label: string; icon: any; active: boolean; onPress: () => void; badge?: number }) {
  if (active) {
    return (
      <Pressable testID={`admin-tab-${id}`} onPress={onPress}>
        <LinearGradient colors={BRAND_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.pill, glowShadow]}>
          <Feather name={icon} size={14} color={COLORS.primaryForeground} />
          <Text style={[styles.pillText, { color: COLORS.primaryForeground }]}>{label}</Text>
          {badge > 0 && (
            <View style={styles.badgeActive}><Text style={styles.badgeText}>{badge}</Text></View>
          )}
        </LinearGradient>
      </Pressable>
    );
  }
  return (
    <Pressable testID={`admin-tab-${id}`} onPress={onPress} style={styles.pillInactive}>
      <Feather name={icon} size={14} color={COLORS.mutedForeground} />
      <Text style={[styles.pillText, { color: COLORS.mutedForeground }]}>{label}</Text>
      {badge > 0 && (
        <View style={styles.badge}><Text style={styles.badgeText}>{badge}</Text></View>
      )}
    </Pressable>
  );
}

// ---------------- STATS ----------------
function StatsTab() {
  const [stats, setStats] = useState<any>(null);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setBusy(true); setStats(await api<any>("/api/admin/stats")); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (busy) return <View style={{ padding: 40, alignItems: "center" }}><ActivityIndicator color={COLORS.primary} /></View>;
  if (err) return <View style={styles.errorBox}><Text style={styles.errorText}>{err}</Text></View>;
  const cards = [
    { label: "المستخدمون", value: stats.users, icon: "users", color: COLORS.primary },
    { label: "النشطون", value: stats.active_users, icon: "user-check", color: COLORS.accent },
    { label: "المشرفون", value: stats.admins, icon: "shield", color: COLORS.primary },
    { label: "الصور", value: stats.images, icon: "image", color: COLORS.accent },
    { label: "الفيديوهات", value: stats.videos, icon: "film", color: COLORS.primary },
    { label: "التطبيقات", value: stats.apps, icon: "layers", color: COLORS.accent },
    { label: "المحادثات", value: stats.conversations, icon: "message-square", color: COLORS.primary },
    { label: "إجمالي Credits", value: stats.total_credits?.toLocaleString(), icon: "credit-card", color: COLORS.accent },
  ];
  return (
    <View>
      <View style={styles.cardsWrap}>
        {cards.map((c) => (
          <View key={c.label} style={[styles.statCard, panelShadow]}>
            <Feather name={c.icon as any} size={20} color={c.color} />
            <Text style={styles.statValue}>{c.value}</Text>
            <Text style={styles.statLabel}>{c.label}</Text>
          </View>
        ))}
      </View>
      <Pressable testID="admin-refresh-stats" onPress={load} style={[styles.actionBtn, { marginTop: 16 }]}>
        <Feather name="refresh-cw" size={14} color={COLORS.foreground} />
        <Text style={styles.actionText}>تحديث الأرقام</Text>
      </Pressable>
    </View>
  );
}

// ---------------- USERS ----------------
function UsersTab() {
  const [users, setUsers] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setBusy(true);
      const list = await api<any[]>(`/api/admin/users?search=${encodeURIComponent(search)}`);
      setUsers(list);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }, [search]);
  useEffect(() => { load(); }, [load]);

  const adjust = async (id: string, delta: number) => {
    try {
      const res = await api<any>(`/api/admin/users/${id}/credits/add`, { method: "POST", body: JSON.stringify({ amount: delta, reason: `admin manual ${delta > 0 ? "add" : "deduct"}` }) });
      setUsers((u) => u.map((x) => x.id === id ? { ...x, credits: res.credits } : x));
    } catch (e) { setErr((e as Error).message); }
  };
  const toggleActive = async (id: string, active: boolean) => {
    try {
      await api(`/api/admin/users/${id}/active`, { method: "PATCH", body: JSON.stringify({ is_active: !active }) });
      setUsers((u) => u.map((x) => x.id === id ? { ...x, is_active: !active } : x));
    } catch (e) { setErr((e as Error).message); }
  };
  const remove = async (id: string) => {
    try {
      await api(`/api/admin/users/${id}`, { method: "DELETE" });
      setUsers((u) => u.filter((x) => x.id !== id));
    } catch (e) { setErr((e as Error).message); }
  };

  return (
    <View>
      <View style={styles.searchRow}>
        <TextInput testID="admin-users-search" value={search} onChangeText={setSearch} placeholder="بحث بالبريد أو الاسم…" placeholderTextColor={COLORS.mutedForeground} style={styles.searchInput} textAlign="right" />
        <Pressable onPress={load} style={styles.searchBtn}><Feather name="search" size={16} color={COLORS.foreground} /></Pressable>
      </View>
      {err && <View style={styles.errorBox}><Text style={styles.errorText}>{err}</Text></View>}
      {busy && <ActivityIndicator color={COLORS.primary} style={{ marginTop: 20 }} />}
      {users.map((u) => (
        <View key={u.id} style={[styles.userCard, panelShadow]} testID={`admin-user-${u.email}`}>
          <View style={styles.userHead}>
            <View style={{ flex: 1 }}>
              <Text style={styles.userEmail}>{u.email}</Text>
              <Text style={styles.userMeta}>{u.name} · {u.role === "admin" ? "مشرف" : "مستخدم"} · {u.is_active ? "نشط" : "معطّل"}</Text>
            </View>
            <View style={styles.creditsBadge}>
              <Feather name="credit-card" size={12} color={COLORS.primary} />
              <Text style={styles.creditsText}>{u.credits}</Text>
            </View>
          </View>
          <View style={styles.userActions}>
            <Pressable testID={`admin-add-100-${u.email}`} onPress={() => adjust(u.id, 100)} style={styles.actionSmall}><Text style={styles.actionSmallText}>+100</Text></Pressable>
            <Pressable testID={`admin-add-500-${u.email}`} onPress={() => adjust(u.id, 500)} style={styles.actionSmall}><Text style={styles.actionSmallText}>+500</Text></Pressable>
            <Pressable testID={`admin-sub-100-${u.email}`} onPress={() => adjust(u.id, -100)} style={styles.actionSmall}><Text style={styles.actionSmallText}>-100</Text></Pressable>
            <Pressable testID={`admin-toggle-${u.email}`} onPress={() => toggleActive(u.id, u.is_active)} style={styles.actionSmall}><Text style={styles.actionSmallText}>{u.is_active ? "تعطيل" : "تفعيل"}</Text></Pressable>
            {u.role !== "admin" && <Pressable testID={`admin-delete-${u.email}`} onPress={() => remove(u.id)} style={[styles.actionSmall, { borderColor: "rgba(225,75,59,0.4)" }]}><Text style={[styles.actionSmallText, { color: "#FCA5A5" }]}>حذف</Text></Pressable>}
          </View>
        </View>
      ))}
    </View>
  );
}

// ---------------- GENERATIONS ----------------
function GenerationsTab() {
  const [rows, setRows] = useState<any[]>([]);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setBusy(true); setRows(await api<any[]>("/api/admin/generations?limit=100")); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (busy) return <ActivityIndicator color={COLORS.primary} style={{ marginTop: 20 }} />;
  if (err) return <View style={styles.errorBox}><Text style={styles.errorText}>{err}</Text></View>;
  return (
    <View>
      {rows.map((r, idx) => (
        <View key={`${r.type}-${r.id}-${idx}`} style={[styles.userCard, panelShadow]}>
          <View style={styles.userHead}>
            <View style={{ flex: 1 }}>
              <Text style={styles.userEmail}>{r.type === "video" ? "🎬 فيديو" : r.type === "image" ? "🖼️ صورة" : "📱 تطبيق"} — {r.status || "?"}</Text>
              <Text style={styles.userMeta} numberOfLines={2}>{r.prompt || "—"}</Text>
              <Text style={styles.userMeta}>{r.model}</Text>
              <Text style={styles.userMeta}>{r.cost_credits} نقطة ≈ ${r.cost_usd}{r.duration_seconds ? ` · ${r.duration_seconds}ث` : ""}{r.resolution ? ` · ${r.resolution}` : ""}{r.chunks && r.chunks > 1 ? ` · ${r.chunks} مقاطع` : ""}</Text>
              {r.prediction_ids && r.prediction_ids.length > 0 ? (
                <Text style={styles.settingMono} numberOfLines={3}>Prediction: {r.prediction_ids.join(", ")}</Text>
              ) : null}
              {r.error ? <Text style={[styles.userMeta, { color: "#FCA5A5" }]}>خطأ: {r.error}</Text> : null}
            </View>
          </View>
        </View>
      ))}
      <Pressable testID="admin-refresh-gen" onPress={load} style={[styles.actionBtn, { marginTop: 16 }]}>
        <Feather name="refresh-cw" size={14} color={COLORS.foreground} /><Text style={styles.actionText}>تحديث</Text>
      </Pressable>
    </View>
  );
}

// ---------------- SUBSCRIPTIONS ----------------
type SubReq = {
  id: string; user_id: string; user_email?: string; plan_code: string; plan_name: string;
  price_usd: number; credits: number; duration_days: number; name: string; whatsapp: string;
  notes?: string; status: "pending" | "approved" | "rejected"; created_at: string;
  admin_notes?: string; approved_at?: string; rejected_at?: string;
};

const SUB_FILTERS: { id: SubReq["status"] | "all"; label: string }[] = [
  { id: "pending", label: "معلّقة" },
  { id: "approved", label: "مقبولة" },
  { id: "rejected", label: "مرفوضة" },
  { id: "all", label: "الكل" },
];

function SubscriptionsTab({ onCountChange }: { onCountChange: (n: number) => void }) {
  const [status, setStatus] = useState<SubReq["status"] | "all">("pending");
  const [rows, setRows] = useState<SubReq[]>([]);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  const [rejectForId, setRejectForId] = useState<string | null>(null);
  const [rejectNote, setRejectNote] = useState<string>("");

  const load = useCallback(async () => {
    try {
      setBusy(true);
      const qs = status === "all" ? "" : `?status=${status}`;
      const list = await api<SubReq[]>(`/api/admin/subscription-requests${qs}`);
      setRows(list);
      // refresh header badge based on current pending count
      const pendingList = status === "pending" ? list : await api<SubReq[]>("/api/admin/subscription-requests?status=pending&limit=200");
      onCountChange(pendingList.length);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [status, onCountChange]);
  useEffect(() => { load(); }, [load]);

  const approve = async (id: string) => {
    if (acting) return;
    try {
      setActing(id);
      await api(`/api/admin/subscription-requests/${id}/approve`, { method: "POST", body: JSON.stringify({ notes: "" }) });
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setActing(null);
    }
  };
  const reject = async (id: string) => {
    if (acting) return;
    try {
      setActing(id);
      await api(`/api/admin/subscription-requests/${id}/reject`, { method: "POST", body: JSON.stringify({ notes: rejectNote }) });
      setRejectForId(null);
      setRejectNote("");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setActing(null);
    }
  };

  return (
    <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 12 }}>
        {SUB_FILTERS.map((f) => {
          const active = f.id === status;
          return (
            <Pressable key={f.id} testID={`sub-filter-${f.id}`} onPress={() => setStatus(f.id)} style={[styles.option, active && styles.optionActive, { minWidth: 84 }]}>
              <Text style={[styles.optionText, active && styles.optionTextActive]}>{f.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {err && <View style={styles.errorBox}><Text style={styles.errorText}>{err}</Text></View>}
      {busy && <ActivityIndicator color={COLORS.primary} style={{ marginTop: 20 }} />}

      {!busy && rows.length === 0 && (
        <View style={[styles.userCard, panelShadow, { alignItems: "center" }]}>
          <Feather name="inbox" size={20} color={COLORS.mutedForeground} />
          <Text style={[styles.userMeta, { marginTop: 8, textAlign: "center" }]}>لا توجد طلبات في هذه الحالة.</Text>
        </View>
      )}

      {rows.map((r) => (
        <View key={r.id} style={[styles.userCard, panelShadow]} testID={`sub-req-${r.id}`}>
          <View style={styles.userHead}>
            <View style={{ flex: 1 }}>
              <Text style={styles.userEmail}>{r.name} · {r.plan_name}</Text>
              <Text style={styles.userMeta}>{r.user_email || r.user_id}</Text>
              <Text style={styles.userMeta}>واتساب: {r.whatsapp}</Text>
              <Text style={styles.userMeta}>${r.price_usd} · {r.credits.toLocaleString()} نقطة · {r.duration_days} يوم</Text>
              <Text style={styles.userMeta}>{new Date(r.created_at).toLocaleString("ar")}</Text>
              {r.notes ? <Text style={[styles.userMeta, { color: COLORS.foreground }]}>ملاحظات: {r.notes}</Text> : null}
            </View>
            <View style={[styles.creditsBadge, r.status === "approved" ? { backgroundColor: "rgba(52,203,206,0.14)" } : r.status === "rejected" ? { backgroundColor: "rgba(225,75,59,0.14)" } : null]}>
              <Feather name={r.status === "approved" ? "check" : r.status === "rejected" ? "x" : "clock"} size={12} color={r.status === "approved" ? COLORS.accent : r.status === "rejected" ? "#FCA5A5" : COLORS.primary} />
              <Text style={[styles.creditsText, r.status === "approved" && { color: COLORS.accent }, r.status === "rejected" && { color: "#FCA5A5" }]}>
                {r.status === "pending" ? "معلّق" : r.status === "approved" ? "مقبول" : "مرفوض"}
              </Text>
            </View>
          </View>

          {r.status === "pending" && (
            <>
              <View style={styles.userActions}>
                <Pressable testID={`sub-approve-${r.id}`} disabled={acting === r.id} onPress={() => approve(r.id)} style={[styles.actionSmall, { borderColor: "rgba(52,203,206,0.4)", backgroundColor: "rgba(52,203,206,0.10)" }]}>
                  {acting === r.id ? <ActivityIndicator size="small" color={COLORS.accent} /> : <Text style={[styles.actionSmallText, { color: COLORS.accent }]}>✅ موافقة</Text>}
                </Pressable>
                <Pressable testID={`sub-reject-open-${r.id}`} disabled={acting === r.id} onPress={() => { setRejectForId(r.id); setRejectNote(""); }} style={[styles.actionSmall, { borderColor: "rgba(225,75,59,0.4)" }]}>
                  <Text style={[styles.actionSmallText, { color: "#FCA5A5" }]}>❌ رفض</Text>
                </Pressable>
              </View>
              {rejectForId === r.id && (
                <View style={{ marginTop: 10 }}>
                  <TextInput
                    testID={`sub-reject-note-${r.id}`}
                    value={rejectNote}
                    onChangeText={setRejectNote}
                    placeholder="سبب الرفض (اختياري)…"
                    placeholderTextColor={COLORS.mutedForeground}
                    textAlign="right"
                    style={styles.searchInput}
                  />
                  <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
                    <Pressable testID={`sub-reject-cancel-${r.id}`} onPress={() => setRejectForId(null)} style={[styles.actionSmall, { flex: 1, alignItems: "center" }]}>
                      <Text style={styles.actionSmallText}>إلغاء</Text>
                    </Pressable>
                    <Pressable testID={`sub-reject-confirm-${r.id}`} onPress={() => reject(r.id)} disabled={acting === r.id} style={[styles.actionSmall, { flex: 1, alignItems: "center", borderColor: "rgba(225,75,59,0.4)" }]}>
                      {acting === r.id ? <ActivityIndicator size="small" color="#FCA5A5" /> : <Text style={[styles.actionSmallText, { color: "#FCA5A5" }]}>تأكيد الرفض</Text>}
                    </Pressable>
                  </View>
                </View>
              )}
            </>
          )}
          {r.admin_notes ? <Text style={[styles.userMeta, { marginTop: 8, color: "#FCA5A5" }]}>ملاحظات الإدارة: {r.admin_notes}</Text> : null}
        </View>
      ))}

      <Pressable testID="admin-refresh-subs" onPress={load} style={[styles.actionBtn, { marginTop: 16 }]}>
        <Feather name="refresh-cw" size={14} color={COLORS.foreground} />
        <Text style={styles.actionText}>تحديث</Text>
      </Pressable>
    </View>
  );
}

// ---------------- PAYMENT SETTINGS ----------------
function PaymentsTab() {
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState<any>({});

  const load = useCallback(async () => {
    try {
      setBusy(true);
      const d = await api<any>("/api/admin/payment-settings");
      setData(d);
      setForm({
        company_name: d.company_name || "",
        whatsapp: d.whatsapp || "",
        instructions_ar: d.instructions_ar || "",
        transfer_details_ar: d.transfer_details_ar || "",
        contact_phone: d.contact_phone || "",
      });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    setSaving(true); setErr(null);
    try {
      const d = await api<any>("/api/admin/payment-settings", { method: "PATCH", body: JSON.stringify(form) });
      setData(d);
    } catch (e) { setErr((e as Error).message); }
    finally { setSaving(false); }
  };

  if (busy) return <ActivityIndicator color={COLORS.primary} style={{ marginTop: 20 }} />;
  return (
    <View>
      <View style={[styles.userCard, panelShadow]}>
        <Text style={styles.sectionTitle}>بيانات الدفع الظاهرة للمستخدم</Text>
        <Text style={styles.settingLabel}>اسم الشركة</Text>
        <TextInput testID="ps-company" value={form.company_name} onChangeText={(v) => setForm((f: any) => ({ ...f, company_name: v }))} textAlign="right" style={styles.searchInput} />

        <Text style={styles.settingLabel}>رقم واتساب (مع كود الدولة)</Text>
        <TextInput testID="ps-whatsapp" value={form.whatsapp} onChangeText={(v) => setForm((f: any) => ({ ...f, whatsapp: v }))} placeholder="+967XXXXXXXXX" placeholderTextColor={COLORS.mutedForeground} keyboardType="phone-pad" textAlign="right" style={styles.searchInput} />

        <Text style={styles.settingLabel}>رقم اتصال إضافي</Text>
        <TextInput testID="ps-contact" value={form.contact_phone} onChangeText={(v) => setForm((f: any) => ({ ...f, contact_phone: v }))} keyboardType="phone-pad" textAlign="right" style={styles.searchInput} />

        <Text style={styles.settingLabel}>تعليمات الدفع (تظهر للمستخدم)</Text>
        <TextInput testID="ps-instructions" value={form.instructions_ar} onChangeText={(v) => setForm((f: any) => ({ ...f, instructions_ar: v }))} multiline textAlign="right" style={[styles.searchInput, { minHeight: 90, textAlignVertical: "top" }]} />

        <Text style={styles.settingLabel}>تفاصيل التحويل البنكي / محافظ رقمية</Text>
        <TextInput testID="ps-transfer" value={form.transfer_details_ar} onChangeText={(v) => setForm((f: any) => ({ ...f, transfer_details_ar: v }))} multiline textAlign="right" style={[styles.searchInput, { minHeight: 90, textAlignVertical: "top" }]} />

        {err && <View style={styles.errorBox}><Text style={styles.errorText}>{err}</Text></View>}

        <Pressable testID="ps-save" onPress={save} disabled={saving} style={[styles.actionBtn, { marginTop: 16, alignSelf: "stretch", justifyContent: "center" }]}>
          {saving ? <ActivityIndicator size="small" color={COLORS.foreground} /> : <Feather name="save" size={14} color={COLORS.foreground} />}
          <Text style={styles.actionText}>{saving ? "جارٍ الحفظ…" : "حفظ الإعدادات"}</Text>
        </Pressable>
      </View>

      {data && (
        <View style={[styles.userCard, panelShadow, { marginTop: 12 }]}>
          <Text style={styles.sectionTitle}>معاينة</Text>
          <Text style={styles.settingMono}>{JSON.stringify(data, null, 2)}</Text>
        </View>
      )}
    </View>
  );
}

// ---------------- SETTINGS ----------------
function SettingsTab() {
  const [s, setS] = useState<any>(null);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { (async () => {
    try { setS(await api<any>("/api/admin/settings")); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  })(); }, []);
  const save = async (patch: any) => {
    try {
      setSaving(true);
      const updated = await api<any>("/api/admin/settings", { method: "PATCH", body: JSON.stringify(patch) });
      setS(updated);
    } catch (e) { setErr((e as Error).message); }
    finally { setSaving(false); }
  };
  if (busy) return <ActivityIndicator color={COLORS.primary} style={{ marginTop: 20 }} />;
  if (err) return <View style={styles.errorBox}><Text style={styles.errorText}>{err}</Text></View>;
  return (
    <View>
      <View style={[styles.userCard, panelShadow]}>
        <Text style={styles.sectionTitle}>الفيديو</Text>
        <Text style={styles.settingLabel}>الدقة الافتراضية</Text>
        <View style={styles.optionRow}>
          {["720p", "1080p"].map((r) => (
            <Pressable key={r} testID={`admin-res-${r}`} onPress={() => save({ default_video_resolution: r })} style={[styles.option, s.default_video_resolution === r && styles.optionActive]}>
              <Text style={[styles.optionText, s.default_video_resolution === r && styles.optionTextActive]}>{r}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={[styles.settingLabel, { marginTop: 16 }]}>الحد الأقصى للمدة (ثانية): {s.max_video_seconds}</Text>
        <View style={styles.optionRow}>
          {[20, 30, 45, 60].map((m) => (
            <Pressable key={m} testID={`admin-max-${m}`} onPress={() => save({ max_video_seconds: m })} style={[styles.option, s.max_video_seconds === m && styles.optionActive]}>
              <Text style={[styles.optionText, s.max_video_seconds === m && styles.optionTextActive]}>{m}s</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View style={[styles.userCard, panelShadow]}>
        <Text style={styles.sectionTitle}>الصوت العربي</Text>
        <Text style={styles.settingLabel}>الصوت الافتراضي</Text>
        <View style={styles.optionRow}>
          {[{ k: "female_nour", l: "نور (أنثى)" }, { k: "male_omar", l: "عمر (ذكر)" }].map((v) => (
            <Pressable key={v.k} testID={`admin-voice-${v.k}`} onPress={() => save({ default_voice_key: v.k })} style={[styles.option, s.default_voice_key === v.k && styles.optionActive]}>
              <Text style={[styles.optionText, s.default_voice_key === v.k && styles.optionTextActive]}>{v.l}</Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.toggleRow}>
          <Text style={styles.settingLabel}>تشغيل الصوت افتراضيًا</Text>
          <Switch value={s.audio_enabled_default} onValueChange={(v) => save({ audio_enabled_default: v })} trackColor={{ false: COLORS.muted, true: COLORS.primary }} thumbColor={COLORS.foreground} />
        </View>
      </View>

      <View style={[styles.userCard, panelShadow]}>
        <Text style={styles.sectionTitle}>الموديلات (WaveSpeedAI)</Text>
        <Text style={styles.settingMono}>T2I: {s.t2i_model}</Text>
        <Text style={styles.settingMono}>T2V: {s.t2v_model}</Text>
        <Text style={styles.settingMono}>I2V: {s.i2v_model}</Text>
        <Text style={styles.settingMono}>TTS: {s.tts_model}</Text>
        <Text style={styles.settingHint}>لتغيير الموديلات، استخدم نقاط API /api/admin/settings مع اسم الموديل الرسمي من WaveSpeed.</Text>
      </View>

      <View style={[styles.userCard, panelShadow]}>
        <Text style={styles.sectionTitle}>الحسابات</Text>
        <View style={styles.toggleRow}>
          <Text style={styles.settingLabel}>مكافأة التسجيل (Credits)</Text>
          <Text style={styles.settingValue}>{s.signup_bonus_credits}</Text>
        </View>
        <View style={styles.optionRow}>
          {[50, 100, 200, 500].map((n) => (
            <Pressable key={n} testID={`admin-bonus-${n}`} onPress={() => save({ signup_bonus_credits: n })} style={[styles.option, s.signup_bonus_credits === n && styles.optionActive]}>
              <Text style={[styles.optionText, s.signup_bonus_credits === n && styles.optionTextActive]}>{n}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      {saving && <ActivityIndicator color={COLORS.primary} style={{ marginTop: 8 }} />}
    </View>
  );
}

// ---------------- LOGS ----------------
function LogsTab() {
  const [logs, setLogs] = useState<any[]>([]);
  const [busy, setBusy] = useState(true);
  useEffect(() => { (async () => {
    try { setLogs(await api<any[]>("/api/admin/logs?limit=200")); } catch { /* ignore */ } finally { setBusy(false); }
  })(); }, []);
  if (busy) return <ActivityIndicator color={COLORS.primary} style={{ marginTop: 20 }} />;
  return (
    <View>
      {logs.map((l) => (
        <View key={l.id} style={[styles.userCard, panelShadow]}>
          <Text style={styles.userEmail}>{l.action}</Text>
          <Text style={styles.userMeta}>{l.created_at}</Text>
          <Text style={styles.settingMono} numberOfLines={3}>{JSON.stringify(l.meta || {})}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { height: 56, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, gap: 12 },
  backBtn: { width: 38, height: 38, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary },
  headTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  headBadge: { width: 28, height: 28, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" },
  headTitle: { fontFamily: FONTS.extra, fontSize: 16, color: COLORS.foreground },
  headSub: { fontFamily: FONTS.body, fontSize: 11, color: COLORS.mutedForeground, marginTop: 2 },
  tabsRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingBottom: 12, paddingTop: 2, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  pill: { flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 16, paddingVertical: 9, borderRadius: RADIUS.pill },
  pillInactive: { flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 16, paddingVertical: 9, borderRadius: RADIUS.pill, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary },
  pillText: { fontFamily: FONTS.medium, fontSize: 13 },
  badge: { marginLeft: 4, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: "#E14B3B", alignItems: "center", justifyContent: "center", paddingHorizontal: 5 },
  badgeActive: { marginLeft: 4, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: "rgba(0,0,0,0.35)", alignItems: "center", justifyContent: "center", paddingHorizontal: 5 },
  badgeText: { fontFamily: FONTS.bold, fontSize: 10, color: "#fff" },
  cardsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: 16 },
  statCard: { width: "48%", padding: 16, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.card, alignItems: "flex-end" },
  statValue: { marginTop: 8, fontFamily: FONTS.extra, fontSize: 22, color: COLORS.foreground },
  statLabel: { marginTop: 2, fontFamily: FONTS.body, fontSize: 12, color: COLORS.mutedForeground },
  searchRow: { flexDirection: "row", gap: 8, marginTop: 16 },
  searchInput: { flex: 1, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, padding: 12, fontFamily: FONTS.body, fontSize: 13, color: COLORS.foreground },
  searchBtn: { width: 44, height: 44, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary },
  userCard: { marginTop: 12, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.card, padding: 14 },
  userHead: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  userEmail: { fontFamily: FONTS.bold, fontSize: 14, color: COLORS.foreground, textAlign: "right" },
  userMeta: { marginTop: 2, fontFamily: FONTS.body, fontSize: 12, color: COLORS.mutedForeground, textAlign: "right" },
  creditsBadge: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "rgba(242,178,60,0.12)", paddingHorizontal: 10, paddingVertical: 4, borderRadius: RADIUS.pill },
  creditsText: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.primary },
  userActions: { marginTop: 10, flexDirection: "row", flexWrap: "wrap", gap: 6 },
  actionSmall: { borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary, paddingHorizontal: 12, paddingVertical: 6 },
  actionSmallText: { fontFamily: FONTS.bold, fontSize: 11, color: COLORS.foreground },
  actionBtn: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6, borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary, paddingHorizontal: 12, paddingVertical: 8 },
  actionText: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.foreground },
  errorBox: { marginTop: 16, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: "rgba(225,75,59,0.4)", backgroundColor: COLORS.destructiveBg, padding: 14 },
  errorText: { fontFamily: FONTS.medium, fontSize: 13, color: "#FCA5A5", textAlign: "right" },
  optionRow: { marginTop: 8, flexDirection: "row", gap: 8, flexWrap: "wrap" },
  option: { flexGrow: 1, borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, paddingVertical: 10, alignItems: "center", minWidth: 70 },
  optionActive: { borderColor: "rgba(242,178,60,0.6)", backgroundColor: "rgba(242,178,60,0.14)" },
  optionText: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.mutedForeground },
  optionTextActive: { color: COLORS.primary },
  sectionTitle: { fontFamily: FONTS.extra, fontSize: 14, color: COLORS.foreground, textAlign: "right", marginBottom: 8 },
  settingLabel: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.mutedForeground, textAlign: "right", marginTop: 8 },
  settingMono: { marginTop: 4, fontFamily: FONTS.body, fontSize: 11, color: COLORS.foreground, textAlign: "left" },
  settingHint: { marginTop: 8, fontFamily: FONTS.body, fontSize: 11, color: COLORS.mutedForeground, textAlign: "right" },
  settingValue: { fontFamily: FONTS.bold, fontSize: 14, color: COLORS.primary },
  toggleRow: { marginTop: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
});
