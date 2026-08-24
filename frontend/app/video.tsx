import React, { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet, ActivityIndicator, Linking, Switch } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { LinearGradient } from "expo-linear-gradient";
import { Image } from "expo-image";
import { Feather, MaterialCommunityIcons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import * as Sharing from "expo-sharing";
import * as FileSystem from "expo-file-system/legacy";
import { useVideoPlayer, VideoView } from "expo-video";

import { Screen, Header, BrandButton, brandTextStyle } from "@/src/components/ui";
import { COLORS, BRAND_GRADIENT, FONTS, RADIUS, glowShadow, panelShadow } from "@/src/theme/colors";
import { useAuth } from "@/src/context/AuthContext";
import { api, mediaUrl } from "@/src/api/client";

type Phase = "idle" | "preparing" | "planning" | "generating_video" | "downloading_video" | "merging_video" | "generating_voiceover" | "merging_audio" | "ready" | "error";

const RATIOS = [
  { id: "9:16", label: "٩:١٦ عمودي", ar: 9 / 16 },
  { id: "16:9", label: "١٦:٩ أفقي", ar: 16 / 9 },
  { id: "1:1", label: "١:١ مربع", ar: 1 },
] as const;
const DURATIONS = [4, 8, 12, 16, 20, 30, 45, 60];
const RESOLUTIONS = ["720p", "1080p"] as const;

const STEP_LABEL: Record<string, string> = {
  preparing: "تجهيز الطلب…",
  planning: "تقسيم الفيديو إلى مقاطع…",
  generating_video: "توليد مقاطع الفيديو…",
  downloading_video: "تنزيل المقاطع…",
  merging_video: "دمج المقاطع في فيديو واحد…",
  generating_voiceover: "توليد الصوت العربي…",
  merging_audio: "دمج الصوت مع الفيديو…",
  queued: "في الانتظار…",
};

export default function VideoPage() {
  const insets = useSafeAreaInsets();
  const { token, refreshUser } = useAuth();
  const [prompt, setPrompt] = useState("");
  const [ratio, setRatio] = useState<string>("9:16");
  const [duration, setDuration] = useState(8);
  const [resolution, setResolution] = useState<string>("720p");
  const [image, setImage] = useState<{ id: string; uri: string } | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  // voice-over
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [voiceText, setVoiceText] = useState("");
  const [voiceKey, setVoiceKey] = useState<string>("female_nour");
  const [phase, setPhase] = useState<Phase>("idle");
  const [step, setStep] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [estimate, setEstimate] = useState<{ total: number; video_cost: number; tts_cost: number; chunks: number[] } | null>(null);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelledRef = useRef(false);

  const player = useVideoPlayer(videoUrl, (p) => { p.loop = false; });

  useEffect(() => () => { cancelledRef.current = true; if (pollRef.current) clearTimeout(pollRef.current); }, []);

  // ---- upfront cost estimate ----
  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const est = await api<any>("/api/media/estimate", {
          method: "POST",
          body: JSON.stringify({
            duration_seconds: duration,
            resolution,
            voice_over: { enabled: audioEnabled, text: voiceText },
          }),
        });
        if (!cancelled) setEstimate(est);
      } catch { /* ignore */ }
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [duration, resolution, audioEnabled, voiceText]);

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
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.7, base64: true });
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
        if (job.status === "failed") throw new Error(job?.error ?? "فشل إنشاء الفيديو. جرّب وصفًا مختلفًا.");
        setPhase((job.step || "generating_video") as Phase);
        poll(id);
      } catch (e) {
        setError((e as Error).message);
        setPhase("error");
      }
    }, 3500);
  }, [token, refreshUser]);

  const generate = useCallback(async () => {
    if (prompt.trim().length < 3) return;
    if (["preparing", "planning", "generating_video", "downloading_video", "merging_video", "generating_voiceover", "merging_audio"].includes(phase)) return;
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
          resolution,
          aspect_ratio: ratio,
          mode: image ? "image_to_video" : "text_to_video",
          reference_image_id: image?.id ?? null,
          voice_over: {
            enabled: audioEnabled,
            text: voiceText,
            voice_key: voiceKey,
            speaking_rate: 1.0,
          },
        }),
      });
      setPhase("planning");
      poll(job.job_id);
    } catch (e) {
      setError((e as Error).message);
      setPhase("error");
    }
  }, [prompt, ratio, duration, resolution, image, audioEnabled, voiceText, voiceKey, phase, poll]);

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
          <Text style={styles.label}>الوصف</Text>
          <TextInput testID="video-prompt-input" value={prompt} onChangeText={setPrompt} placeholder="صف الفيديو الذي تريد إنشاءه…" placeholderTextColor={COLORS.mutedForeground} multiline textAlign="right" style={styles.textArea} />

          <Text style={[styles.label, { marginTop: 20 }]}>صورة مرجعية — Image to Video (اختياري)</Text>
          {image ? (
            <View style={styles.imageRow}>
              <Image source={{ uri: image.uri }} style={styles.imagePreview} contentFit="cover" />
              <Text style={styles.imageHint}>سيبدأ الفيديو من هذه الصورة.</Text>
              <Pressable testID="video-remove-image" onPress={() => setImage(null)} style={styles.removeImage}><Feather name="x" size={16} color={COLORS.foreground} /></Pressable>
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

          <Text style={[styles.label, { marginTop: 20 }]}>الدقة</Text>
          <View style={styles.optionRow}>
            {RESOLUTIONS.map((r) => (
              <Pressable key={r} testID={`video-res-${r}`} onPress={() => setResolution(r)} style={[styles.option, resolution === r && styles.optionActive]}>
                <Text style={[styles.optionText, resolution === r && styles.optionTextActive]}>{r}</Text>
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

          {/* Voice-over */}
          <View style={styles.voiceHead}>
            <Text style={styles.label}>الصوت العربي 🔊</Text>
            <Switch testID="video-audio-toggle" value={audioEnabled} onValueChange={setAudioEnabled} trackColor={{ false: COLORS.muted, true: COLORS.primary }} thumbColor={COLORS.foreground} />
          </View>
          {audioEnabled && (
            <>
              <TextInput testID="video-voice-text" value={voiceText} onChangeText={setVoiceText} placeholder="اكتب النص العربي الذي سيُقرأ في الفيديو…" placeholderTextColor={COLORS.mutedForeground} multiline textAlign="right" style={[styles.textArea, { marginTop: 8, minHeight: 72 }]} />
              <View style={[styles.optionRow, { marginTop: 8 }]}>
                <Pressable testID="video-voice-female" onPress={() => setVoiceKey("female_nour")} style={[styles.option, voiceKey === "female_nour" && styles.optionActive]}>
                  <Text style={[styles.optionText, voiceKey === "female_nour" && styles.optionTextActive]}>نور (أنثى)</Text>
                </Pressable>
                <Pressable testID="video-voice-male" onPress={() => setVoiceKey("male_omar")} style={[styles.option, voiceKey === "male_omar" && styles.optionActive]}>
                  <Text style={[styles.optionText, voiceKey === "male_omar" && styles.optionTextActive]}>عمر (ذكر)</Text>
                </Pressable>
              </View>
            </>
          )}

          {/* Cost estimate */}
          {estimate && (
            <View style={styles.estimateBox} testID="video-estimate">
              <Text style={styles.estimateText}>
                التكلفة التقديرية: {estimate.total} نقطة {estimate.tts_cost > 0 ? `(فيديو ${estimate.video_cost} + صوت ${estimate.tts_cost})` : ""}
                {estimate.chunks.length > 1 ? ` — سيتم تقسيم الفيديو إلى ${estimate.chunks.length} مقاطع` : ""}
              </Text>
            </View>
          )}

          <BrandButton testID="video-generate-button" onPress={generate} disabled={!canSubmit} style={{ marginTop: 20 }}>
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

        {working && <ProgressCard phase={phase} step={step} />}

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
    </Screen>
  );
}

function ProgressCard({ phase, step }: { phase: Phase; step: string }) {
  const currentLabel = STEP_LABEL[step] || STEP_LABEL[phase] || "جارٍ العمل…";
  const ordered = ["planning", "generating_video", "downloading_video", "merging_video", "generating_voiceover", "merging_audio"];
  const activeIdx = Math.max(0, ordered.indexOf(step || phase));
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
        {ordered.map((s, idx) => (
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
  textArea: { marginTop: 8, minHeight: 100, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, padding: 16, fontFamily: FONTS.body, fontSize: 14, color: COLORS.foreground, textAlignVertical: "top" },
  imageRow: { marginTop: 8, flexDirection: "row", alignItems: "center", gap: 12, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, padding: 12 },
  imagePreview: { width: 56, height: 56, borderRadius: RADIUS.md },
  imageHint: { flex: 1, fontFamily: FONTS.body, fontSize: 12, color: COLORS.mutedForeground, textAlign: "right" },
  removeImage: { width: 32, height: 32, borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.muted },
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
  voiceHead: { marginTop: 20, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  estimateBox: { marginTop: 16, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: "rgba(52,203,206,0.3)", backgroundColor: "rgba(52,203,206,0.08)", padding: 12 },
  estimateText: { fontFamily: FONTS.medium, fontSize: 12, color: COLORS.accent, textAlign: "right" },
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
});
