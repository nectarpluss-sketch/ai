import React, { useCallback, useEffect, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet, ActivityIndicator, Linking, Modal } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import * as Sharing from "expo-sharing";
import * as FileSystem from "expo-file-system/legacy";
import * as ImagePicker from "expo-image-picker";
import { useRouter } from "expo-router";

import { Screen, Header, BrandButton, brandTextStyle } from "@/src/components/ui";
import { COLORS, BRAND_GRADIENT, FONTS, RADIUS, glowShadow, panelShadow } from "@/src/theme/colors";
import { useAuth } from "@/src/context/AuthContext";
import { api, mediaUrl } from "@/src/api/client";

type ImageItem = { id: string; url: string; prompt: string; created_at?: string; kind?: string };
type SearchResult = { url: string; thumbnail?: string; title?: string; source_url?: string; source?: string };

const IMAGE_COST_FALLBACK = 5; // default WaveSpeed T2I cost (kept as safety net if /pricing fails)

/**
 * 3-in-1 image screen:
 *   1) 🔎 Real image search from the internet (backend-proxied DuckDuckGo).
 *   2) 🖼️ AI Text-to-Image generation.
 *   3) ✏️ Image-to-Image editing when a reference image is attached (+).
 * Design tokens/layout follow the existing screens — no colors/fonts changed.
 */
export default function ImagesPage() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { token, user, refreshUser } = useAuth();

  // ---- Generation / editing ----
  const [prompt, setPrompt] = useState("");
  const [refImage, setRefImage] = useState<{ id: string; uri: string } | null>(null);
  const [uploadingRef, setUploadingRef] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState<ImageItem | null>(null);
  const [items, setItems] = useState<ImageItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [imageCost, setImageCost] = useState<number>(IMAGE_COST_FALLBACK);

  // ---- Search ----
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [previewSearch, setPreviewSearch] = useState<SearchResult | null>(null);

  // ---- Load pricing + list once ----
  useEffect(() => {
    (async () => {
      try {
        const p = await api<any>("/api/pricing");
        if (p?.image?.credits) setImageCost(p.image.credits);
      } catch { /* ignore */ }
    })();
  }, []);

  const load = useCallback(async () => {
    try {
      setItems(await api<ImageItem[]>("/api/images"));
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const sufficient = (user?.role === "admin") || ((user?.credits ?? 0) >= imageCost);
  const remainingImages = imageCost > 0 && typeof user?.credits === "number"
    ? Math.floor(Math.max(0, user.credits) / imageCost)
    : null;

  // ---- Pick reference image (Image-to-Image mode) ----
  const pickRef = useCallback(async () => {
    setError(null);
    const cur = await ImagePicker.getMediaLibraryPermissionsAsync();
    let status = cur.status;
    if (status !== "granted" && cur.canAskAgain) {
      status = (await ImagePicker.requestMediaLibraryPermissionsAsync()).status;
    }
    if (status !== "granted") {
      setError("للوصول إلى الصور، فعّل الإذن من الإعدادات.");
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.85, base64: true });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];
    if (!asset.base64) return;
    try {
      setUploadingRef(true);
      const up = await api<any>("/api/images/upload", {
        method: "POST",
        body: JSON.stringify({ data: asset.base64, mime_type: asset.mimeType || "image/jpeg" }),
      });
      setRefImage({ id: up.id, uri: asset.uri });
    } catch (e) {
      setError((e as Error).message || "تعذّر رفع الصورة.");
    } finally {
      setUploadingRef(false);
    }
  }, []);

  // ---- Generate: T2I or I2I based on refImage presence ----
  const generate = useCallback(async () => {
    if (busy || prompt.trim().length < 3) return;
    if (!sufficient) {
      router.push({ pathname: "/upgrade", params: { needed: String(Math.max(0, imageCost - (user?.credits || 0))), reason: refImage ? "تعديل الصورة" : "توليد الصورة", from: "images" } } as any);
      return;
    }
    setBusy(true); setError(null); setCurrent(null);
    try {
      let res: ImageItem;
      if (refImage) {
        res = await api<ImageItem>("/api/images/edit", { method: "POST", body: JSON.stringify({ image_id: refImage.id, instruction: prompt }) });
      } else {
        res = await api<ImageItem>("/api/images/generate", { method: "POST", body: JSON.stringify({ prompt }) });
      }
      setCurrent(res);
      try { await refreshUser?.(); } catch { /* ignore */ }
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [busy, prompt, refImage, sufficient, imageCost, user, refreshUser, router, load]);

  // ---- Search (internet images, free) ----
  const runSearch = useCallback(async () => {
    if (searching || searchQuery.trim().length < 2) return;
    setSearching(true); setSearchError(null); setSearchResults([]);
    try {
      const res = await api<any>("/api/images/search", { method: "POST", body: JSON.stringify({ query: searchQuery, limit: 24 }) });
      setSearchResults(res.results || []);
    } catch (e) {
      setSearchError((e as Error).message);
    } finally {
      setSearching(false);
    }
  }, [searchQuery, searching]);

  // ---- Share/save/remove ----
  const share = useCallback(async (item: ImageItem) => {
    try {
      setSaving(true);
      const target = `${FileSystem.cacheDirectory}aim580-image-${Date.now()}.png`;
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
    } catch { /* ignore */ }
  }, [current]);

  const mode = refImage ? "تعديل الصورة (Image-to-Image)" : "توليد الصورة (Text-to-Image)";
  const primaryLabel = refImage ? "تعديل الصورة" : "إنشاء الصورة";

  return (
    <Screen>
      <View style={{ paddingTop: insets.top }}>
        <Header active="images" />
      </View>

      <KeyboardAwareScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: insets.bottom + 40 }} bottomOffset={24} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={styles.titleRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>مركز الصور</Text>
            <Text style={styles.subtitle}>بحث حقيقي من الإنترنت · توليد AI · تعديل صورة.</Text>
          </View>
          <LinearGradient colors={BRAND_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.titleBadge, glowShadow]}>
            <Feather name="image" size={22} color={COLORS.primaryForeground} />
          </LinearGradient>
        </View>

        {/* 🔎 SEARCH */}
        <View style={[styles.panel, panelShadow]}>
          <View style={styles.panelHeadRow}>
            <Text style={styles.panelHeadIcon}>🔎</Text>
            <Text style={styles.panelHead}>البحث عن الصور من الإنترنت</Text>
          </View>
          <View style={styles.searchRow}>
            <TextInput
              testID="search-input"
              value={searchQuery}
              onChangeText={setSearchQuery}
              onSubmitEditing={runSearch}
              placeholder="اكتب ما تريد البحث عنه…"
              placeholderTextColor={COLORS.mutedForeground}
              textAlign="right"
              style={styles.searchInput}
              returnKeyType="search"
            />
            <Pressable testID="search-btn" onPress={runSearch} disabled={searching || searchQuery.trim().length < 2} style={styles.searchGoBtn}>
              {searching ? <ActivityIndicator size="small" color={COLORS.foreground} /> : <Feather name="search" size={16} color={COLORS.foreground} />}
            </Pressable>
          </View>
          <Text style={styles.searchHint}>البحث مجاني — يعرض صورًا حقيقية بمصادرها (بدون توليد AI).</Text>

          {searchError && <View style={styles.errorBoxSmall}><Text style={styles.errorText}>{searchError}</Text></View>}

          {searchResults.length > 0 && (
            <View style={styles.grid}>
              {searchResults.map((r, i) => (
                <Pressable key={`${r.url}-${i}`} testID={`search-result-${i}`} onPress={() => setPreviewSearch(r)} style={styles.gridItem}>
                  <Image source={{ uri: r.thumbnail || r.url }} style={styles.gridImage} contentFit="cover" transition={120} />
                  {r.source ? <Text style={styles.gridSource} numberOfLines={1}>{r.source}</Text> : null}
                </Pressable>
              ))}
            </View>
          )}
        </View>

        {/* 🎨 GENERATE / EDIT */}
        <View style={[styles.panel, panelShadow]}>
          <View style={styles.panelHeadRow}>
            <Text style={styles.panelHeadIcon}>🎨</Text>
            <Text style={styles.panelHead}>{mode}</Text>
          </View>

          <TextInput testID="image-prompt-input" value={prompt} onChangeText={setPrompt} placeholder={refImage ? "صف التعديل المطلوب…" : "صف الصورة التي تريدها…"} placeholderTextColor={COLORS.mutedForeground} multiline textAlign="right" style={styles.textArea} />

          {/* Reference image row */}
          {refImage ? (
            <View style={styles.refRow} testID="ref-image-row">
              <Image source={{ uri: refImage.uri }} style={styles.refPreview} contentFit="cover" />
              <Text style={styles.refHint}>الصورة المرجعية — سيتم التعديل عليها.</Text>
              <Pressable testID="ref-replace" onPress={pickRef} style={styles.refAction}><Feather name="refresh-ccw" size={14} color={COLORS.foreground} /></Pressable>
              <Pressable testID="ref-remove" onPress={() => setRefImage(null)} style={styles.refAction}><Feather name="x" size={16} color={COLORS.foreground} /></Pressable>
            </View>
          ) : (
            <Pressable testID="add-ref-image" onPress={pickRef} disabled={uploadingRef} style={styles.addRefBtn}>
              {uploadingRef ? <ActivityIndicator size="small" color={COLORS.mutedForeground} /> : <Feather name="plus" size={16} color={COLORS.mutedForeground} />}
              <Text style={styles.addRefText}>{uploadingRef ? "جارٍ الرفع…" : "＋ إضافة صورة (تعديل بدل التوليد)"}</Text>
            </Pressable>
          )}

          {/* Cost + remaining */}
          <View style={styles.costBox} testID="image-cost">
            <Text style={styles.costText}>
              تكلفة هذه الصورة: {imageCost} نقطة{typeof user?.credits === "number" ? ` · رصيدك: ${user.credits}` : ""}
            </Text>
            {remainingImages !== null && (
              <Text style={styles.costHint} testID="image-remaining-count">يمكنك إنشاء ≈ {remainingImages} صورة بهذه التكلفة</Text>
            )}
          </View>

          {!sufficient && (
            <View style={styles.insufficientBox} testID="image-insufficient">
              <Feather name="alert-circle" size={14} color="#FCA5A5" />
              <Text style={styles.insufficientText}>الرصيد غير كافٍ — تحتاج {Math.max(0, imageCost - (user?.credits ?? 0))} نقطة.</Text>
              <Pressable
                testID="image-upgrade-btn"
                onPress={() => router.push({ pathname: "/upgrade", params: { needed: String(Math.max(0, imageCost - (user?.credits ?? 0))), reason: refImage ? "تعديل الصورة" : "توليد الصورة", from: "images" } } as any)}
                style={styles.upgradeInlineBtn}
              >
                <Feather name="zap" size={12} color={COLORS.primaryForeground} />
                <Text style={styles.upgradeInlineText}>ترقية</Text>
              </Pressable>
            </View>
          )}

          <BrandButton testID="image-generate-button" onPress={generate} disabled={busy || prompt.trim().length < 3 || uploadingRef} style={{ marginTop: 16 }}>
            {busy ? <ActivityIndicator color={COLORS.primaryForeground} /> : <Feather name={refImage ? "edit-3" : "image"} size={18} color={COLORS.primaryForeground} />}
            <Text style={[brandTextStyle(), { fontFamily: FONTS.extra, fontSize: 16 }]}>{busy ? "جارٍ الإنشاء…" : primaryLabel}</Text>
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
            <Text style={styles.loadingText}>{refImage ? "جارٍ تعديل الصورة…" : "جارٍ رسم صورتك…"}</Text>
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

      {/* Search preview modal */}
      <Modal visible={!!previewSearch} transparent animationType="fade" onRequestClose={() => setPreviewSearch(null)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.previewCard, panelShadow]} testID="search-preview-modal">
            <Pressable testID="search-preview-close" onPress={() => setPreviewSearch(null)} hitSlop={8} style={styles.previewClose}>
              <Feather name="x" size={18} color={COLORS.foreground} />
            </Pressable>
            {previewSearch && (
              <>
                <Image source={{ uri: previewSearch.url }} style={styles.previewImage} contentFit="contain" />
                {previewSearch.title ? <Text style={styles.previewTitle} numberOfLines={2}>{previewSearch.title}</Text> : null}
                {previewSearch.source ? <Text style={styles.previewSource}>{previewSearch.source}</Text> : null}
                <View style={styles.previewActions}>
                  <Pressable testID="preview-open-source" onPress={() => previewSearch.source_url && Linking.openURL(previewSearch.source_url)} style={styles.previewBtn}>
                    <Feather name="external-link" size={14} color={COLORS.foreground} />
                    <Text style={styles.previewBtnText}>فتح المصدر</Text>
                  </Pressable>
                </View>
              </>
            )}
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontFamily: FONTS.extra, fontSize: 24, color: COLORS.foreground, textAlign: "right" },
  subtitle: { fontFamily: FONTS.body, fontSize: 13, color: COLORS.mutedForeground, textAlign: "right", marginTop: 4 },
  titleBadge: { width: 44, height: 44, borderRadius: RADIUS.lg, alignItems: "center", justifyContent: "center" },
  panel: { marginTop: 20, borderRadius: RADIUS.xxxl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.card, padding: 18 },
  panelHeadRow: { flexDirection: "row-reverse", alignItems: "center", gap: 8, marginBottom: 10, justifyContent: "flex-end" },
  panelHead: { fontFamily: FONTS.extra, fontSize: 14, color: COLORS.foreground, textAlign: "right" },
  panelHeadIcon: { fontSize: 16 },
  searchRow: { flexDirection: "row", gap: 8 },
  searchInput: { flex: 1, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, padding: 14, fontFamily: FONTS.body, fontSize: 14, color: COLORS.foreground },
  searchGoBtn: { width: 50, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary, alignItems: "center", justifyContent: "center" },
  searchHint: { marginTop: 8, fontFamily: FONTS.body, fontSize: 11, color: COLORS.mutedForeground, textAlign: "right" },
  textArea: { minHeight: 100, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, padding: 16, fontFamily: FONTS.body, fontSize: 14, color: COLORS.foreground, textAlignVertical: "top" },
  addRefBtn: { marginTop: 10, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: RADIUS.xl, borderWidth: 1, borderStyle: "dashed", borderColor: COLORS.borderStrong, backgroundColor: COLORS.input, paddingVertical: 16 },
  addRefText: { fontFamily: FONTS.medium, fontSize: 12, color: COLORS.mutedForeground },
  refRow: { marginTop: 10, flexDirection: "row", alignItems: "center", gap: 8, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, padding: 10 },
  refPreview: { width: 52, height: 52, borderRadius: RADIUS.md },
  refHint: { flex: 1, fontFamily: FONTS.body, fontSize: 12, color: COLORS.mutedForeground, textAlign: "right" },
  refAction: { width: 32, height: 32, borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.muted },
  costBox: { marginTop: 14, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: "rgba(52,203,206,0.3)", backgroundColor: "rgba(52,203,206,0.08)", padding: 12 },
  costText: { fontFamily: FONTS.medium, fontSize: 12, color: COLORS.accent, textAlign: "right" },
  costHint: { marginTop: 4, fontFamily: FONTS.body, fontSize: 11, color: COLORS.mutedForeground, textAlign: "right" },
  insufficientBox: { marginTop: 8, flexDirection: "row", alignItems: "center", gap: 6, borderRadius: RADIUS.md, borderWidth: 1, borderColor: "rgba(225,75,59,0.35)", backgroundColor: "rgba(225,75,59,0.10)", paddingHorizontal: 10, paddingVertical: 8 },
  insufficientText: { flex: 1, fontFamily: FONTS.medium, fontSize: 12, color: "#FCA5A5", textAlign: "right" },
  upgradeInlineBtn: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: COLORS.primary, paddingHorizontal: 10, paddingVertical: 6, borderRadius: RADIUS.sm },
  upgradeInlineText: { fontFamily: FONTS.bold, fontSize: 11, color: COLORS.primaryForeground },
  errorBox: { marginTop: 16, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: "rgba(225,75,59,0.4)", backgroundColor: COLORS.destructiveBg, padding: 16 },
  errorBoxSmall: { marginTop: 10, borderRadius: RADIUS.md, borderWidth: 1, borderColor: "rgba(225,75,59,0.4)", backgroundColor: COLORS.destructiveBg, padding: 10 },
  errorText: { fontFamily: FONTS.medium, fontSize: 13, color: "#FCA5A5", textAlign: "right" },
  loadingText: { marginTop: 12, fontFamily: FONTS.medium, fontSize: 13, color: COLORS.mutedForeground },
  resultImage: { width: "100%", aspectRatio: 1, borderRadius: RADIUS.xl, backgroundColor: COLORS.surfaceStrong },
  resultActions: { marginTop: 16, flexDirection: "row", gap: 8 },
  actionBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary, paddingVertical: 12 },
  actionText: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.foreground },
  sectionTitle: { marginTop: 28, marginBottom: 12, fontFamily: FONTS.extra, fontSize: 18, color: COLORS.foreground, textAlign: "right" },
  grid: { marginTop: 12, flexDirection: "row", flexWrap: "wrap", gap: 10 },
  gridItem: { width: "31.5%", aspectRatio: 1, borderRadius: RADIUS.lg, overflow: "hidden", borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.surfaceStrong },
  gridImage: { width: "100%", height: "100%", backgroundColor: COLORS.surfaceStrong },
  gridSource: { position: "absolute", bottom: 0, left: 0, right: 0, backgroundColor: "rgba(0,0,0,0.55)", color: "#fff", fontSize: 9, fontFamily: FONTS.medium, textAlign: "center", paddingVertical: 3 },
  gridDelete: { position: "absolute", top: 6, left: 6, width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.55)" },
  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.75)", alignItems: "center", justifyContent: "center", padding: 20 },
  previewCard: { width: "100%", maxHeight: "88%", borderRadius: RADIUS.xxxl, backgroundColor: COLORS.card, borderWidth: 1, borderColor: COLORS.border, padding: 12 },
  previewClose: { position: "absolute", top: 10, right: 10, zIndex: 2, width: 34, height: 34, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.secondary, borderWidth: 1, borderColor: COLORS.border },
  previewImage: { width: "100%", aspectRatio: 1, borderRadius: RADIUS.xl, backgroundColor: COLORS.surfaceStrong },
  previewTitle: { marginTop: 10, fontFamily: FONTS.bold, fontSize: 13, color: COLORS.foreground, textAlign: "right" },
  previewSource: { marginTop: 4, fontFamily: FONTS.body, fontSize: 11, color: COLORS.mutedForeground, textAlign: "right" },
  previewActions: { marginTop: 12, flexDirection: "row", gap: 8 },
  previewBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary, paddingVertical: 12 },
  previewBtnText: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.foreground },
});
