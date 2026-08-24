import React, { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet, ActivityIndicator } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { LinearGradient } from "expo-linear-gradient";
import { Image } from "expo-image";
import { Feather, Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import * as ImagePicker from "expo-image-picker";

import { Screen, Header, BrandButton, brandTextStyle } from "@/src/components/ui";
import { COLORS, BRAND_GRADIENT, FONTS, RADIUS, glowShadow, panelShadow } from "@/src/theme/colors";
import { api } from "@/src/api/client";

const EXAMPLES = [
  { emoji: "🛒", label: "متجر إلكتروني", prompt: "أنشئ لي تطبيق متجر إلكتروني فاخر للملابس بتصميم أسود وذهبي، مع صفحة رئيسية للمنتجات، تفاصيل منتج، سلة تسوق، حساب مستخدم، وبحث." },
  { emoji: "🍔", label: "مطعم", prompt: "أنشئ تطبيق مطعم عصري بألوان دافئة، مع قائمة طعام مصنّفة، تفاصيل الطبق، سلة طلبات، تتبع الطلب، وحساب المستخدم." },
  { emoji: "🎮", label: "ألعاب", prompt: "أنشئ تطبيق ألعاب فاخر باللون الأسود والذهبي، فيه تسجيل دخول، ملف شخصي، متجر عملات، قائمة ألعاب، ودردشة." },
  { emoji: "💬", label: "دردشة", prompt: "أنشئ تطبيق دردشة حديث بتصميم أنيق، مع قائمة المحادثات، شاشة محادثة، جهات الاتصال، والملف الشخصي." },
  { emoji: "📱", label: "شبكة اجتماعية", prompt: "أنشئ تطبيق شبكة اجتماعية عصري، مع خلاصة المنشورات، إنشاء منشور، الإشعارات، والملف الشخصي." },
  { emoji: "💰", label: "مالي", prompt: "أنشئ تطبيق محفظة مالية احترافي، مع رصيد، تحويلات، سجل المعاملات، بطاقات، وإحصائيات." },
  { emoji: "🏋️", label: "رياضي", prompt: "أنشئ تطبيق لياقة بدنية بتصميم حيوي، مع خطط تمارين، تتبع النشاط، إحصائيات، وملف شخصي." },
  { emoji: "🎓", label: "تعليمي", prompt: "أنشئ منصة تعليمية أنيقة، مع الدورات، تفاصيل الدورة، التقدم، والملف الشخصي." },
];

const STAGES = [
  "تحليل فكرتك…",
  "فهم نوع التطبيق وهويته…",
  "تحديد الصفحات وتجربة المستخدم…",
  "تصميم الواجهة والمكوّنات…",
  "بناء الهوية البصرية…",
  "تجهيز المعاينة التفاعلية…",
];

const STAGES_VISION = [
  "تحليل الصورة المرفقة…",
  "استخلاص الطابع البصري…",
  "فهم نوع التطبيق وهويته…",
  "تصميم الشاشات والمكوّنات…",
  "بناء الهوية البصرية…",
  "تجهيز المعاينة التفاعلية…",
];

export default function Builder() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [idea, setIdea] = useState("");
  const [image, setImage] = useState<{ id: string; uri: string } | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const stageTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => { if (stageTimer.current) clearInterval(stageTimer.current); }, []);

  const pickImage = useCallback(async () => {
    const current = await ImagePicker.getMediaLibraryPermissionsAsync();
    let status = current.status;
    if (status !== "granted" && current.canAskAgain) {
      status = (await ImagePicker.requestMediaLibraryPermissionsAsync()).status;
    }
    if (status !== "granted") {
      setError("للوصول إلى الصور، فعّل الإذن من الإعدادات.");
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.75, base64: true });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];
    if (!asset.base64) return;
    try {
      setUploadingImage(true);
      setError(null);
      const up = await api<any>("/api/images/upload", {
        method: "POST",
        body: JSON.stringify({ data: asset.base64, mime_type: asset.mimeType || "image/jpeg" }),
      });
      setImage({ id: up.id, uri: asset.uri });
    } catch (e) {
      setError((e as Error).message || "تعذّر رفع الصورة.");
    } finally {
      setUploadingImage(false);
    }
  }, []);

  const useVision = !!image;
  const stagesList = useVision ? STAGES_VISION : STAGES;

  const generate = async () => {
    if (busy || uploadingImage) return;
    if (!image && idea.trim().length < 3) return;
    setBusy(true);
    setError(null);
    setStage(0);
    stageTimer.current = setInterval(() => setStage((s) => (s < stagesList.length - 1 ? s + 1 : s)), 1400);
    try {
      let res: { project_id: string };
      if (image) {
        res = await api<{ project_id: string }>("/api/apps/generate-from-image", { method: "POST", body: JSON.stringify({ image_id: image.id, idea }) });
      } else {
        res = await api<{ project_id: string }>("/api/apps/generate", { method: "POST", body: JSON.stringify({ idea }) });
      }
      if (stageTimer.current) clearInterval(stageTimer.current);
      setStage(stagesList.length - 1);
      router.push(`/app-view?id=${res.project_id}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      if (stageTimer.current) clearInterval(stageTimer.current);
      setBusy(false);
    }
  };

  if (busy) {
    return (
      <Screen>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 32 }}>
          <LinearGradient colors={BRAND_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.buildBadge, glowShadow]}>
            <ActivityIndicator color={COLORS.primaryForeground} size="large" />
          </LinearGradient>
          <Text style={styles.buildTitle}>{useVision ? "نحلّل الصورة ونبني تطبيقك…" : "نبني تطبيقك…"}</Text>
          <View style={{ marginTop: 24, width: "100%", gap: 12 }}>
            {stagesList.map((s, i) => (
              <View key={i} style={styles.stageRow}>
                {i < stage ? (
                  <Feather name="check-circle" size={18} color={COLORS.accent} />
                ) : i === stage ? (
                  <ActivityIndicator size="small" color={COLORS.primary} />
                ) : (
                  <Feather name="circle" size={18} color={COLORS.muted} />
                )}
                <Text style={[styles.stageText, { color: i <= stage ? COLORS.foreground : COLORS.mutedForeground }]}>{s}</Text>
              </View>
            ))}
          </View>
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <View style={{ paddingTop: insets.top }}>
        <Header active={null} />
      </View>
      <KeyboardAwareScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 24, paddingBottom: insets.bottom + 40 }} bottomOffset={24} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={{ alignItems: "center" }}>
          <LinearGradient colors={BRAND_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.heroBadge, glowShadow]}>
            <Ionicons name="sparkles" size={26} color={COLORS.primaryForeground} />
          </LinearGradient>
          <Text style={styles.title}>ماذا تريد أن نبني لك؟</Text>
          <Text style={styles.sub}>اكتب فكرتك أو أرفق صورة، وسنحوّلها إلى تصميم تطبيق تفاعلي كامل.</Text>
        </View>

        <View style={[styles.inputCard, panelShadow]}>
          {image ? (
            <View style={styles.imageBar} testID="builder-image-preview">
              <Image source={{ uri: image.uri }} style={styles.imageThumb} contentFit="cover" />
              <Text style={styles.imageLabel}>سيُبنى التطبيق مستوحًى من هذه الصورة.</Text>
              <Pressable testID="builder-remove-image" onPress={() => setImage(null)} style={styles.removeImage}><Feather name="x" size={16} color={COLORS.foreground} /></Pressable>
            </View>
          ) : null}

          <View style={styles.inputRow}>
            <Pressable testID="builder-plus-image" onPress={pickImage} disabled={uploadingImage} style={styles.plusBtn} hitSlop={6}>
              {uploadingImage ? <ActivityIndicator size="small" color={COLORS.foreground} /> : <Feather name="plus" size={22} color={COLORS.foreground} />}
            </Pressable>
            <TextInput
              testID="builder-idea-input"
              value={idea}
              onChangeText={setIdea}
              placeholder={image ? "أضف تعليمات إضافية (اختياري)…" : "مثال: تطبيق متجر فاخر للملابس بتصميم أسود وذهبي…"}
              placeholderTextColor={COLORS.mutedForeground}
              multiline
              textAlign="right"
              style={styles.input}
            />
          </View>
        </View>

        <Text style={styles.examplesLabel}>أو ابدأ من مثال</Text>
        <View style={styles.examples}>
          {EXAMPLES.map((ex) => (
            <Pressable key={ex.label} testID="builder-example" onPress={() => setIdea(ex.prompt)} style={styles.example}>
              <Text style={{ fontSize: 16 }}>{ex.emoji}</Text>
              <Text style={styles.exampleText}>{ex.label}</Text>
            </Pressable>
          ))}
        </View>

        {error && <View style={styles.errorBox}><Text style={styles.errorText}>{error}</Text></View>}

        <BrandButton testID="builder-generate" onPress={generate} disabled={(!image && idea.trim().length < 3) || uploadingImage} style={{ marginTop: 24 }}>
          <Ionicons name="sparkles" size={18} color={COLORS.primaryForeground} />
          <Text style={[brandTextStyle(), { fontFamily: FONTS.extra, fontSize: 17 }]}>{image ? "أنشئ التطبيق من الصورة" : "أنشئ التطبيق"}</Text>
        </BrandButton>

        <Pressable testID="builder-projects" onPress={() => router.push("/projects")} style={styles.projectsLink}>
          <Feather name="folder" size={16} color={COLORS.primary} />
          <Text style={styles.projectsText}>مشاريعي</Text>
        </Pressable>
      </KeyboardAwareScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  heroBadge: { width: 60, height: 60, borderRadius: RADIUS.xl, alignItems: "center", justifyContent: "center" },
  title: { marginTop: 20, fontFamily: FONTS.extra, fontSize: 28, color: COLORS.foreground, textAlign: "center" },
  sub: { marginTop: 10, fontFamily: FONTS.body, fontSize: 14, color: COLORS.mutedForeground, textAlign: "center", lineHeight: 22, maxWidth: 320 },
  inputCard: { marginTop: 28, borderRadius: RADIUS.xxxl, borderWidth: 1, borderColor: COLORS.borderStrong, backgroundColor: COLORS.card, padding: 8 },
  inputRow: { flexDirection: "row", alignItems: "flex-start", gap: 6 },
  plusBtn: { width: 44, height: 44, borderRadius: RADIUS.lg, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary, marginTop: 6 },
  input: { flex: 1, minHeight: 130, padding: 14, fontFamily: FONTS.body, fontSize: 15, color: COLORS.foreground, textAlignVertical: "top", lineHeight: 24 },
  imageBar: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, padding: 8, marginBottom: 6 },
  imageThumb: { width: 44, height: 44, borderRadius: RADIUS.sm },
  imageLabel: { flex: 1, fontFamily: FONTS.medium, fontSize: 12, color: COLORS.mutedForeground, textAlign: "right" },
  removeImage: { width: 30, height: 30, borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.muted },
  examplesLabel: { marginTop: 24, marginBottom: 12, fontFamily: FONTS.bold, fontSize: 13, color: COLORS.mutedForeground, textAlign: "right" },
  examples: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  example: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: RADIUS.pill, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary, paddingHorizontal: 14, paddingVertical: 10 },
  exampleText: { fontFamily: FONTS.bold, fontSize: 13, color: COLORS.foreground },
  errorBox: { marginTop: 16, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: "rgba(225,75,59,0.4)", backgroundColor: COLORS.destructiveBg, padding: 14 },
  errorText: { fontFamily: FONTS.medium, fontSize: 13, color: "#FCA5A5", textAlign: "right" },
  projectsLink: { marginTop: 20, alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 8 },
  projectsText: { fontFamily: FONTS.bold, fontSize: 14, color: COLORS.primary },
  buildBadge: { width: 76, height: 76, borderRadius: RADIUS.xxl, alignItems: "center", justifyContent: "center" },
  buildTitle: { marginTop: 24, fontFamily: FONTS.extra, fontSize: 22, color: COLORS.foreground },
  stageRow: { flexDirection: "row-reverse", alignItems: "center", gap: 12, justifyContent: "flex-end" },
  stageText: { fontFamily: FONTS.medium, fontSize: 14, textAlign: "right" },
});
