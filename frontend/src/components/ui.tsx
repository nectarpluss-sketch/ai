import React from "react";
import { View, Text, Pressable, ScrollView, StyleSheet, StyleProp, ViewStyle, TextStyle } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons, Feather } from "@expo/vector-icons";
import { useRouter, usePathname } from "expo-router";
import { COLORS, BRAND_GRADIENT, FONTS, RADIUS, glowShadow } from "@/src/theme/colors";

/** Full-screen dark canvas with the hero glow overlay (radial amber+cyan). */
export function Screen({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.screen, style]}>
      <LinearGradient
        pointerEvents="none"
        colors={["rgba(242,178,60,0.16)", "rgba(52,203,206,0.10)", "transparent"]}
        locations={[0, 0.35, 0.8]}
        start={{ x: 0.9, y: 0 }}
        end={{ x: 0.1, y: 0.6 }}
        style={StyleSheet.absoluteFill}
      />
      {children}
    </View>
  );
}

/** AI M580 wordmark + gradient sparkle badge. */
export function Logo({ compact = false }: { compact?: boolean }) {
  const badge = compact ? 34 : 36;
  return (
    <View style={styles.logoRow}>
      <LinearGradient colors={BRAND_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.logoBadge, { width: badge, height: badge }, glowShadow]}>
        <Ionicons name="sparkles" size={compact ? 18 : 20} color={COLORS.primaryForeground} />
      </LinearGradient>
      <Text style={styles.logoText}>
        AI <Text style={styles.logoAccent}>M580</Text>
      </Text>
    </View>
  );
}

/** Top header: logo + account button, with a horizontal section pill row. */
export function Header({ active }: { active?: "chat" | "images" | "video" | "library" | "builder" | null }) {
  const router = useRouter();
  return (
    <View>
      <View style={styles.header}>
        <Pressable testID="logo-home-button" onPress={() => router.push("/")} hitSlop={8}>
          <Logo compact />
        </Pressable>
        <Pressable testID="account-button" onPress={() => router.push("/library")} hitSlop={8} style={styles.accountBtn}>
          <Feather name="user" size={18} color={COLORS.foreground} />
        </Pressable>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.navRow}
        style={styles.navScroll}
      >
        <NavPill label="محادثة" icon="message-square" activeState={active === "chat"} onPress={() => router.push("/chat")} testID="nav-chat" />
        <NavPill label="صور" icon="image" activeState={active === "images"} onPress={() => router.push("/images")} testID="nav-images" />
        <NavPill label="فيديو" icon="film" activeState={active === "video"} onPress={() => router.push("/video")} testID="nav-video" />
        <NavPill label="إنشاء تطبيق" icon="layers" activeState={active === "builder"} onPress={() => router.push("/builder")} testID="nav-builder" />
        <NavPill label="أعمالي" icon="grid" activeState={active === "library"} onPress={() => router.push("/library")} testID="nav-library" />
      </ScrollView>
    </View>
  );
}

function NavPill({ label, icon, activeState, onPress, testID }: { label: string; icon: any; activeState: boolean; onPress: () => void; testID: string }) {
  if (activeState) {
    return (
      <Pressable testID={testID} onPress={onPress}>
        <LinearGradient colors={BRAND_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.pill, glowShadow]}>
          <Feather name={icon} size={14} color={COLORS.primaryForeground} />
          <Text style={[styles.pillText, { color: COLORS.primaryForeground, fontFamily: FONTS.bold }]}>{label}</Text>
        </LinearGradient>
      </Pressable>
    );
  }
  return (
    <Pressable testID={testID} onPress={onPress} style={styles.pillInactive}>
      <Feather name={icon} size={14} color={COLORS.mutedForeground} />
      <Text style={[styles.pillText, { color: COLORS.mutedForeground }]}>{label}</Text>
    </Pressable>
  );
}

/** Primary gradient (brand) button. */
export function BrandButton({
  onPress,
  disabled,
  children,
  style,
  testID,
}: {
  onPress?: () => void;
  disabled?: boolean;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  return (
    <Pressable testID={testID} onPress={onPress} disabled={disabled} style={({ pressed }) => [{ opacity: disabled ? 0.5 : pressed ? 0.92 : 1 }, style]}>
      <LinearGradient colors={BRAND_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.brandBtn}>
        {children}
      </LinearGradient>
    </Pressable>
  );
}

export function brandTextStyle(): TextStyle {
  return { color: COLORS.primaryForeground, fontFamily: FONTS.bold };
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.background },
  logoRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  logoBadge: { borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" },
  logoText: { fontFamily: FONTS.display, fontSize: 18, color: COLORS.foreground, fontWeight: "700", letterSpacing: 0.5 },
  logoAccent: { color: COLORS.primary },
  header: {
    height: 56,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
  },
  accountBtn: {
    width: 38,
    height: 38,
    borderRadius: RADIUS.md,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.secondary,
  },
  navScroll: {
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  navRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 12,
    paddingTop: 2,
  },
  pill: { flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 16, paddingVertical: 9, borderRadius: RADIUS.pill },
  pillInactive: { flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 16, paddingVertical: 9, borderRadius: RADIUS.pill, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary },
  pillText: { fontSize: 13, fontFamily: FONTS.medium },
  brandBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: RADIUS.xl, paddingVertical: 16 },
});
