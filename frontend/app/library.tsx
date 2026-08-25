import React, { useCallback, useEffect, useState } from "react";
import { View, Text, Pressable, ScrollView, StyleSheet, ActivityIndicator, Modal, RefreshControl } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import * as Sharing from "expo-sharing";
import * as FileSystem from "expo-file-system/legacy";
import { useVideoPlayer, VideoView } from "expo-video";
import { useRouter } from "expo-router";

import { Screen, Header } from "@/src/components/ui";
import { COLORS, FONTS, RADIUS, panelShadow } from "@/src/theme/colors";
import { useAuth } from "@/src/context/AuthContext";
import { api, mediaUrl } from "@/src/api/client";

type ImgItem = { id: string; url: string; prompt: string };
type VidItem = { id: string; url: string; prompt: string; resolution?: string };
type ActiveSub = { id: string; plan_code: string; plan_name: string; end_at: string; status: string; credits: number };

/** Format "آخر تحقق قبل X" from a real Date (never invents a value). */
function formatLastChecked(d: Date | null, now: number): string | null {
  if (!d) return null;
  const diffMs = Math.max(0, now - d.getTime());
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "آخر تحقق: قبل لحظات";
  if (mins < 60) return `آخر تحقق: قبل ${mins} دقيقة`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `آخر تحقق: قبل ${hours} ساعة`;
  const days = Math.floor(hours / 24);
  return `آخر تحقق: قبل ${days} يوم`;
}

/** Compute days until subscription expiry (null if inactive/parse fails). */
function daysUntilEnd(iso: string | undefined | null): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return Math.ceil((t - Date.now()) / (1000 * 60 * 60 * 24));
}

export default function Library() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user, token, logout, lastCheckedAt } = useAuth();
  const [tab, setTab] = useState<"images" | "videos">("images");
  const [images, setImages] = useState<ImgItem[]>([]);
  const [videos, setVideos] = useState<VidItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [playing, setPlaying] = useState<string | null>(null);
  const [activeSub, setActiveSub] = useState<ActiveSub | null>(null);
  // ticks each minute so the "X min ago" label stays fresh without extra renders elsewhere.
  const [nowTick, setNowTick] = useState<number>(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 60000);
    return () => clearInterval(t);
  }, []);

  const player = useVideoPlayer(playing, (p) => { p.loop = false; if (playing) p.play(); });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [imgs, vids] = await Promise.all([api<ImgItem[]>("/api/images"), api<VidItem[]>("/api/videos")]);
      setImages(imgs);
      setVideos(vids);
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
    // Subscription status is a separate low-priority call — never block the library UI on it.
    try {
      const st = await api<{ active: ActiveSub | null }>("/api/subscriptions/my");
      setActiveSub(st?.active || null);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const shareUrl = useCallback(async (url: string, kind: "image" | "video") => {
    try {
      const ext = kind === "image" ? "png" : "mp4";
      const target = `${FileSystem.cacheDirectory}nova-${Date.now()}.${ext}`;
      const { uri } = await FileSystem.downloadAsync(mediaUrl(url, token), target);
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType: kind === "image" ? "image/png" : "video/mp4" });
    } catch {
      /* ignore */
    }
  }, [token]);

  const delImg = useCallback(async (id: string) => {
    await api(`/api/images/${id}`, { method: "DELETE" }).catch(() => {});
    setImages((p) => p.filter((i) => i.id !== id));
  }, []);
  const delVid = useCallback(async (id: string) => {
    await api(`/api/videos/${id}`, { method: "DELETE" }).catch(() => {});
    setVideos((p) => p.filter((v) => v.id !== id));
  }, []);

  return (
    <Screen>
      <View style={{ paddingTop: insets.top }}>
        <Header active="library" />
      </View>

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: insets.bottom + 40 }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={COLORS.primary} />}
      >
        <View style={[styles.account, panelShadow]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, flex: 1, minWidth: 200 }}>
            <View style={styles.avatar}><Text style={styles.avatarText}>{(user?.name || user?.email || "N").slice(0, 1).toUpperCase()}</Text></View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.accountName} numberOfLines={1}>{user?.name || "مستخدم AI M580"}</Text>
              <Text style={styles.accountEmail} numberOfLines={1}>{user?.email}</Text>
              {typeof user?.credits === "number" && (
                <Text style={styles.accountEmail}>الرصيد: {user.credits} نقطة</Text>
              )}
              {/* Session Timer chip — reflects the last SUCCESSFUL /api/auth/me
                  background check. Hidden until at least one check succeeds, so
                  the value is never fabricated. */}
              {lastCheckedAt && (
                <View style={styles.sessionChip} testID="session-timer">
                  <Feather name="clock" size={11} color={COLORS.mutedForeground} />
                  <Text style={styles.sessionChipText}>{formatLastChecked(lastCheckedAt, nowTick)}</Text>
                </View>
              )}
            </View>
          </View>
          <View style={styles.accountActions}>
            {user?.role === "admin" && (
              <Pressable testID="open-admin" onPress={() => router.push("/admin")} style={[styles.logoutBtn, { borderColor: "rgba(242,178,60,0.5)" }]}>
                <Feather name="shield" size={15} color={COLORS.primary} />
                <Text style={[styles.logoutText, { color: COLORS.primary }]}>Admin</Text>
              </Pressable>
            )}
            <Pressable testID="open-upgrade" onPress={() => router.push("/upgrade")} style={[styles.logoutBtn, { borderColor: "rgba(52,203,206,0.5)" }]}>
              <Feather name="zap" size={15} color={COLORS.accent} />
              <Text style={[styles.logoutText, { color: COLORS.accent }]}>ترقية</Text>
            </Pressable>
            <Pressable testID="logout-button" onPress={logout} style={styles.logoutBtn}>
              <Feather name="log-out" size={15} color={COLORS.destructive} />
              <Text style={styles.logoutText}>خروج</Text>
            </Pressable>
          </View>
        </View>

        {/* Subscription renewal reminder — shows ONLY if an active subscription
            expires within 3 days. Never charges automatically; the single button
            navigates to the manual /upgrade flow so the user re-approves. */}
        {(() => {
          const days = daysUntilEnd(activeSub?.end_at);
          if (!activeSub || days === null || days > 3 || days < 0) return null;
          return (
            <View style={[styles.renewCard, panelShadow]} testID="renew-reminder">
              <Feather name="clock" size={16} color={COLORS.primary} />
              <View style={{ flex: 1 }}>
                <Text style={styles.renewTitle}>ينتهي اشتراك {activeSub.plan_name} خلال {days === 0 ? "أقل من يوم" : `${days} ${days === 1 ? "يوم" : "أيام"}`}</Text>
                <Text style={styles.renewText}>جدّد اشتراكك للحفاظ على المزايا وعدم انقطاع النقاط.</Text>
              </View>
              <Pressable testID="renew-cta" onPress={() => router.push("/upgrade")} style={styles.renewBtn}>
                <Text style={styles.renewBtnText}>تجديد</Text>
              </Pressable>
            </View>
          );
        })()}

        <Text style={styles.title}>أعمالي</Text>
        <View style={styles.tabs}>
          <Pressable testID="lib-tab-images" onPress={() => setTab("images")} style={[styles.tab, tab === "images" && styles.tabActive]}>
            <Text style={[styles.tabText, tab === "images" && styles.tabTextActive]}>الصور ({images.length})</Text>
          </Pressable>
          <Pressable testID="lib-tab-videos" onPress={() => setTab("videos")} style={[styles.tab, tab === "videos" && styles.tabActive]}>
            <Text style={[styles.tabText, tab === "videos" && styles.tabTextActive]}>الفيديو ({videos.length})</Text>
          </Pressable>
        </View>

        {loading ? (
          <ActivityIndicator color={COLORS.primary} style={{ marginTop: 40 }} />
        ) : tab === "images" ? (
          images.length === 0 ? (
            <EmptyState icon="image" text="لا توجد صور بعد. أنشئ أول صورة!" />
          ) : (
            <View style={styles.grid}>
              {images.map((it) => (
                <View key={it.id} style={styles.gridItem}>
                  <Image source={{ uri: mediaUrl(it.url, token) }} style={styles.gridImage} contentFit="cover" transition={150} />
                  <View style={styles.gridActions}>
                    <Pressable onPress={() => shareUrl(it.url, "image")} style={styles.gridAction}><Feather name="download" size={12} color="#fff" /></Pressable>
                    <Pressable testID="lib-img-delete" onPress={() => delImg(it.id)} style={styles.gridAction}><Feather name="trash-2" size={12} color="#fff" /></Pressable>
                  </View>
                </View>
              ))}
            </View>
          )
        ) : videos.length === 0 ? (
          <EmptyState icon="film" text="لا توجد فيديوهات بعد. أنشئ أول فيديو!" />
        ) : (
          <View style={{ gap: 12 }}>
            {videos.map((v) => (
              <View key={v.id} style={[styles.vidCard, panelShadow]}>
                <Pressable testID="lib-video-play" onPress={() => setPlaying(mediaUrl(v.url, token))} style={styles.vidThumb}>
                  <Feather name="play" size={22} color={COLORS.primaryForeground} style={{ transform: [{ scaleX: -1 }] }} />
                </Pressable>
                <View style={{ flex: 1 }}>
                  <Text style={styles.vidPrompt} numberOfLines={2}>{v.prompt}</Text>
                  <Text style={styles.vidMeta}>{v.resolution || "480p"}</Text>
                </View>
                <View style={{ gap: 8 }}>
                  <Pressable onPress={() => shareUrl(v.url, "video")} style={styles.vidAction}><Feather name="download" size={15} color={COLORS.foreground} /></Pressable>
                  <Pressable testID="lib-vid-delete" onPress={() => delVid(v.id)} style={styles.vidAction}><Feather name="trash-2" size={15} color={COLORS.destructive} /></Pressable>
                </View>
              </View>
            ))}
          </View>
        )}

        {/* About / Owner footer — subtle, single line at the bottom of the screen. */}
        <View style={styles.ownerFooter} testID="owner-footer">
          <Text style={styles.ownerText}>فكرة: أحمد الابي · تطوير: محمد الصنعاني</Text>
        </View>
      </ScrollView>

      <Modal visible={!!playing} animationType="fade" transparent onRequestClose={() => setPlaying(null)}>
        <View style={styles.playerOverlay}>
          <Pressable testID="player-close" onPress={() => setPlaying(null)} style={styles.playerClose}><Feather name="x" size={24} color="#fff" /></Pressable>
          {playing && <VideoView player={player} style={styles.playerVideo} contentFit="contain" nativeControls allowsFullscreen />}
        </View>
      </Modal>
    </Screen>
  );
}

function EmptyState({ icon, text }: { icon: any; text: string }) {
  return (
    <View style={styles.empty}>
      <Feather name={icon} size={32} color={COLORS.mutedForeground} />
      <Text style={styles.emptyText}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  account: { marginTop: 8, flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 12, borderRadius: RADIUS.xxl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.card, padding: 16 },
  avatar: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(242,178,60,0.16)" },
  avatarText: { fontFamily: FONTS.extra, fontSize: 20, color: COLORS.primary },
  accountName: { fontFamily: FONTS.bold, fontSize: 15, color: COLORS.foreground, textAlign: "right" },
  accountEmail: { fontFamily: FONTS.body, fontSize: 12, color: COLORS.mutedForeground, textAlign: "right", marginTop: 2 },
  logoutBtn: { flexDirection: "row", alignItems: "center", gap: 5, borderRadius: RADIUS.md, borderWidth: 1, borderColor: "rgba(225,75,59,0.4)", paddingHorizontal: 12, paddingVertical: 8 },
  logoutText: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.destructive },
  title: { marginTop: 24, fontFamily: FONTS.extra, fontSize: 22, color: COLORS.foreground, textAlign: "right" },
  tabs: { marginTop: 12, flexDirection: "row", gap: 8 },
  tab: { flex: 1, borderRadius: RADIUS.pill, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary, paddingVertical: 10, alignItems: "center" },
  tabActive: { borderColor: "rgba(242,178,60,0.6)", backgroundColor: "rgba(242,178,60,0.14)" },
  tabText: { fontFamily: FONTS.bold, fontSize: 13, color: COLORS.mutedForeground },
  tabTextActive: { color: COLORS.primary },
  grid: { marginTop: 16, flexDirection: "row", flexWrap: "wrap", gap: 10 },
  gridItem: { width: "31.5%", aspectRatio: 1, borderRadius: RADIUS.lg, overflow: "hidden", borderWidth: 1, borderColor: COLORS.border },
  gridImage: { width: "100%", height: "100%", backgroundColor: COLORS.surfaceStrong },
  gridActions: { position: "absolute", top: 6, left: 6, flexDirection: "row", gap: 6 },
  gridAction: { width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.55)" },
  vidCard: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.card, padding: 12, marginTop: 4 },
  vidThumb: { width: 56, height: 56, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(242,178,60,0.18)" },
  vidPrompt: { fontFamily: FONTS.medium, fontSize: 13, color: COLORS.foreground, textAlign: "right" },
  vidMeta: { fontFamily: FONTS.body, fontSize: 11, color: COLORS.mutedForeground, textAlign: "right", marginTop: 4 },
  vidAction: { width: 34, height: 34, borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary },
  empty: { alignItems: "center", justifyContent: "center", paddingVertical: 48, gap: 12 },
  emptyText: { fontFamily: FONTS.medium, fontSize: 14, color: COLORS.mutedForeground },
  playerOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.92)", alignItems: "center", justifyContent: "center" },
  playerClose: { position: "absolute", top: 50, right: 20, zIndex: 2, width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.15)" },
  playerVideo: { width: "92%", aspectRatio: 9 / 16, maxHeight: "80%" },

  // Session Timer chip inside the account card.
  sessionChip: { marginTop: 8, alignSelf: "flex-end", flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: RADIUS.pill, backgroundColor: COLORS.muted },
  sessionChipText: { fontFamily: FONTS.medium, fontSize: 10, color: COLORS.mutedForeground },

  // Subscription renewal reminder banner.
  renewCard: { marginTop: 12, flexDirection: "row", alignItems: "center", gap: 10, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: "rgba(242,178,60,0.35)", backgroundColor: "rgba(242,178,60,0.10)", padding: 12 },
  renewTitle: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.foreground, textAlign: "right" },
  renewText: { marginTop: 2, fontFamily: FONTS.body, fontSize: 11, color: COLORS.mutedForeground, textAlign: "right" },
  renewBtn: { backgroundColor: COLORS.primary, paddingHorizontal: 12, paddingVertical: 8, borderRadius: RADIUS.md },
  renewBtnText: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.primaryForeground },

  // Owner / idea footer.
  ownerFooter: { marginTop: 32, paddingTop: 20, paddingBottom: 8, borderTopWidth: 1, borderTopColor: COLORS.border, alignItems: "center" },
  ownerText: { fontFamily: FONTS.medium, fontSize: 11, color: COLORS.mutedForeground, textAlign: "center", letterSpacing: 0.3 },
});
