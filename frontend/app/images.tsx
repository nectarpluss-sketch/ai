import React, { useCallback, useEffect, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet, ActivityIndicator } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import * as Sharing from "expo-sharing";
import * as FileSystem from "expo-file-system/legacy";

import { Screen, Header, BrandButton, brandTextStyle } from "@/src/components/ui";
import { COLORS, FONTS, RADIUS, panelShadow } from "@/src/theme/colors";
import { useAuth } from "@/src/context/AuthContext";
import { api, mediaUrl } from "@/src/api/client";

type ImageItem = { id: string; url: string; prompt: string; created_at?: string };

export default function ImagesPage() {
  const insets = useSafeAreaInsets();
  const { token } = useAuth();
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState<ImageItem | null>(null);
  const [items, setItems] = useState<ImageItem[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setItems(await api<ImageItem[]>("/api/images"));
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const generate = useCallback(async () => {
    if (busy || prompt.trim().length < 3) return;
    setBusy(true);
    setError(null);
    setCurrent(null);
    try {
      const res = await api<ImageItem>("/api/images/generate", { method: "POST", body: JSON.stringify({ prompt }) });
      setCurrent(res);
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [busy, prompt, load]);

  const share = useCallback(async (item: ImageItem) => {
    try {
      setSaving(true);
      const target = `${FileSystem.cacheDirectory}nova-image-${Date.now()}.png`;
      const { uri } = await FileSystem.downloadAsync(mediaUrl(item.url, token), target);
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType: "image/png", dialogTitle: "حفظ / مشاركة الصورة" });
    } catch {
      setError("تعذّر حفظ الصورة.");
    } finally {
      setSaving(false);
    }
  }, [token]);

  const remove = useCallback(async (id: string) => {
    try {
      await api(`/api/images/${id}`, { method: "DELETE" });
      setItems((prev) => prev.filter((i) => i.id !== id));
      if (current?.id === id) setCurrent(null);
    } catch {
      /* ignore */
    }
  }, [current]);

  return (
    <Screen>
      <View style={{ paddingTop: insets.top }}>
        <Header active="images" />
      </View>

      <KeyboardAwareScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: insets.bottom + 40 }} bottomOffset={24} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Text style={styles.title}>توليد الصور AI</Text>
        <Text style={styles.subtitle}>اكتب وصفًا واحصل على صورة فريدة.</Text>

        <View style={[styles.panel, panelShadow]}>
          <TextInput testID="image-prompt-input" value={prompt} onChangeText={setPrompt} placeholder="صف الصورة التي تريدها…" placeholderTextColor={COLORS.mutedForeground} multiline textAlign="right" style={styles.textArea} />
          <BrandButton testID="image-generate-button" onPress={generate} disabled={busy || prompt.trim().length < 3} style={{ marginTop: 16 }}>
            {busy ? <ActivityIndicator color={COLORS.primaryForeground} /> : <Feather name="image" size={18} color={COLORS.primaryForeground} />}
            <Text style={[brandTextStyle(), { fontFamily: FONTS.extra, fontSize: 16 }]}>{busy ? "جارٍ الإنشاء…" : "إنشاء الصورة"}</Text>
          </BrandButton>
        </View>

        {error && (
          <View testID="image-error" style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {busy && (
          <View style={[styles.panel, panelShadow, { alignItems: "center", paddingVertical: 40 }]}>
            <ActivityIndicator color={COLORS.primary} size="large" />
            <Text style={styles.loadingText}>جارٍ رسم صورتك…</Text>
          </View>
        )}

        {current && !busy && (
          <View style={[styles.panel, panelShadow]} testID="image-result">
            <Image source={{ uri: mediaUrl(current.url, token) }} style={styles.resultImage} contentFit="cover" transition={200} />
            <View style={styles.resultActions}>
              <Pressable testID="image-share-button" onPress={() => share(current)} disabled={saving} style={styles.actionBtn}>
                {saving ? <ActivityIndicator size="small" color={COLORS.foreground} /> : <Feather name="download" size={15} color={COLORS.foreground} />}
                <Text style={styles.actionText}>حفظ / مشاركة</Text>
              </Pressable>
              <Pressable testID="image-again-button" onPress={() => setCurrent(null)} style={styles.actionBtn}>
                <Feather name="rotate-ccw" size={15} color={COLORS.foreground} />
                <Text style={styles.actionText}>صورة أخرى</Text>
              </Pressable>
            </View>
          </View>
        )}

        {items.length > 0 && (
          <>
            <Text style={styles.sectionTitle}>صورك السابقة</Text>
            <View style={styles.grid}>
              {items.map((it) => (
                <View key={it.id} style={styles.gridItem}>
                  <Image source={{ uri: mediaUrl(it.url, token) }} style={styles.gridImage} contentFit="cover" transition={150} />
                  <Pressable testID="image-delete" onPress={() => remove(it.id)} style={styles.gridDelete}>
                    <Feather name="trash-2" size={13} color="#fff" />
                  </Pressable>
                </View>
              ))}
            </View>
          </>
        )}
      </KeyboardAwareScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { fontFamily: FONTS.extra, fontSize: 24, color: COLORS.foreground, textAlign: "right" },
  subtitle: { fontFamily: FONTS.body, fontSize: 13, color: COLORS.mutedForeground, textAlign: "right", marginTop: 4 },
  panel: { marginTop: 20, borderRadius: RADIUS.xxxl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.card, padding: 20 },
  textArea: { minHeight: 100, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, padding: 16, fontFamily: FONTS.body, fontSize: 14, color: COLORS.foreground, textAlignVertical: "top" },
  errorBox: { marginTop: 16, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: "rgba(225,75,59,0.4)", backgroundColor: COLORS.destructiveBg, padding: 16 },
  errorText: { fontFamily: FONTS.medium, fontSize: 13, color: "#FCA5A5", textAlign: "right" },
  loadingText: { marginTop: 12, fontFamily: FONTS.medium, fontSize: 13, color: COLORS.mutedForeground },
  resultImage: { width: "100%", aspectRatio: 1, borderRadius: RADIUS.xl, backgroundColor: COLORS.surfaceStrong },
  resultActions: { marginTop: 16, flexDirection: "row", gap: 8 },
  actionBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary, paddingVertical: 12 },
  actionText: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.foreground },
  sectionTitle: { marginTop: 28, marginBottom: 12, fontFamily: FONTS.extra, fontSize: 18, color: COLORS.foreground, textAlign: "right" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  gridItem: { width: "31.5%", aspectRatio: 1, borderRadius: RADIUS.lg, overflow: "hidden", borderWidth: 1, borderColor: COLORS.border },
  gridImage: { width: "100%", height: "100%", backgroundColor: COLORS.surfaceStrong },
  gridDelete: { position: "absolute", top: 6, left: 6, width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.55)" },
});
