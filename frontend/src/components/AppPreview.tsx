import React, { useMemo, useState } from "react";
import { View, Text, Pressable, ScrollView, StyleSheet } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Feather } from "@expo/vector-icons";

type Spec = any;

function useColors(spec: Spec) {
  const c = spec?.style?.colors || {};
  return {
    bg: c.bg || "#0E0F14",
    surface: c.surface || "#191B22",
    primary: c.primary || "#F2B23C",
    accent: c.accent || "#34CBCE",
    text: c.text || "#F5F6F8",
    muted: c.muted || "#9AA0AE",
    radius: typeof spec?.style?.radius === "number" ? spec.style.radius : 16,
    gradient: (spec?.style?.gradient && spec.style.gradient.length >= 2 ? spec.style.gradient : [c.primary || "#F2B23C", c.accent || "#34CBCE"]) as [string, string],
  };
}

export function AppPreview({ spec }: { spec: Spec }) {
  const C = useColors(spec);
  const tabs: any[] = Array.isArray(spec?.tabs) && spec.tabs.length ? spec.tabs : [{ id: "home", label: "الرئيسية", icon: "home" }];
  const screens: any[] = Array.isArray(spec?.screens) ? spec.screens : [];
  const [activeTab, setActiveTab] = useState<string>(tabs[0]?.id);
  const [override, setOverride] = useState<string | null>(null);

  const currentScreen = useMemo(() => {
    if (override) {
      const s = screens.find((x) => x.id === override);
      if (s) return s;
    }
    return screens.find((x) => x.tabId === activeTab) || screens[0];
  }, [screens, activeTab, override]);

  const go = (screenId?: string) => {
    if (!screenId) return;
    const target = screens.find((x) => x.id === screenId);
    if (target) {
      if (target.tabId && tabs.some((t) => t.id === target.tabId)) setActiveTab(target.tabId);
      setOverride(screenId);
    }
  };

  return (
    <View style={[styles.root, { backgroundColor: C.bg }]}>
      <View style={styles.statusBar}>
        <Text style={[styles.statusTime, { color: C.text }]}>9:41</Text>
        <View style={{ flexDirection: "row", gap: 5 }}>
          <Feather name="wifi" size={12} color={C.text} />
          <Feather name="battery" size={12} color={C.text} />
        </View>
      </View>

      <View style={[styles.appHeader, { borderBottomColor: C.surface }]}>
        <Text style={[styles.appName, { color: C.text }]} numberOfLines={1}>{currentScreen?.title || spec?.name || "التطبيق"}</Text>
        <View style={[styles.avatarDot, { backgroundColor: C.primary }]} />
      </View>

      <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 20 }} showsVerticalScrollIndicator={false}>
        {(currentScreen?.components || []).map((comp: any, i: number) => (
          <Component key={i} comp={comp} C={C} go={go} />
        ))}
        {(!currentScreen?.components || currentScreen.components.length === 0) && (
          <Text style={{ color: C.muted, textAlign: "center", marginTop: 40, fontSize: 13 }}>شاشة فارغة</Text>
        )}
      </ScrollView>

      <View style={[styles.tabBar, { backgroundColor: C.surface, borderTopColor: C.bg }]}>
        {tabs.slice(0, 5).map((t) => {
          const active = t.id === activeTab && !override;
          const activeReal = t.id === activeTab;
          return (
            <Pressable key={t.id} onPress={() => { setActiveTab(t.id); setOverride(null); }} style={styles.tabItem}>
              <Feather name={(t.icon as any) || "circle"} size={18} color={activeReal ? C.primary : C.muted} />
              <Text style={[styles.tabLabel, { color: activeReal ? C.primary : C.muted }]} numberOfLines={1}>{t.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function Component({ comp, C, go }: { comp: any; C: any; go: (id?: string) => void }) {
  const r = C.radius;
  switch (comp?.type) {
    case "profileHeader":
      return (
        <View style={[cs.row, { backgroundColor: C.surface, borderRadius: r, padding: 14, marginBottom: 12 }]}>
          <View style={[cs.avatar, { backgroundColor: C.primary }]}><Text style={{ color: C.bg, fontWeight: "800" }}>{(comp.name || "N").slice(0, 1)}</Text></View>
          <View style={{ flex: 1 }}>
            <Text style={[cs.bold, { color: C.text }]}>{comp.name || "المستخدم"}</Text>
            <Text style={{ color: C.muted, fontSize: 12 }}>{comp.subtitle || ""}</Text>
          </View>
          <Feather name="settings" size={18} color={C.muted} />
        </View>
      );
    case "hero":
      return (
        <LinearGradient colors={C.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ borderRadius: r, padding: 18, marginBottom: 12 }}>
          <Text style={{ color: C.bg, fontSize: 18, fontWeight: "800", textAlign: "right" }}>{comp.title || ""}</Text>
          <Text style={{ color: C.bg, opacity: 0.8, fontSize: 12, marginTop: 6, textAlign: "right" }}>{comp.subtitle || ""}</Text>
          {!!comp.cta && (
            <Pressable onPress={() => go(comp.action)} style={{ alignSelf: "flex-end", marginTop: 12, backgroundColor: C.bg, borderRadius: r, paddingHorizontal: 16, paddingVertical: 8 }}>
              <Text style={{ color: C.text, fontWeight: "700", fontSize: 12 }}>{comp.cta}</Text>
            </Pressable>
          )}
        </LinearGradient>
      );
    case "banner":
      return (
        <View style={{ borderRadius: r, padding: 16, marginBottom: 12, backgroundColor: C.surface, borderWidth: 1, borderColor: C.primary }}>
          <Text style={{ color: C.text, fontWeight: "800", textAlign: "right" }}>{comp.title}</Text>
          <Text style={{ color: C.muted, fontSize: 12, marginTop: 4, textAlign: "right" }}>{comp.subtitle}</Text>
        </View>
      );
    case "search":
      return (
        <View style={[cs.row, { backgroundColor: C.surface, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 12, marginBottom: 12 }]}>
          <Feather name="search" size={15} color={C.muted} />
          <Text style={{ color: C.muted, fontSize: 13, flex: 1, textAlign: "right" }}>{comp.placeholder || "بحث…"}</Text>
        </View>
      );
    case "chips":
      return (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }} contentContainerStyle={{ gap: 8 }}>
          {(comp.items || []).map((c: string, i: number) => (
            <View key={i} style={{ flexShrink: 0, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: i === 0 ? C.primary : C.surface }}>
              <Text style={{ color: i === 0 ? C.bg : C.muted, fontSize: 12, fontWeight: "700" }}>{c}</Text>
            </View>
          ))}
        </ScrollView>
      );
    case "sectionTitle":
      return <Text style={{ color: C.text, fontSize: 16, fontWeight: "800", marginBottom: 10, marginTop: 4, textAlign: "right" }}>{comp.title}</Text>;
    case "stats":
      return (
        <View style={[cs.row, { gap: 10, marginBottom: 12 }]}>
          {(comp.items || []).slice(0, 4).map((s: any, i: number) => (
            <View key={i} style={{ flex: 1, backgroundColor: C.surface, borderRadius: r, padding: 12, alignItems: "center" }}>
              <Text style={{ color: C.primary, fontSize: 18, fontWeight: "800" }}>{s.value}</Text>
              <Text style={{ color: C.muted, fontSize: 10, marginTop: 2 }}>{s.label}</Text>
            </View>
          ))}
        </View>
      );
    case "cardGrid": {
      const cols = comp.columns === 3 ? 3 : 2;
      const w = cols === 3 ? "31.5%" : "48%";
      return (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: "4%" as any, rowGap: 12, marginBottom: 8 }}>
          {(comp.items || []).map((it: any, i: number) => (
            <Pressable key={i} onPress={() => go(it.action)} style={{ width: w as any, backgroundColor: C.surface, borderRadius: r, overflow: "hidden", marginBottom: 4 }}>
              <LinearGradient colors={C.gradient} style={{ height: 70, opacity: 0.85 }} />
              <View style={{ padding: 10 }}>
                <Text style={{ color: C.text, fontWeight: "700", fontSize: 12, textAlign: "right" }} numberOfLines={1}>{it.title}</Text>
                {!!it.subtitle && <Text style={{ color: C.muted, fontSize: 10, marginTop: 2, textAlign: "right" }} numberOfLines={1}>{it.subtitle}</Text>}
                {!!it.badge && <Text style={{ color: C.primary, fontSize: 11, fontWeight: "800", marginTop: 4, textAlign: "right" }}>{it.badge}</Text>}
              </View>
            </Pressable>
          ))}
        </View>
      );
    }
    case "list":
      return (
        <View style={{ marginBottom: 8 }}>
          {(comp.items || []).map((it: any, i: number) => (
            <Pressable key={i} onPress={() => go(it.action)} style={[cs.row, { backgroundColor: C.surface, borderRadius: r, padding: 12, marginBottom: 8 }]}>
              <View style={{ width: 38, height: 38, borderRadius: 10, backgroundColor: C.bg, alignItems: "center", justifyContent: "center" }}>
                <Feather name="box" size={16} color={C.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: C.text, fontWeight: "700", fontSize: 13, textAlign: "right" }} numberOfLines={1}>{it.title}</Text>
                {!!it.subtitle && <Text style={{ color: C.muted, fontSize: 11, textAlign: "right" }} numberOfLines={1}>{it.subtitle}</Text>}
              </View>
              {!!it.trailing && <Text style={{ color: C.primary, fontWeight: "800", fontSize: 12 }}>{it.trailing}</Text>}
            </Pressable>
          ))}
        </View>
      );
    case "buttons":
      return (
        <View style={{ gap: 8, marginBottom: 12 }}>
          {(comp.items || []).map((b: any, i: number) => b.variant === "secondary" ? (
            <Pressable key={i} onPress={() => go(b.action)} style={{ borderRadius: C.radius, paddingVertical: 13, alignItems: "center", borderWidth: 1, borderColor: C.primary }}>
              <Text style={{ color: C.primary, fontWeight: "800" }}>{b.label}</Text>
            </Pressable>
          ) : (
            <Pressable key={i} onPress={() => go(b.action)}>
              <LinearGradient colors={C.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ borderRadius: C.radius, paddingVertical: 13, alignItems: "center" }}>
                <Text style={{ color: C.bg, fontWeight: "800" }}>{b.label}</Text>
              </LinearGradient>
            </Pressable>
          ))}
        </View>
      );
    case "form":
      return (
        <View style={{ marginBottom: 12 }}>
          {(comp.fields || []).map((f: any, i: number) => (
            <View key={i} style={{ marginBottom: 10 }}>
              <Text style={{ color: C.muted, fontSize: 11, marginBottom: 6, textAlign: "right" }}>{f.label}</Text>
              <View style={{ backgroundColor: C.surface, borderRadius: C.radius, paddingHorizontal: 14, paddingVertical: 12 }}>
                <Text style={{ color: C.muted, fontSize: 12, textAlign: "right" }}>{f.placeholder || ""}</Text>
              </View>
            </View>
          ))}
          {!!comp.submit && (
            <LinearGradient colors={C.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ borderRadius: C.radius, paddingVertical: 13, alignItems: "center", marginTop: 4 }}>
              <Text style={{ color: C.bg, fontWeight: "800" }}>{comp.submit}</Text>
            </LinearGradient>
          )}
        </View>
      );
    case "text":
      return <Text style={{ color: C.muted, fontSize: 13, lineHeight: 21, marginBottom: 12, textAlign: "right" }}>{comp.value}</Text>;
    default:
      return (
        <View style={{ backgroundColor: C.surface, borderRadius: r, padding: 14, marginBottom: 12 }}>
          <Text style={{ color: C.muted, fontSize: 12, textAlign: "right" }}>{comp?.title || comp?.value || "عنصر"}</Text>
        </View>
      );
  }
}

const cs = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  bold: { fontWeight: "800", fontSize: 14, textAlign: "right" },
  avatar: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
});

const styles = StyleSheet.create({
  root: { flex: 1, overflow: "hidden" },
  statusBar: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6 },
  statusTime: { fontSize: 11, fontWeight: "700" },
  appHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1 },
  appName: { fontSize: 17, fontWeight: "800", flex: 1, textAlign: "right" },
  avatarDot: { width: 30, height: 30, borderRadius: 15, marginLeft: 10 },
  tabBar: { flexDirection: "row", borderTopWidth: 1, paddingVertical: 8, paddingHorizontal: 6 },
  tabItem: { flex: 1, alignItems: "center", gap: 3 },
  tabLabel: { fontSize: 9, fontWeight: "700" },
});
