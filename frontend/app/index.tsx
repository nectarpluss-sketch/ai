import React from "react";
import { View, Text, ScrollView, Pressable, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import { Feather, MaterialCommunityIcons, Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";

import { Screen, Header } from "@/src/components/ui";
import { COLORS, BRAND_GRADIENT, FONTS, RADIUS, glowShadow, panelShadow } from "@/src/theme/colors";
import { useAuth } from "@/src/context/AuthContext";

export default function Home() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();

  return (
    <Screen>
      <View style={{ paddingTop: insets.top }}>
        <Header active={null} />
      </View>

      <ScrollView
        testID="home-scroll"
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 24, paddingBottom: insets.bottom + 32 }}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.greeting}>أهلًا {user?.name || "بك"} 👋</Text>
        <Text style={styles.h1}>ماذا تريد أن تفعل؟</Text>
        <Text style={styles.sub}>محادثة ذكية، توليد صور، وإنشاء فيديو بالذكاء الاصطناعي.</Text>

        <Pressable testID="home-builder-card" onPress={() => router.push("/builder")} style={({ pressed }) => [pressed && { opacity: 0.92 }]}>
          <LinearGradient colors={BRAND_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.featured, glowShadow]}>
            <View style={styles.featuredBadge}>
              <Ionicons name="sparkles" size={22} color={COLORS.primaryForeground} />
            </View>
            <Text style={styles.featuredTitle}>✨ إنشاء تطبيق</Text>
            <Text style={styles.featuredDesc}>حوّل فكرتك إلى تصميم تطبيق تفاعلي كامل بالذكاء الاصطناعي.</Text>
            <View style={styles.featuredCta}>
              <Text style={styles.featuredCtaText}>ابدأ البناء</Text>
              <Ionicons name="arrow-back" size={16} color={COLORS.primaryForeground} />
            </View>
          </LinearGradient>
        </Pressable>

        <View style={styles.cards}>
          <BigCard
            testID="home-chat-card"
            onPress={() => router.push("/chat")}
            icon={<Feather name="message-square" size={24} color={COLORS.primaryForeground} />}
            title="محادثة الذكاء الاصطناعي"
            desc="إجابات حقيقية تظهر تدريجيًا، مع حفظ محادثاتك."
            cta="ابدأ المحادثة"
          />
          <BigCard
            testID="home-images-card"
            onPress={() => router.push("/images")}
            icon={<Feather name="image" size={24} color={COLORS.primaryForeground} />}
            title="توليد الصور AI"
            desc="حوّل وصفك إلى صورة فريدة خلال ثوانٍ."
            cta="أنشئ صورة"
          />
          <BigCard
            testID="home-video-card"
            onPress={() => router.push("/video")}
            icon={<MaterialCommunityIcons name="movie-open" size={24} color={COLORS.primaryForeground} />}
            title="إنشاء فيديو AI"
            desc="اكتب وصفًا، أضف صورة مرجعية، واحصل على فيديو بالصوت."
            cta="أنشئ فيديو"
          />
        </View>

        <Pressable testID="home-library-row" onPress={() => router.push("/library")} style={styles.libraryRow}>
          <View style={styles.libIconWrap}>
            <Feather name="grid" size={18} color={COLORS.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.libTitle}>أعمالي</Text>
            <Text style={styles.libDesc}>كل صورك وفيديوهاتك ومحادثاتك في مكان واحد.</Text>
          </View>
          <Ionicons name="chevron-back" size={18} color={COLORS.mutedForeground} />
        </Pressable>

        <View style={styles.features}>
          <Feature icon={<Feather name="zap" size={15} color={COLORS.primary} />} title="سريع" desc="بث مباشر للإجابة." />
          <Feature icon={<MaterialCommunityIcons name="auto-fix" size={15} color={COLORS.primary} />} title="حقيقي" desc="نماذج AI فعلية." />
          <Feature icon={<Feather name="shield" size={15} color={COLORS.primary} />} title="آمن" desc="مفاتيحك محمية." />
        </View>
      </ScrollView>
    </Screen>
  );
}

function BigCard({ onPress, icon, title, desc, cta, testID }: { onPress: () => void; icon: React.ReactNode; title: string; desc: string; cta: string; testID: string }) {
  return (
    <Pressable testID={testID} onPress={onPress} style={({ pressed }) => [styles.bigCard, panelShadow, pressed && { transform: [{ translateY: -2 }], borderColor: "rgba(242,178,60,0.4)" }]}>
      <LinearGradient colors={BRAND_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.bigIcon, glowShadow]}>
        {icon}
      </LinearGradient>
      <Text style={styles.bigTitle}>{title}</Text>
      <Text style={styles.bigDesc}>{desc}</Text>
      <View style={styles.ctaRow}>
        <Text style={styles.ctaText}>{cta}</Text>
        <Ionicons name="arrow-back" size={16} color={COLORS.primary} />
      </View>
    </Pressable>
  );
}

function Feature({ icon, title, desc }: { icon: React.ReactNode; title: string; desc: string }) {
  return (
    <View style={styles.feature}>
      <View style={styles.featureHead}>
        {icon}
        <Text style={styles.featureTitle}>{title}</Text>
      </View>
      <Text style={styles.featureDesc}>{desc}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  greeting: { fontFamily: FONTS.bold, fontSize: 15, color: COLORS.mutedForeground, textAlign: "right" },
  h1: { marginTop: 8, fontFamily: FONTS.extra, fontSize: 30, color: COLORS.foreground, textAlign: "right", lineHeight: 40 },
  sub: { marginTop: 8, fontFamily: FONTS.body, fontSize: 14, color: COLORS.mutedForeground, textAlign: "right", lineHeight: 22 },
  cards: { marginTop: 16, gap: 14 },
  featured: { marginTop: 24, borderRadius: RADIUS.xxxl, padding: 22, overflow: "hidden" },
  featuredBadge: { width: 48, height: 48, borderRadius: RADIUS.lg, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.18)" },
  featuredTitle: { marginTop: 14, fontFamily: FONTS.extra, fontSize: 24, color: COLORS.primaryForeground, textAlign: "right" },
  featuredDesc: { marginTop: 6, fontFamily: FONTS.bold, fontSize: 13, color: COLORS.primaryForeground, opacity: 0.85, textAlign: "right", lineHeight: 20 },
  featuredCta: { marginTop: 16, flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "flex-end" },
  featuredCtaText: { fontFamily: FONTS.extra, fontSize: 14, color: COLORS.primaryForeground },
  bigCard: { overflow: "hidden", borderRadius: RADIUS.xxxl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.card, padding: 20 },
  bigIcon: { width: 52, height: 52, borderRadius: RADIUS.lg, alignItems: "center", justifyContent: "center" },
  bigTitle: { marginTop: 16, fontFamily: FONTS.extra, fontSize: 20, color: COLORS.foreground, textAlign: "right" },
  bigDesc: { marginTop: 6, fontFamily: FONTS.body, fontSize: 13, color: COLORS.mutedForeground, lineHeight: 20, textAlign: "right" },
  ctaRow: { marginTop: 16, flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "flex-end" },
  ctaText: { fontFamily: FONTS.bold, fontSize: 14, color: COLORS.primary },
  libraryRow: { marginTop: 16, flexDirection: "row", alignItems: "center", gap: 12, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary, padding: 16 },
  libIconWrap: { width: 40, height: 40, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(242,178,60,0.14)" },
  libTitle: { fontFamily: FONTS.bold, fontSize: 15, color: COLORS.foreground, textAlign: "right" },
  libDesc: { marginTop: 2, fontFamily: FONTS.body, fontSize: 12, color: COLORS.mutedForeground, textAlign: "right" },
  features: { marginTop: 24, gap: 12 },
  feature: { borderRadius: RADIUS.xl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary, padding: 16 },
  featureHead: { flexDirection: "row", alignItems: "center", gap: 8, justifyContent: "flex-end" },
  featureTitle: { fontFamily: FONTS.bold, fontSize: 14, color: COLORS.foreground },
  featureDesc: { marginTop: 6, fontFamily: FONTS.body, fontSize: 12, color: COLORS.mutedForeground, textAlign: "right", lineHeight: 18 },
});
