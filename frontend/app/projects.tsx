import React, { useCallback, useState } from "react";
import { View, Text, Pressable, ScrollView, StyleSheet, ActivityIndicator } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter, useFocusEffect } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Feather } from "@expo/vector-icons";

import { Screen, Header } from "@/src/components/ui";
import { COLORS, BRAND_GRADIENT, FONTS, RADIUS, panelShadow } from "@/src/theme/colors";
import { api } from "@/src/api/client";

type Project = { id: string; name: string; updated_at?: string; version_no?: number; colors?: any; vibe?: string };

export default function Projects() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [items, setItems] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await api<Project[]>("/api/apps"));
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const remove = async (id: string) => {
    await api(`/api/apps/${id}`, { method: "DELETE" }).catch(() => {});
    setItems((p) => p.filter((x) => x.id !== id));
  };

  return (
    <Screen>
      <View style={{ paddingTop: insets.top }}>
        <Header active={null} />
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: insets.bottom + 40 }} showsVerticalScrollIndicator={false}>
        <View style={styles.head}>
          <Text style={styles.title}>مشاريعي</Text>
          <Pressable testID="projects-new" onPress={() => router.push("/builder")} style={styles.newBtn}>
            <Feather name="plus" size={15} color={COLORS.primaryForeground} />
            <Text style={styles.newText}>تطبيق جديد</Text>
          </Pressable>
        </View>

        {loading ? (
          <ActivityIndicator color={COLORS.primary} style={{ marginTop: 40 }} />
        ) : items.length === 0 ? (
          <View style={styles.empty}>
            <Feather name="layers" size={32} color={COLORS.mutedForeground} />
            <Text style={styles.emptyText}>لا توجد مشاريع بعد.</Text>
            <Pressable testID="projects-create-first" onPress={() => router.push("/builder")} style={styles.createFirst}>
              <Text style={styles.createFirstText}>أنشئ أول تطبيق</Text>
            </Pressable>
          </View>
        ) : (
          <View style={{ gap: 12, marginTop: 8 }}>
            {items.map((p) => {
              const g = (p.colors && [p.colors.primary || COLORS.primary, p.colors.accent || COLORS.accent]) || BRAND_GRADIENT;
              return (
                <Pressable key={p.id} testID="project-card" onPress={() => router.push(`/app-view?id=${p.id}`)} style={[styles.card, panelShadow]}>
                  <LinearGradient colors={g as any} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.thumb}>
                    <Feather name="smartphone" size={22} color="#000" />
                  </LinearGradient>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cardName} numberOfLines={1}>{p.name}</Text>
                    <Text style={styles.cardMeta}>{p.vibe || "تطبيق"} · نسخة {p.version_no || 1}</Text>
                  </View>
                  <Pressable testID="project-delete" onPress={() => remove(p.id)} hitSlop={8} style={styles.del}><Feather name="trash-2" size={16} color={COLORS.destructive} /></Pressable>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontFamily: FONTS.extra, fontSize: 24, color: COLORS.foreground },
  newBtn: { flexDirection: "row", alignItems: "center", gap: 6, borderRadius: RADIUS.pill, backgroundColor: COLORS.primary, paddingHorizontal: 14, paddingVertical: 9 },
  newText: { fontFamily: FONTS.bold, fontSize: 13, color: COLORS.primaryForeground },
  empty: { alignItems: "center", justifyContent: "center", paddingVertical: 60, gap: 14 },
  emptyText: { fontFamily: FONTS.medium, fontSize: 14, color: COLORS.mutedForeground },
  createFirst: { borderRadius: RADIUS.pill, borderWidth: 1, borderColor: COLORS.primary, paddingHorizontal: 18, paddingVertical: 10 },
  createFirstText: { fontFamily: FONTS.bold, fontSize: 13, color: COLORS.primary },
  card: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.card, padding: 12 },
  thumb: { width: 54, height: 54, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" },
  cardName: { fontFamily: FONTS.bold, fontSize: 15, color: COLORS.foreground, textAlign: "right" },
  cardMeta: { fontFamily: FONTS.body, fontSize: 12, color: COLORS.mutedForeground, textAlign: "right", marginTop: 4 },
  del: { width: 34, height: 34, borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary },
});
