import React, { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, TextInput, Pressable, ScrollView, StyleSheet, ActivityIndicator, Modal } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useLocalSearchParams, useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Feather, Ionicons } from "@expo/vector-icons";

import { Screen } from "@/src/components/ui";
import { AppPreview } from "@/src/components/AppPreview";
import { COLORS, BRAND_GRADIENT, FONTS, RADIUS, glowShadow, panelShadow } from "@/src/theme/colors";
import { api } from "@/src/api/client";

export default function AppView() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [name, setName] = useState("");
  const [spec, setSpec] = useState<any>(null);
  const [versions, setVersions] = useState<{ version_no: number }[]>([]);
  const [currentVersion, setCurrentVersion] = useState(1);
  const [loading, setLoading] = useState(true);
  const [instruction, setInstruction] = useState("");
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const scrollRef = useRef<ScrollView>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const data = await api<any>(`/api/apps/${id}`);
      setName(data.name);
      setSpec(data.spec);
      setVersions(data.versions || []);
      setCurrentVersion(data.current_version || 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const applyEdit = useCallback(async () => {
    const val = instruction.trim();
    if (!val || editing) return;
    setEditing(true);
    setError(null);
    try {
      const res = await api<any>(`/api/apps/${id}/edit`, { method: "POST", body: JSON.stringify({ instruction: val }) });
      setSpec(res.spec);
      setCurrentVersion(res.version_no);
      setVersions((prev) => [{ version_no: res.version_no }, ...prev]);
      setInstruction("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setEditing(false);
    }
  }, [instruction, editing, id]);

  const loadVersion = useCallback(async (n: number) => {
    try {
      const res = await api<any>(`/api/apps/${id}/versions/${n}`);
      setSpec(res.spec);
      setCurrentVersion(n);
    } catch {
      /* ignore */
    }
  }, [id]);

  const notify = (m: string) => { setToast(m); setTimeout(() => setToast(null), 2200); };

  if (loading) {
    return <Screen><View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><ActivityIndicator color={COLORS.primary} size="large" /></View></Screen>;
  }

  return (
    <Screen>
      <View style={{ paddingTop: insets.top }}>
        <View style={styles.topBar}>
          <Pressable testID="appview-back" onPress={() => router.back()} hitSlop={8} style={styles.iconBtn}><Ionicons name="chevron-forward" size={22} color={COLORS.foreground} /></Pressable>
          <Text style={styles.appTitle} numberOfLines={1}>{name || "التطبيق"}</Text>
          <Pressable testID="appview-fullscreen" onPress={() => setFullscreen(true)} hitSlop={8} style={styles.iconBtn}><Feather name="maximize-2" size={18} color={COLORS.foreground} /></Pressable>
        </View>
      </View>

      <KeyboardAvoidingView behavior="translate-with-padding" keyboardVerticalOffset={insets.top + 50} style={{ flex: 1 }}>
        <ScrollView ref={scrollRef} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 16 }} showsVerticalScrollIndicator={false}>
          {/* versions */}
          {versions.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 10 }}>
              {versions.map((v) => {
                const active = v.version_no === currentVersion;
                return (
                  <Pressable key={v.version_no} testID={`version-${v.version_no}`} onPress={() => loadVersion(v.version_no)} style={[styles.verChip, active && styles.verChipActive]}>
                    <Text style={[styles.verText, active && { color: COLORS.primary }]}>نسخة {v.version_no}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}

          {/* phone preview */}
          <View style={[styles.phoneFrame, panelShadow]}>
            <View style={styles.phoneNotch} />
            <View style={styles.phoneScreen}>
              {spec ? <AppPreview spec={spec} /> : <Text style={{ color: COLORS.mutedForeground, textAlign: "center", marginTop: 40 }}>لا يوجد تصميم</Text>}
            </View>
          </View>

          {/* build actions */}
          <View style={styles.buildRow}>
            <Pressable testID="build-apk" onPress={() => notify("سيصبح البناء متاحًا عند تفعيل محرك البناء الحقيقي.")} style={styles.buildBtn}><Feather name="smartphone" size={14} color={COLORS.mutedForeground} /><Text style={styles.buildText}>بناء APK</Text></Pressable>
            <Pressable testID="build-aab" onPress={() => notify("سيصبح التصدير متاحًا عند تفعيل محرك البناء الحقيقي.")} style={styles.buildBtn}><Feather name="package" size={14} color={COLORS.mutedForeground} /><Text style={styles.buildText}>تصدير AAB</Text></Pressable>
          </View>

          {error && <View style={styles.errorBox}><Text style={styles.errorText}>{error}</Text></View>}
        </ScrollView>

        {/* edit chat bar */}
        <View style={[styles.editWrap, { paddingBottom: insets.bottom > 0 ? insets.bottom : 12 }]}>
          <View style={[styles.editBar, panelShadow]}>
            <TextInput testID="appview-edit-input" value={instruction} onChangeText={setInstruction} placeholder="ماذا تريد أن أعدّل؟ (مثال: اجعله أسود وذهبي)" placeholderTextColor={COLORS.mutedForeground} style={styles.editInput} multiline textAlign="right" editable={!editing} />
            <Pressable testID="appview-edit-send" onPress={applyEdit} disabled={editing || !instruction.trim()} style={{ opacity: editing || !instruction.trim() ? 0.4 : 1 }}>
              <LinearGradient colors={BRAND_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.editSend, glowShadow]}>
                {editing ? <ActivityIndicator size="small" color={COLORS.primaryForeground} /> : <Feather name="send" size={16} color={COLORS.primaryForeground} style={{ transform: [{ scaleX: -1 }] }} />}
              </LinearGradient>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>

      {toast && <View style={[styles.toast, { bottom: insets.bottom + 90 }]}><Text style={styles.toastText}>{toast}</Text></View>}

      <Modal visible={fullscreen} animationType="slide" onRequestClose={() => setFullscreen(false)}>
        <View style={{ flex: 1, backgroundColor: COLORS.background, paddingTop: insets.top }}>
          <View style={styles.fsBar}>
            <Text style={styles.appTitle}>{name}</Text>
            <Pressable testID="fs-close" onPress={() => setFullscreen(false)} hitSlop={8} style={styles.iconBtn}><Feather name="x" size={22} color={COLORS.foreground} /></Pressable>
          </View>
          <View style={{ flex: 1, paddingBottom: insets.bottom }}>{spec && <AppPreview spec={spec} />}</View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  topBar: { height: 50, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16 },
  iconBtn: { width: 38, height: 38, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary },
  appTitle: { flex: 1, fontFamily: FONTS.extra, fontSize: 17, color: COLORS.foreground, textAlign: "center", marginHorizontal: 10 },
  verChip: { flexShrink: 0, borderRadius: RADIUS.pill, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary, paddingHorizontal: 14, paddingVertical: 7 },
  verChipActive: { borderColor: "rgba(242,178,60,0.6)", backgroundColor: "rgba(242,178,60,0.14)" },
  verText: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.mutedForeground },
  phoneFrame: { marginTop: 8, borderRadius: 36, borderWidth: 8, borderColor: "#000", backgroundColor: "#000", overflow: "hidden", height: 620 },
  phoneNotch: { position: "absolute", top: 0, alignSelf: "center", width: 120, height: 22, backgroundColor: "#000", borderBottomLeftRadius: 14, borderBottomRightRadius: 14, zIndex: 5 },
  phoneScreen: { flex: 1, borderRadius: 28, overflow: "hidden" },
  buildRow: { marginTop: 16, flexDirection: "row", gap: 8 },
  buildBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: RADIUS.md, borderWidth: 1, borderStyle: "dashed", borderColor: COLORS.borderStrong, paddingVertical: 12 },
  buildText: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.mutedForeground },
  errorBox: { marginTop: 14, borderRadius: RADIUS.md, borderWidth: 1, borderColor: "rgba(225,75,59,0.4)", backgroundColor: COLORS.destructiveBg, padding: 12 },
  errorText: { fontFamily: FONTS.medium, fontSize: 12, color: "#FCA5A5", textAlign: "right" },
  editWrap: { paddingHorizontal: 16, paddingTop: 4 },
  editBar: { flexDirection: "row", alignItems: "flex-end", gap: 8, borderRadius: RADIUS.xxl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.card, padding: 8 },
  editInput: { flex: 1, maxHeight: 120, minHeight: 44, fontFamily: FONTS.body, fontSize: 14, color: COLORS.foreground, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 8 },
  editSend: { width: 44, height: 44, borderRadius: RADIUS.lg, alignItems: "center", justifyContent: "center" },
  toast: { position: "absolute", alignSelf: "center", backgroundColor: COLORS.surfaceStrong, borderRadius: RADIUS.pill, paddingHorizontal: 18, paddingVertical: 12, borderWidth: 1, borderColor: COLORS.border },
  toastText: { fontFamily: FONTS.medium, fontSize: 12, color: COLORS.foreground, textAlign: "center" },
  fsBar: { height: 50, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16 },
});
