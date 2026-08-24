import React, { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet, ActivityIndicator, Linking, Switch, Modal, ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { LinearGradient } from "expo-linear-gradient";
import { Image } from "expo-image";
import { Feather, MaterialCommunityIcons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import * as Sharing from "expo-sharing";
import * as FileSystem from "expo-file-system/legacy";
import { useVideoPlayer, VideoView } from "expo-video";
import { useAudioPlayer } from "expo-audio";
import { useRouter } from "expo-router";

import { Screen, Header, BrandButton, brandTextStyle } from "@/src/components/ui";
import { COLORS, BRAND_GRADIENT, FONTS, RADIUS, glowShadow, panelShadow } from "@/src/theme/colors";
import { useAuth } from "@/src/context/AuthContext";
import { api, mediaUrl } from "@/src/api/client";

type Phase = "idle" | "preparing" | "planning" | "generating_video" | "downloading_video" | "merging_video" | "generating_voiceover" | "merging_audio" | "ready" | "error";
type SavedPrompt = { id: string; title: string; text: string; category?: string };

const CATEGORY_LABELS: Record<string, string> = {
  all: "الكل",
  cinematic: "سينمائي",
  cartoon: "كرتوني",
  ads: "إعلاني",
  general: "عام",
};

const RATIOS = [
  { id: "9:16", label: "٩:١٦ عمودي", ar: 9 / 16 },
  { id: "16:9", label: "١٦:٩ أفقي", ar: 16 / 9 },
  { id: "1:1", label: "١:١ مربع", ar: 1 },
] as const;
const DURATIONS = [4, 6, 8, 10, 15, 20, 30, 60];
const COST_ALERT_THRESHOLD = 200; // credits

const STEP_LABEL: Record<string, string> = {
  preparing: "جاري تحليل الطلب…",
  planning: "جاري إنشاء المشاهد…",
  generating_video: "جاري إنشاء المشاهد…",
  downloading_video: "جاري تحضير المقاطع…",
  merging_video: "جاري دمج المقاطع…",
  generating_voiceover: "جاري إنشاء الصوت العربي…",
  merging_audio: "جاري دمج الصوت مع الفيديو…",
  queued: "في الانتظار…",
};

export default function VideoPage() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { token, user, refreshUser } = useAuth();
  const [prompt, setPrompt] = useState("");
  const [ratio, setRatio] = useState<string>("9:16");
  const [duration, setDuration] = useState(8);
  const [image, setImage] = useState<{ id: string; uri: string } | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [phase, setPhase] = useState<Phase>("idle");
  const [step, setStep] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [estimate, setEstimate] = useState<{ total: number; chunks: number[]; sufficient: boolean } | null>(null);

  // Prompt library
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [savedPrompts, setSavedPrompts] = useState<SavedPrompt[]>([]);
  const [libraryCategory, setLibraryCategory] = useState<string>("all");
  const [saveCategory, setSaveCategory] = useState<string>("general");

  // Voice sample
  const [sampleUrl, setSampleUrl] = useState<string | null>(null);
  const [samplingVoice, setSamplingVoice] = useState<string | null>(null); // "female_nour" | "male_omar" while loading
  const sampleAudio = useAudioPlayer(sampleUrl);

  // Cost alert
  const [pendingConfirm, setPendingConfirm] = useState<null | { total: number; video: number; tts: number; chunks: number[] }>(null);

  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelledRef = useRef(false);

  const player = useVideoPlayer(videoUrl, (p) => { p.loop = false; });

  useEffect(() => () => { cancelledRef.current = true; if (pollRef.current) clearTimeout(pollRef.current); }, []);

  // cost estimate — Arabic voice text defaults to the prompt itself
  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const est = await api<any>("/api/media/estimate", {
          method: "POST",
          body: JSON.stringify({
            duration_seconds: duration,
            resolution: "720p",
            voice_over: { enabled: audioEnabled, text: audioEnabled ? (prompt || " ") : "" },
          }),
        });
        if (!cancelled) setEstimate({ total: est.total, chunks: est.chunks, sufficient: est.sufficient });
      } catch { /* ignore */ }
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [duration, audioEnabled, prompt]);

  // Load saved prompts once
  useEffect(() => {
    (async () => {
      try { setSavedPrompts(await api<SavedPrompt[]>("/api/prompts")); } catch { /* ignore */ }
    })();
  }, []);

  const visiblePrompts = libraryCategory === "all"
    ? savedPrompts
    : savedPrompts.filter((p) => (p.category || "general") === libraryCategory);

  const pickImage = useCallback(async () => {
    const current = await ImagePicker.getMediaLibraryPermissionsAsync();
    let status = current.status;
    if (status !== "granted" && current.canAskAgain) {
      status = (await ImagePicker.requestMediaLibraryPermissionsAsync()).status;
    }
    if (status !== "granted") {
      setError("للوصول إلى الصور، فعّل الإذن من الإعدادات.");
      setPhase("error");
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.75, base64: true });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];
    if (!asset.base64) return;
    try {
      setUploadingImage(true);
      const up = await api<any>("/api/images/upload", {
        method: "POST",
        body: JSON.stringify({ data: asset.base64, mime_type: asset.mimeType || "image/jpeg" }),
      });
      setImage({ id: up.id, uri: asset.uri });
      setError(null);
    } catch (e) {
      setError((e as Error).message || "تعذّر رفع الصورة.");
      setPhase("error");
    } finally {
      setUploadingImage(false);
    }
  }, []);

  const poll = useCallback((id: string) => {
    pollRef.current = setTimeout(async () => {
      if (cancelledRef.current) return;
      try {
        const job = await api<any>(`/api/media/jobs/${encodeURIComponent(id)}`);
        setStep(job.step || "");
        if (job.status === "completed" && job.url) {
          setVideoUrl(mediaUrl(job.url, token));
          setPhase("ready");
          try { await refreshUser?.(); } catch { /* ignore */ }
          return;
        }
        if (job.status === "failed") throw new Error(job?.error ?? "فشل إنشاء الفيديو.");
        setPhase((job.step || "generating_video") as Phase);
        poll(id);
      } catch (e) {
        setError((e as Error).message);
        setPhase("error");
      }
    }, 3500);
  }, [token, refreshUser]);

  const runGeneration = useCallback(async () => {
    setPendingConfirm(null);
    setError(null);
    setVideoUrl(null);
    setPhase("preparing");
    cancelledRef.current = false;
    try {
      const job = await api<any>("/api/media/video", {
        method: "POST",
        body: JSON.stringify({
          prompt,
          duration_seconds: duration,
          resolution: "720p",
          aspect_ratio: ratio,
          mode: image ? "image_to_video" : "text_to_video",
          reference_image_id: image?.id ?? null,
          voice_over: { enabled: audioEnabled, text: audioEnabled ? prompt : "" },
        }),
      });
      setPhase("planning");
      poll(job.job_id);
    } catch (e) {
      setError((e as Error).message);
      setPhase("error");
    }
  }, [prompt, ratio, duration, image, audioEnabled, poll]);

  const requestGenerate = useCallback(async () => {
    if (prompt.trim().length < 3) return;
    const busyPhases = ["preparing", "planning", "generating_video", "downloading_video", "merging_video", "generating_voiceover", "merging_audio"];
    if (busyPhases.includes(phase)) return;

    // Cost alert path — always fetch a fresh estimate before spending
    try {
      const est = await api<any>("/api/media/estimate", {
        method: "POST",
        body: JSON.stringify({
          duration_seconds: duration,
          resolution: "720p",
          voice_over: { enabled: audioEnabled, text: audioEnabled ? prompt : "" },
        }),
      });
      if (est.total >= COST_ALERT_THRESHOLD) {
        setPendingConfirm({ total: est.total, video: est.video_cost, tts: est.tts_cost, chunks: est.chunks });
        return;
      }
      await runGeneration();
    } catch (e) {
      setError((e as Error).message);
      setPhase("error");
    }
  }, [prompt, duration, audioEnabled, phase, runGeneration]);

  const download = useCallback(async () => {
    if (!videoUrl) return;
    try {
      setDownloading(true);
      const target = `${FileSystem.cacheDirectory}aim580-video-${Date.now()}.mp4`;
      const { uri } = await FileSystem.downloadAsync(videoUrl, target);
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType: "video/mp4", dialogTitle: "حفظ / مشاركة الفيديو" });
    } catch {
      setError("تعذّر تحميل الفيديو.");
    } finally {
      setDownloading(false);
    }
  }, [videoUrl]);

  // ---- Voice sample ----
  const playSample = useCallback(async (voiceKey: "female_nour" | "male_omar") => {
    try {
      setSamplingVoice(voiceKey);
      const res = await api<any>("/api/media/voice-sample", { method: "POST", body: JSON.stringify({ voice_key: voiceKey }) });
      const url = mediaUrl(res.url, token);
      setSampleUrl(url);
      try { await refreshUser?.(); } catch { /* ignore */ }
      setTimeout(() => { try { sampleAudio.seekTo(0); sampleAudio.play(); } catch { /* ignore */ } }, 200);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSamplingVoice(null);
    }
  }, [token, refreshUser, sampleAudio]);

  // ---- Prompt library ----
  const saveCurrent = async () => {
    if (prompt.trim().length < 3) return;
    try {
      const res = await api<SavedPrompt>("/api/prompts", { method: "POST", body: JSON.stringify({ text: prompt, title: prompt.slice(0, 40), category: saveCategory }) });
      setSavedPrompts((s) => [res, ...s]);
    } catch (e) { setError((e as Error).message); }
  };
  const applyPrompt = (p: SavedPrompt) => { setPrompt(p.text); setLibraryOpen(false); };
  const deletePrompt = async (id: string) => {
    try {
      await api(`/api/prompts/${id}`, { method: "DELETE" });
      setSavedPrompts((s) => s.filter((x) => x.id !== id));
    } catch (e) { setError((e as Error).message); }
  };

  const working = ["preparing", "planning", "generating_video", "downloading_video", "merging_video", "generating_voiceover", "merging_audio"].includes(phase);
  const currentAr = RATIOS.find((r) => r.id === ratio)?.ar ?? 9 / 16;
  const canSubmit = prompt.trim().length >= 3 && !working && !uploadingImage;

  return (
    <Screen>
      <View style={{ paddingTop: insets.top }}>
        <Header active="video" />
      </View>

      <KeyboardAwareScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: insets.bottom + 40 }} bottomOffset={24} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={styles.titleRow}>
          <View>
            <Text style={styles.title}>إنشاء فيديو AI</Text>
            <Text style={styles.subtitle}>فيديو حقيقي بالصوت العربي 🔊 من ٤ حتى ٦٠ ثانية.</Text>
          </View>
          <LinearGradient colors={BRAND_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.titleBadge, glowShadow]}>
            <MaterialCommunityIcons name="movie-open" size={22} color={COLORS.primaryForeground} />
          </LinearGradient>
        </View>

        <View style={[styles.panel, panelShadow]}>
          <View style={styles.labelRow}>
            <Text style={styles.label}>الوصف</Text>
            <View style={styles.labelActions}>
              <Pressable testID="video-open-library" onPress={() => setLibraryOpen(true)} style={styles.labelBtn} hitSlop={4}>
                <Feather name="bookmark" size={13} color={COLORS.mutedForeground} />
                <Text style={styles.labelBtnText}>المكتبة</Text>
              </Pressable>
              <Pressable testID="video-save-prompt" onPress={saveCurrent} disabled={prompt.trim().length < 3} style={styles.labelBtn} hitSlop={4}>
                <Feather name="plus" size={13} color={COLORS.mutedForeground} />
                <Text style={styles.labelBtnText}>حفظ</Text>
              </Pressable>
            </View>
          </View>
          <TextInput testID="video-prompt-input" value={prompt} onChangeText={setPrompt} placeholder="اكتب وصف الفيديو أو السيناريو…" placeholderTextColor={COLORS.mutedForeground} multiline textAlign="right" style={styles.textArea} />

          <Text style={[styles.label, { marginTop: 20 }]}>صورة مرجعية — Image to Video (اختياري)</Text>
          {image ? (
            <View style={styles.imageRow}>
              <Image source={{ uri: image.uri }} style={styles.imagePreview} contentFit="cover" />
              <Text style={styles.imageHint}>سيبدأ الفيديو من هذه الصورة.</Text>
              <Pressable testID="video-replace-image" onPress={pickImage} style={styles.imageAction}><Feather name="refresh-ccw" size={14} color={COLORS.foreground} /></Pressable>
              <Pressable testID="video-remove-image" onPress={() => setImage(null)} style={styles.imageAction}><Feather name="x" size={16} color={COLORS.foreground} /></Pressable>
            </View>
          ) : (
            <Pressable testID="video-pick-image" onPress={pickImage} disabled={uploadingImage} style={styles.imagePicker}>
              {uploadingImage ? <ActivityIndicator size="small" color={COLORS.mutedForeground} /> : <Feather name="image" size={16} color={COLORS.mutedForeground} />}
              <Text style={styles.imagePickerText}>{uploadingImage ? "جارٍ الرفع…" : "اختر صورة"}</Text>
            </Pressable>
          )}

          <Text style={[styles.label, { marginTop: 20 }]}>المدة — {duration} ثانية</Text>
          <View style={styles.optionRowWrap}>
            {DURATIONS.map((d) => (
              <Pressable key={d} testID={`video-duration-${d}`} onPress={() => setDuration(d)} style={[styles.chip, duration === d && styles.optionActive]}>
                <Text style={[styles.optionText, duration === d && styles.optionTextActive]}>{d}s</Text>
              </Pressable>
            ))}
          </View>

          <Text style={[styles.label, { marginTop: 20 }]}>الأبعاد</Text>
          <View style={styles.optionRow}>
            {RATIOS.map((r) => (
              <Pressable key={r.id} testID={`video-ratio-${r.id}`} onPress={() => setRatio(r.id)} style={[styles.option, ratio === r.id && styles.optionActive]}>
                <Text style={[styles.ratioText, ratio === r.id && styles.optionTextActive]}>{r.label}</Text>
              </Pressable>
            ))}
          </View>

          <View style={styles.voiceHead}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>الصوت العربي 🔊</Text>
              <Text style={styles.voiceHint}>سيُقرأ نص الوصف بصوت عربي طبيعي ويُدمج مع الفيديو تلقائيًا.</Text>
            </View>
            <Switch testID="video-audio-toggle" value={audioEnabled} onValueChange={setAudioEnabled} trackColor={{ false: COLORS.muted, true: COLORS.primary }} thumbColor={COLORS.foreground} />
          </View>

          {audioEnabled && (
            <View style={styles.samplesRow}>
              <Pressable testID="video-sample-female" onPress={() => playSample("female_nour")} style={styles.sampleBtn} disabled={!!samplingVoice}>
                {samplingVoice === "female_nour" ? <ActivityIndicator size="small" color={COLORS.foreground} /> : <Feather name="volume-2" size={14} color={COLORS.foreground} />}
                <Text style={styles.sampleText}>عيّنة نور</Text>
              </Pressable>
              <Pressable testID="video-sample-male" onPress={() => playSample("male_omar")} style={styles.sampleBtn} disabled={!!samplingVoice}>
                {samplingVoice === "male_omar" ? <ActivityIndicator size="small" color={COLORS.foreground} /> : <Feather name="volume-2" size={14} color={COLORS.foreground} />}
                <Text style={styles.sampleText}>عيّنة عمر</Text>
              </Pressable>
            </View>
          )}

          {estimate && (
            <View style={styles.estimateBox} testID="video-estimate">
              <Text style={styles.estimateText}>
                تكلفة هذا الفيديو: {estimate.total} نقطة{estimate.chunks.length > 1 ? ` — ${estimate.chunks.length} مقاطع` : ""}
                {typeof user?.credits === "number" ? ` · رصيدك: ${user.credits}` : ""}
              </Text>
              {typeof user?.credits === "number" && estimate.total > 0 && (
                <Text style={styles.estimateHint} testID="video-remaining-count">
                  يمكنك إنشاء ≈ {Math.floor(Math.max(0, user.credits) / estimate.total)} فيديو بهذه الإعدادات
                </Text>
              )}
            </View>
          )}

          {estimate && !estimate.sufficient && typeof user?.credits === "number" && (
            <View style={styles.insufficientBox} testID="video-insufficient">
              <Feather name="alert-circle" size={14} color="#FCA5A5" />
              <Text style={styles.insufficientText}>
                الرصيد غير كافٍ — تحتاج إلى {Math.max(0, estimate.total - user.credits)} نقطة إضافية.
              </Text>
              <Pressable
                testID="video-upgrade-btn"
                onPress={() => router.push({ pathname: "/upgrade", params: { needed: String(Math.max(0, estimate.total - (user.credits || 0))), reason: "إنشاء الفيديو", from: "video" } } as any)}
                style={styles.upgradeInlineBtn}
              >
                <Feather name="zap" size={12} color={COLORS.primaryForeground} />
                <Text style={styles.upgradeInlineText}>ترقية</Text>
              </Pressable>
            </View>
          )}

          <BrandButton testID="video-generate-button" onPress={requestGenerate} disabled={!canSubmit} style={{ marginTop: 20 }}>
            {working ? <ActivityIndicator color={COLORS.primaryForeground} size="small" /> : <Feather name="play" size={18} color={COLORS.primaryForeground} style={{ transform: [{ scaleX: -1 }] }} />}
            <Text style={[brandTextStyle(), { fontFamily: FONTS.extra, fontSize: 16 }]}>إنشاء الفيديو</Text>
          </BrandButton>
        </View>

        {error && (
          <View testID="video-error" style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
            {error.includes("الإعدادات") && (
              <Pressable testID="video-open-settings" onPress={() => Linking.openSettings()} style={styles.settingsBtn}><Text style={styles.settingsText}>فتح الإعدادات</Text></Pressable>
            )}
          </View>
        )}

        {working && <ProgressCard phase={phase} step={step} audioEnabled={audioEnabled} />}

        {phase === "ready" && videoUrl && (
          <View style={[styles.panel, panelShadow]} testID="video-result">
            <Text style={styles.readyText}>الفيديو جاهز ✨</Text>
            <VideoView player={player} style={[styles.videoView, { aspectRatio: currentAr }]} contentFit="contain" nativeControls allowsFullscreen />
            <View style={styles.resultActions}>
              <Pressable testID="video-download-button" onPress={download} disabled={downloading} style={styles.resultBtn}>
                {downloading ? <ActivityIndicator size="small" color={COLORS.foreground} /> : <Feather name="download" size={15} color={COLORS.foreground} />}
                <Text style={styles.resultBtnText}>تحميل / مشاركة</Text>
              </Pressable>
              <Pressable testID="video-again-button" onPress={() => { setPhase("idle"); setVideoUrl(null); }} style={styles.resultBtn}>
                <Feather name="rotate-ccw" size={15} color={COLORS.foreground} />
                <Text style={styles.resultBtnText}>إنشاء مرة أخرى</Text>
              </Pressable>
            </View>
          </View>
        )}
      </KeyboardAwareScrollView>

      {/* Prompt library modal */}
      <Modal visible={libraryOpen} transparent animationType="slide" onRequestClose={() => setLibraryOpen(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, panelShadow, { paddingBottom: insets.bottom + 16 }]} testID="prompt-library-modal">
            <View style={styles.modalHead}>
              <Text style={styles.modalTitle}>مكتبة النصوص المحفوظة</Text>
              <Pressable testID="prompt-library-close" onPress={() => setLibraryOpen(false)} hitSlop={8}><Feather name="x" size={18} color={COLORS.foreground} /></Pressable>
            </View>

            {/* Category filter */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 6 }}>
              {(["all", "cinematic", "cartoon", "ads", "general"] as const).map((c) => {
                const active = libraryCategory === c;
                return (
                  <Pressable key={c} testID={`prompt-cat-${c}`} onPress={() => setLibraryCategory(c)} style={[styles.catChip, active && styles.catChipActive]}>
                    <Text style={[styles.catChipText, active && { color: COLORS.primary }]}>{CATEGORY_LABELS[c]}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {/* Save-category selector */}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
              <Text style={[styles.label, { alignSelf: "center", marginRight: 4 }]}>عند الحفظ:</Text>
              {(["cinematic", "cartoon", "ads", "general"] as const).map((c) => {
                const active = saveCategory === c;
                return (
                  <Pressable key={c} testID={`prompt-savecat-${c}`} onPress={() => setSaveCategory(c)} style={[styles.catChipSmall, active && styles.catChipActive]}>
                    <Text style={[styles.catChipTextSmall, active && { color: COLORS.primary }]}>{CATEGORY_LABELS[c]}</Text>
                  </Pressable>
                );
              })}
            </View>

            <ScrollView contentContainerStyle={{ paddingVertical: 8 }}>
              {visiblePrompts.length === 0 ? (
                <Text style={styles.modalEmpty}>لا توجد نصوص محفوظة في هذه الفئة.</Text>
              ) : visiblePrompts.map((p) => (
                <View key={p.id} style={styles.promptRow}>
                  <Pressable testID={`prompt-apply-${p.id}`} onPress={() => applyPrompt(p)} style={{ flex: 1 }}>
                    <Text style={styles.promptTitle} numberOfLines={1}>{p.title}</Text>
                    <Text style={styles.promptText} numberOfLines={2}>{p.text}</Text>
                    {p.category ? <Text style={styles.promptCategory}>{CATEGORY_LABELS[p.category] || p.category}</Text> : null}
                  </Pressable>
                  <Pressable testID={`prompt-delete-${p.id}`} onPress={() => deletePrompt(p.id)} hitSlop={6} style={styles.promptDelete}>
                    <Feather name="trash-2" size={14} color="#FCA5A5" />
                  </Pressable>
                </View>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Cost alert modal */}
      <Modal visible={!!pendingConfirm} transparent animationType="fade" onRequestClose={() => setPendingConfirm(null)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.confirmCard, panelShadow]} testID="cost-alert-modal">
            <LinearGradient colors={BRAND_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.confirmBadge, glowShadow]}>
              <Feather name="alert-triangle" size={20} color={COLORS.primaryForeground} />
            </LinearGradient>
            <Text style={styles.confirmTitle}>تنبيه تكلفة</Text>
            <Text style={styles.confirmText}>هذه العملية ستكلّف {pendingConfirm?.total} نقطة{pendingConfirm && pendingConfirm.tts > 0 ? ` (فيديو ${pendingConfirm.video} + صوت ${pendingConfirm.tts})` : ""}. هل تريد المتابعة؟</Text>
            {typeof user?.credits === "number" && <Text style={styles.confirmSub}>رصيدك الحالي: {user.credits} نقطة</Text>}
            <View style={styles.confirmActions}>
              <Pressable testID="cost-alert-cancel" onPress={() => setPendingConfirm(null)} style={styles.confirmCancel}><Text style={styles.confirmCancelText}>إلغاء</Text></Pressable>
              <Pressable testID="cost-alert-confirm" onPress={runGeneration} style={styles.confirmOk}><Text style={styles.confirmOkText}>متابعة</Text></Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

function ProgressCard({ phase, step, audioEnabled }: { phase: Phase; step: string; audioEnabled: boolean }) {
  const currentLabel = STEP_LABEL[step] || STEP_LABEL[phase] || "جارٍ العمل…";
  const withAudio = audioEnabled
    ? ["planning", "generating_video", "generating_voiceover", "merging_video", "merging_audio"]
    : ["planning", "generating_video", "merging_video"];
  const activeIdx = Math.max(0, withAudio.indexOf(step || phase));
  return (
    <View style={[styles.panel, panelShadow]} testID="video-progress">
      <View style={styles.progressHead}>
        <LinearGradient colors={BRAND_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.progressBadge}>
          <ActivityIndicator color={COLORS.primaryForeground} size="small" />
        </LinearGradient>
        <View>
          <Text style={styles.progressTitle}>{currentLabel}</Text>
          <Text style={styles.progressSub}>الفيديوهات الطويلة تُقسّم آليًا إلى مقاطع ثم تُدمج.</Text>
        </View>
      </View>
      <View style={{ marginTop: 18, gap: 10 }}>
        {withAudio.map((s, idx) => (
          <View key={s} style={styles.stepRow}>
            <View style={[styles.stepDot, idx === activeIdx ? { backgroundColor: COLORS.primary } : idx < activeIdx ? { backgroundColor: COLORS.accent } : { backgroundColor: COLORS.muted }]} />
            <Text style={[styles.stepText, idx === activeIdx ? { color: COLORS.foreground } : idx < activeIdx ? { color: COLORS.accent } : { color: COLORS.mutedForeground }]}>{STEP_LABEL[s] || s}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontFamily: FONTS.extra, fontSize: 24, color: COLORS.foreground, textAlign: "right" },
  subtitle: { fontFamily: FONTS.body, fontSize: 12, color: COLORS.mutedForeground, textAlign: "right", marginTop: 4 },
  titleBadge: { width: 44, height: 44, borderRadius: RADIUS.lg, alignItems: "center", justifyContent: "center" },
  panel: { marginTop: 20, borderRadius: RADIUS.xxxl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.card, padding: 20 },
  label: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.mutedForeground, textAlign: "right" },
  labelRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  labelActions: { flexDirection: "row", gap: 6 },
  labelBtn: { flexDirection: "row", alignItems: "center", gap: 4, borderRadius: RADIUS.sm, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary, paddingHorizontal: 8, paddingVertical: 5 },
  labelBtnText: { fontFamily: FONTS.medium, fontSize: 11, color: COLORS.mutedForeground },
  textArea: { marginTop: 8, minHeight: 100, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, padding: 16, fontFamily: FONTS.body, fontSize: 14, color: COLORS.foreground, textAlignVertical: "top" },
  imageRow: { marginTop: 8, flexDirection: "row", alignItems: "center", gap: 8, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, padding: 12 },
  imagePreview: { width: 56, height: 56, borderRadius: RADIUS.md },
  imageHint: { flex: 1, fontFamily: FONTS.body, fontSize: 12, color: COLORS.mutedForeground, textAlign: "right" },
  imageAction: { width: 32, height: 32, borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.muted },
  imagePicker: { marginTop: 8, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: RADIUS.xl, borderWidth: 1, borderStyle: "dashed", borderColor: COLORS.borderStrong, backgroundColor: COLORS.input, paddingVertical: 18 },
  imagePickerText: { fontFamily: FONTS.medium, fontSize: 12, color: COLORS.mutedForeground },
  optionRow: { marginTop: 8, flexDirection: "row", gap: 8 },
  optionRowWrap: { marginTop: 8, flexDirection: "row", flexWrap: "wrap", gap: 8 },
  option: { flex: 1, borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, paddingVertical: 12, alignItems: "center" },
  chip: { minWidth: 64, borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, paddingVertical: 10, paddingHorizontal: 12, alignItems: "center" },
  optionActive: { borderColor: "rgba(242,178,60,0.6)", backgroundColor: "rgba(242,178,60,0.14)" },
  optionText: { fontFamily: FONTS.bold, fontSize: 13, color: COLORS.mutedForeground },
  ratioText: { fontFamily: FONTS.bold, fontSize: 11, color: COLORS.mutedForeground },
  optionTextActive: { color: COLORS.primary },
  voiceHead: { marginTop: 20, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  voiceHint: { fontFamily: FONTS.body, fontSize: 11, color: COLORS.mutedForeground, textAlign: "right", marginTop: 4, maxWidth: 240 },
  samplesRow: { marginTop: 12, flexDirection: "row", gap: 8 },
  sampleBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary, paddingVertical: 10 },
  sampleText: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.foreground },
  estimateBox: { marginTop: 16, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: "rgba(52,203,206,0.3)", backgroundColor: "rgba(52,203,206,0.08)", padding: 12 },
  estimateText: { fontFamily: FONTS.medium, fontSize: 12, color: COLORS.accent, textAlign: "right" },
  estimateHint: { marginTop: 4, fontFamily: FONTS.body, fontSize: 11, color: COLORS.mutedForeground, textAlign: "right" },
  insufficientBox: { marginTop: 8, flexDirection: "row", alignItems: "center", gap: 6, borderRadius: RADIUS.md, borderWidth: 1, borderColor: "rgba(225,75,59,0.35)", backgroundColor: "rgba(225,75,59,0.10)", paddingHorizontal: 10, paddingVertical: 8 },
  insufficientText: { flex: 1, fontFamily: FONTS.medium, fontSize: 12, color: "#FCA5A5", textAlign: "right" },
  upgradeInlineBtn: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: COLORS.primary, paddingHorizontal: 10, paddingVertical: 6, borderRadius: RADIUS.sm },
  upgradeInlineText: { fontFamily: FONTS.bold, fontSize: 11, color: COLORS.primaryForeground },
  errorBox: { marginTop: 16, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: "rgba(225,75,59,0.4)", backgroundColor: COLORS.destructiveBg, padding: 16 },
  errorText: { fontFamily: FONTS.medium, fontSize: 13, color: "#FCA5A5", textAlign: "right" },
  settingsBtn: { marginTop: 12, alignSelf: "flex-end", borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border, paddingHorizontal: 14, paddingVertical: 8 },
  settingsText: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.foreground },
  progressHead: { flexDirection: "row-reverse", alignItems: "center", gap: 12, justifyContent: "flex-end" },
  progressBadge: { width: 40, height: 40, borderRadius: RADIUS.lg, alignItems: "center", justifyContent: "center" },
  progressTitle: { fontFamily: FONTS.extra, fontSize: 16, color: COLORS.foreground, textAlign: "right" },
  progressSub: { fontFamily: FONTS.body, fontSize: 12, color: COLORS.mutedForeground, textAlign: "right", marginTop: 2 },
  stepRow: { flexDirection: "row-reverse", alignItems: "center", gap: 8, justifyContent: "flex-end" },
  stepDot: { width: 8, height: 8, borderRadius: 4 },
  stepText: { fontFamily: FONTS.medium, fontSize: 13 },
  readyText: { fontFamily: FONTS.bold, fontSize: 14, color: COLORS.primary, textAlign: "right", marginBottom: 12 },
  videoView: { width: "100%", borderRadius: RADIUS.xl, backgroundColor: "#000", borderWidth: 1, borderColor: COLORS.border },
  resultActions: { marginTop: 16, flexDirection: "row", gap: 8 },
  resultBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary, paddingVertical: 12 },
  resultBtnText: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.foreground },
  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.65)", justifyContent: "flex-end" },
  modalCard: { backgroundColor: COLORS.card, borderTopLeftRadius: 28, borderTopRightRadius: 28, borderWidth: 1, borderColor: COLORS.border, padding: 20, maxHeight: "80%" },
  modalHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 },
  modalTitle: { fontFamily: FONTS.extra, fontSize: 16, color: COLORS.foreground },
  modalEmpty: { fontFamily: FONTS.body, fontSize: 13, color: COLORS.mutedForeground, textAlign: "center", paddingVertical: 24 },
  promptRow: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, padding: 12, marginTop: 8 },
  promptTitle: { fontFamily: FONTS.bold, fontSize: 13, color: COLORS.foreground, textAlign: "right" },
  promptText: { marginTop: 2, fontFamily: FONTS.body, fontSize: 12, color: COLORS.mutedForeground, textAlign: "right" },
  promptDelete: { width: 32, height: 32, borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.muted },
  promptCategory: { marginTop: 4, fontFamily: FONTS.medium, fontSize: 10, color: COLORS.primary, textAlign: "right" },
  catChip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: RADIUS.pill, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary },
  catChipActive: { borderColor: "rgba(242,178,60,0.6)", backgroundColor: "rgba(242,178,60,0.10)" },
  catChipText: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.mutedForeground },
  catChipSmall: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: RADIUS.pill, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary },
  catChipTextSmall: { fontFamily: FONTS.bold, fontSize: 11, color: COLORS.mutedForeground },
  confirmCard: { alignSelf: "center", marginHorizontal: 24, marginBottom: 40, marginTop: "auto", backgroundColor: COLORS.card, borderRadius: RADIUS.xxxl, borderWidth: 1, borderColor: COLORS.border, padding: 24, width: "88%", alignItems: "center" },
  confirmBadge: { width: 48, height: 48, borderRadius: RADIUS.lg, alignItems: "center", justifyContent: "center" },
  confirmTitle: { marginTop: 16, fontFamily: FONTS.extra, fontSize: 18, color: COLORS.foreground },
  confirmText: { marginTop: 8, fontFamily: FONTS.body, fontSize: 13, color: COLORS.foreground, textAlign: "center", lineHeight: 22 },
  confirmSub: { marginTop: 6, fontFamily: FONTS.medium, fontSize: 12, color: COLORS.mutedForeground },
  confirmActions: { marginTop: 20, flexDirection: "row", gap: 10, width: "100%" },
  confirmCancel: { flex: 1, borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border, paddingVertical: 12, alignItems: "center" },
  confirmCancelText: { fontFamily: FONTS.bold, fontSize: 13, color: COLORS.foreground },
  confirmOk: { flex: 1, borderRadius: RADIUS.md, backgroundColor: COLORS.primary, paddingVertical: 12, alignItems: "center" },
  confirmOkText: { fontFamily: FONTS.extra, fontSize: 13, color: COLORS.primaryForeground },
});
