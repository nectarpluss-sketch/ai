import React, { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, TextInput, Pressable, ScrollView, StyleSheet, ActivityIndicator, Modal } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { fetch as expoFetch } from "expo/fetch";
import * as Clipboard from "expo-clipboard";
import Markdown from "react-native-markdown-display";
import { LinearGradient } from "expo-linear-gradient";
import { Feather, Ionicons } from "@expo/vector-icons";

import { Screen, Header } from "@/src/components/ui";
import { COLORS, BRAND_GRADIENT, FONTS, RADIUS, glowShadow, panelShadow } from "@/src/theme/colors";
import { useAuth } from "@/src/context/AuthContext";
import { api, BASE } from "@/src/api/client";

type Msg = { id: string; role: "user" | "assistant"; content: string };
type Conv = { id: string; title: string; updated_at?: string };

const SUGGESTIONS = ["اشرح لي كيف يعمل الذكاء الاصطناعي", "اكتب خطة تسويق لمشروع صغير", "لخّص أهم أخبار التقنية", "ساعدني في كتابة رسالة احترافية"];
const genId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

function CodeBlock({ content }: { content: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <View style={styles.codeBlock}>
      <View style={styles.codeHead}>
        <Text style={styles.codeLang}>code</Text>
        <Pressable
          testID="chat-copy-code"
          onPress={async () => {
            await Clipboard.setStringAsync(content);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          style={styles.codeCopy}
        >
          <Feather name={copied ? "check" : "copy"} size={12} color={copied ? COLORS.primary : COLORS.mutedForeground} />
          <Text style={[styles.codeCopyText, copied && { color: COLORS.primary }]}>{copied ? "تم" : "نسخ"}</Text>
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <Text style={styles.codeText}>{content.replace(/\n$/, "")}</Text>
      </ScrollView>
    </View>
  );
}

const mdRules = {
  fence: (node: any) => <CodeBlock key={node.key} content={node.content} />,
  code_block: (node: any) => <CodeBlock key={node.key} content={node.content} />,
};

export default function ChatPage() {
  const insets = useSafeAreaInsets();
  const { token } = useAuth();
  const [messages, setMessages] = useState<Msg[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [convs, setConvs] = useState<Conv[]>([]);
  const [search, setSearch] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<ScrollView>(null);

  const scrollToEnd = useCallback(() => {
    requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
  }, []);

  const loadConvs = useCallback(async (q = "") => {
    try {
      const list = await api<Conv[]>(`/api/conversations${q ? `?search=${encodeURIComponent(q)}` : ""}`);
      setConvs(list);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    loadConvs();
  }, [loadConvs]);

  const runStream = useCallback(async (text: string, convId: string | null) => {
    setBusy(true);
    setError(null);
    const controller = new AbortController();
    abortRef.current = controller;
    const replyId = genId();
    setMessages((prev) => [...prev, { id: replyId, role: "assistant", content: "" }]);
    scrollToEnd();
    let full = "";
    try {
      const res = await expoFetch(`${BASE}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ conversation_id: convId, message: text }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) throw new Error("تعذّر الحصول على إجابة. حاول مرة أخرى.");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const t = line.trim();
          if (!t.startsWith("data:")) continue;
          const payload = t.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          try {
            const parsed = JSON.parse(payload);
            if (parsed.error) throw new Error(parsed.error);
            if (parsed.conversation_id && !convId) setConversationId(parsed.conversation_id);
            if (parsed.conversation_id) convId = parsed.conversation_id;
            if (typeof parsed.delta === "string") {
              full += parsed.delta;
              setMessages((prev) => prev.map((m) => (m.id === replyId ? { ...m, content: full } : m)));
              scrollToEnd();
            }
          } catch (e) {
            const msg = (e as Error).message;
            if (msg && !msg.startsWith("Unexpected")) throw e;
          }
        }
      }
      if (!full.trim()) {
        setMessages((prev) => prev.map((m) => (m.id === replyId ? { ...m, content: "لم يصل رد. أعد المحاولة." } : m)));
      }
      loadConvs();
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        setError((e as Error).message || "تعذّر الحصول على إجابة.");
        setMessages((prev) => prev.filter((m) => m.id !== replyId || m.content.trim() !== ""));
      }
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  }, [token, scrollToEnd, loadConvs]);

  const send = useCallback((raw: string) => {
    const value = raw.trim();
    if (!value || busy) return;
    setMessages((prev) => [...prev, { id: genId(), role: "user", content: value }]);
    setInput("");
    scrollToEnd();
    void runStream(value, conversationId);
  }, [busy, conversationId, runStream, scrollToEnd]);

  const regenerate = useCallback(() => {
    if (busy) return;
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (!lastUser) return;
    void runStream(lastUser.content, conversationId);
  }, [busy, messages, conversationId, runStream]);

  const newChat = useCallback(() => {
    abortRef.current?.abort();
    setMessages([]);
    setConversationId(null);
    setError(null);
  }, []);

  const openConv = useCallback(async (id: string) => {
    setHistoryOpen(false);
    try {
      const data = await api<{ id: string; messages: Msg[] }>(`/api/conversations/${id}`);
      setMessages(data.messages);
      setConversationId(id);
      setError(null);
      scrollToEnd();
    } catch {
      setError("تعذّر فتح المحادثة.");
    }
  }, [scrollToEnd]);

  const deleteConv = useCallback(async (id: string) => {
    try {
      await api(`/api/conversations/${id}`, { method: "DELETE" });
      setConvs((prev) => prev.filter((c) => c.id !== id));
      if (id === conversationId) newChat();
    } catch {
      /* ignore */
    }
  }, [conversationId, newChat]);

  const doRename = useCallback(async () => {
    if (!renaming) return;
    try {
      await api(`/api/conversations/${renaming.id}`, { method: "PATCH", body: JSON.stringify({ title: renaming.title }) });
      setConvs((prev) => prev.map((c) => (c.id === renaming.id ? { ...c, title: renaming.title } : c)));
    } catch {
      /* ignore */
    } finally {
      setRenaming(null);
    }
  }, [renaming]);

  const copy = useCallback(async (m: Msg) => {
    await Clipboard.setStringAsync(m.content);
    setCopiedId(m.id);
    setTimeout(() => setCopiedId(null), 1500);
  }, []);

  const empty = messages.length === 0;

  return (
    <Screen>
      <View style={{ paddingTop: insets.top }}>
        <Header active="chat" />
      </View>

      <View style={styles.toolbar}>
        <Pressable testID="chat-new-button" onPress={newChat} style={styles.toolBtn}>
          <Feather name="plus" size={14} color={COLORS.foreground} />
          <Text style={styles.toolBtnText}>محادثة جديدة</Text>
        </Pressable>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Pressable testID="chat-history-button" onPress={() => { setHistoryOpen(true); loadConvs(search); }} style={styles.toolBtn}>
            <Feather name="clock" size={14} color={COLORS.foreground} />
            <Text style={styles.toolBtnText}>السجل</Text>
          </Pressable>
          <Pressable testID="chat-regenerate-button" onPress={regenerate} disabled={busy || empty} style={[styles.toolBtn, (busy || empty) && styles.disabled]}>
            <Feather name="refresh-cw" size={14} color={COLORS.foreground} />
          </Pressable>
        </View>
      </View>

      <KeyboardAvoidingView behavior="translate-with-padding" keyboardVerticalOffset={insets.top + 56} style={{ flex: 1 }}>
        <ScrollView ref={scrollRef} testID="chat-messages" contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 16, flexGrow: 1 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {empty ? (
            <View style={styles.emptyWrap}>
              <LinearGradient colors={BRAND_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.emptyBadge, glowShadow]}>
                <Ionicons name="sparkles" size={28} color={COLORS.primaryForeground} />
              </LinearGradient>
              <Text style={styles.emptyTitle}>بماذا يمكنني مساعدتك؟</Text>
              <Text style={styles.emptySub}>اكتب سؤالك وسأجيبك فورًا.</Text>
              <View style={styles.suggestions}>
                {SUGGESTIONS.map((s) => (
                  <Pressable key={s} testID="chat-suggestion" onPress={() => send(s)} style={styles.suggestion}>
                    <Text style={styles.suggestionText}>{s}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : (
            <View style={{ gap: 16, paddingTop: 8 }}>
              {messages.map((m) => (
                <View key={m.id} style={{ alignItems: m.role === "user" ? "flex-start" : "flex-end" }}>
                  {m.role === "user" ? (
                    <LinearGradient colors={BRAND_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.userBubble, glowShadow]}>
                      <Text style={styles.userText}>{m.content}</Text>
                    </LinearGradient>
                  ) : (
                    <View style={[styles.aiBubble, panelShadow]}>
                      {m.content ? (
                        <Markdown style={mdStyles as any} rules={mdRules as any}>{m.content}</Markdown>
                      ) : (
                        <ActivityIndicator color={COLORS.primary} size="small" />
                      )}
                      {!!m.content && (
                        <Pressable testID="chat-copy-button" onPress={() => copy(m)} style={styles.copyBtn}>
                          <Feather name={copiedId === m.id ? "check" : "copy"} size={13} color={copiedId === m.id ? COLORS.primary : COLORS.mutedForeground} />
                          <Text style={[styles.copyText, copiedId === m.id && { color: COLORS.primary }]}>{copiedId === m.id ? "تم النسخ" : "نسخ"}</Text>
                        </Pressable>
                      )}
                    </View>
                  )}
                </View>
              ))}
            </View>
          )}
        </ScrollView>

        {error && (
          <View testID="chat-error" style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={regenerate} style={styles.retryBtn}><Text style={styles.retryText}>إعادة المحاولة</Text></Pressable>
          </View>
        )}

        <View style={[styles.inputWrap, { paddingBottom: insets.bottom > 0 ? insets.bottom : 12 }]}>
          <View style={[styles.inputBar, panelShadow]}>
            <TextInput testID="chat-input" value={input} onChangeText={setInput} placeholder="اكتب سؤالك هنا…" placeholderTextColor={COLORS.mutedForeground} style={styles.textInput} multiline textAlign="right" />
            {busy ? (
              <Pressable testID="chat-stop-button" onPress={() => abortRef.current?.abort()} style={styles.stopBtn}>
                <Feather name="square" size={16} color={COLORS.foreground} />
              </Pressable>
            ) : (
              <Pressable testID="chat-send-button" onPress={() => send(input)} disabled={!input.trim()} style={{ opacity: input.trim() ? 1 : 0.4 }}>
                <LinearGradient colors={BRAND_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.sendBtn, glowShadow]}>
                  <Feather name="send" size={16} color={COLORS.primaryForeground} style={{ transform: [{ scaleX: -1 }] }} />
                </LinearGradient>
              </Pressable>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>

      {/* History modal */}
      <Modal visible={historyOpen} animationType="slide" transparent onRequestClose={() => setHistoryOpen(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { paddingBottom: insets.bottom + 16, paddingTop: 16 }]}>
            <View style={styles.modalHead}>
              <Text style={styles.modalTitle}>سجل المحادثات</Text>
              <Pressable testID="history-close" onPress={() => setHistoryOpen(false)} hitSlop={8}><Feather name="x" size={20} color={COLORS.foreground} /></Pressable>
            </View>
            <View style={styles.searchBar}>
              <Feather name="search" size={15} color={COLORS.mutedForeground} />
              <TextInput testID="history-search" value={search} onChangeText={(t) => { setSearch(t); loadConvs(t); }} placeholder="ابحث في المحادثات…" placeholderTextColor={COLORS.mutedForeground} style={styles.searchInput} textAlign="right" />
            </View>
            <ScrollView style={{ maxHeight: 380, marginTop: 12 }} showsVerticalScrollIndicator={false}>
              {convs.length === 0 ? (
                <Text style={styles.noConvs}>لا توجد محادثات بعد.</Text>
              ) : (
                convs.map((c) => (
                  <View key={c.id} style={styles.convRow}>
                    <Pressable style={{ flex: 1 }} testID="history-open" onPress={() => openConv(c.id)}>
                      <Text style={styles.convTitle} numberOfLines={1}>{c.title || "محادثة"}</Text>
                    </Pressable>
                    <Pressable testID="history-rename" onPress={() => setRenaming({ id: c.id, title: c.title || "" })} hitSlop={6} style={styles.convAction}><Feather name="edit-2" size={15} color={COLORS.mutedForeground} /></Pressable>
                    <Pressable testID="history-delete" onPress={() => deleteConv(c.id)} hitSlop={6} style={styles.convAction}><Feather name="trash-2" size={15} color={COLORS.destructive} /></Pressable>
                  </View>
                ))
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Rename modal */}
      <Modal visible={!!renaming} animationType="fade" transparent onRequestClose={() => setRenaming(null)}>
        <View style={styles.centerOverlay}>
          <View style={styles.renameCard}>
            <Text style={styles.modalTitle}>إعادة تسمية</Text>
            <TextInput testID="rename-input" value={renaming?.title || ""} onChangeText={(t) => setRenaming((r) => (r ? { ...r, title: t } : r))} style={styles.renameInput} textAlign="right" autoFocus />
            <View style={{ flexDirection: "row", gap: 8, marginTop: 12 }}>
              <Pressable onPress={() => setRenaming(null)} style={[styles.renameBtn, { backgroundColor: COLORS.secondary }]}><Text style={styles.renameBtnText}>إلغاء</Text></Pressable>
              <Pressable testID="rename-save" onPress={doRename} style={[styles.renameBtn, { backgroundColor: COLORS.primary }]}><Text style={[styles.renameBtnText, { color: COLORS.primaryForeground }]}>حفظ</Text></Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const mdStyles = {
  body: { color: COLORS.foreground, fontFamily: FONTS.body, fontSize: 14, lineHeight: 24 },
  heading1: { color: COLORS.foreground, fontFamily: FONTS.extra, fontSize: 20 },
  heading2: { color: COLORS.foreground, fontFamily: FONTS.bold, fontSize: 18 },
  heading3: { color: COLORS.foreground, fontFamily: FONTS.bold, fontSize: 16 },
  strong: { fontFamily: FONTS.bold, color: COLORS.foreground },
  bullet_list: { marginVertical: 4 },
  list_item: { color: COLORS.foreground },
  code_inline: { backgroundColor: COLORS.surfaceStrong, color: COLORS.primary, fontFamily: "SpaceMono-Regular", paddingHorizontal: 4, borderRadius: 4 },
  link: { color: COLORS.accent },
  blockquote: { backgroundColor: COLORS.surfaceStrong, borderColor: COLORS.primary, color: COLORS.mutedForeground },
};

const styles = StyleSheet.create({
  toolbar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 12 },
  toolBtn: { flexDirection: "row", alignItems: "center", gap: 6, borderRadius: RADIUS.pill, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary, paddingHorizontal: 12, paddingVertical: 8 },
  toolBtnText: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.foreground },
  disabled: { opacity: 0.4 },
  emptyWrap: { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 40 },
  emptyBadge: { width: 56, height: 56, borderRadius: RADIUS.lg, alignItems: "center", justifyContent: "center" },
  emptyTitle: { marginTop: 20, fontFamily: FONTS.extra, fontSize: 26, color: COLORS.foreground, textAlign: "center" },
  emptySub: { marginTop: 8, fontFamily: FONTS.body, fontSize: 14, color: COLORS.mutedForeground },
  suggestions: { marginTop: 24, flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8 },
  suggestion: { borderRadius: RADIUS.pill, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary, paddingHorizontal: 14, paddingVertical: 10 },
  suggestionText: { fontFamily: FONTS.body, fontSize: 12, color: COLORS.mutedForeground },
  userBubble: { maxWidth: "85%", borderRadius: RADIUS.xl, borderTopLeftRadius: 6, paddingHorizontal: 16, paddingVertical: 12 },
  userText: { fontFamily: FONTS.medium, fontSize: 14, color: COLORS.primaryForeground, lineHeight: 22, textAlign: "right" },
  aiBubble: { maxWidth: "92%", borderRadius: RADIUS.xl, borderTopRightRadius: 6, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.card, paddingHorizontal: 16, paddingVertical: 6 },
  copyBtn: { marginTop: 4, marginBottom: 6, flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-end" },
  copyText: { fontFamily: FONTS.medium, fontSize: 12, color: COLORS.mutedForeground },
  codeBlock: { marginVertical: 8, borderRadius: RADIUS.md, backgroundColor: "#0E0F14", borderWidth: 1, borderColor: COLORS.border, overflow: "hidden" },
  codeHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 12, paddingVertical: 6, backgroundColor: COLORS.surfaceStrong },
  codeLang: { fontFamily: FONTS.medium, fontSize: 11, color: COLORS.mutedForeground },
  codeCopy: { flexDirection: "row", alignItems: "center", gap: 4 },
  codeCopyText: { fontFamily: FONTS.medium, fontSize: 11, color: COLORS.mutedForeground },
  codeText: { fontFamily: "SpaceMono-Regular", fontSize: 12.5, color: "#E8E8E8", padding: 12 },
  errorBox: { marginHorizontal: 16, marginBottom: 8, borderRadius: RADIUS.md, borderWidth: 1, borderColor: "rgba(225,75,59,0.4)", backgroundColor: COLORS.destructiveBg, paddingHorizontal: 12, paddingVertical: 10, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  errorText: { fontFamily: FONTS.medium, fontSize: 12, color: "#FCA5A5", textAlign: "right", flex: 1 },
  retryBtn: { marginLeft: 8, borderRadius: RADIUS.sm, borderWidth: 1, borderColor: COLORS.border, paddingHorizontal: 10, paddingVertical: 6 },
  retryText: { fontFamily: FONTS.bold, fontSize: 11, color: COLORS.foreground },
  inputWrap: { paddingHorizontal: 16, paddingTop: 4 },
  inputBar: { flexDirection: "row", alignItems: "flex-end", gap: 8, borderRadius: RADIUS.xxl, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.card, padding: 8 },
  textInput: { flex: 1, maxHeight: 140, minHeight: 44, fontFamily: FONTS.body, fontSize: 14, color: COLORS.foreground, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 8 },
  stopBtn: { width: 44, height: 44, borderRadius: RADIUS.lg, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.secondary },
  sendBtn: { width: 44, height: 44, borderRadius: RADIUS.lg, alignItems: "center", justifyContent: "center" },
  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "flex-end" },
  modalCard: { backgroundColor: COLORS.card, borderTopLeftRadius: RADIUS.xxxl, borderTopRightRadius: RADIUS.xxxl, paddingHorizontal: 20, borderWidth: 1, borderColor: COLORS.border },
  modalHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 },
  modalTitle: { fontFamily: FONTS.extra, fontSize: 18, color: COLORS.foreground },
  searchBar: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: RADIUS.lg, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, paddingHorizontal: 12 },
  searchInput: { flex: 1, fontFamily: FONTS.body, fontSize: 14, color: COLORS.foreground, paddingVertical: 12 },
  noConvs: { fontFamily: FONTS.body, fontSize: 14, color: COLORS.mutedForeground, textAlign: "center", paddingVertical: 24 },
  convRow: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: RADIUS.lg, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.secondary, paddingHorizontal: 14, paddingVertical: 14, marginBottom: 8 },
  convTitle: { fontFamily: FONTS.medium, fontSize: 14, color: COLORS.foreground, textAlign: "right" },
  convAction: { padding: 6 },
  centerOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)", alignItems: "center", justifyContent: "center", paddingHorizontal: 32 },
  renameCard: { width: "100%", backgroundColor: COLORS.card, borderRadius: RADIUS.xxl, borderWidth: 1, borderColor: COLORS.border, padding: 20 },
  renameInput: { marginTop: 12, borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, paddingHorizontal: 14, paddingVertical: 12, fontFamily: FONTS.body, fontSize: 15, color: COLORS.foreground },
  renameBtn: { flex: 1, borderRadius: RADIUS.md, paddingVertical: 12, alignItems: "center" },
  renameBtnText: { fontFamily: FONTS.bold, fontSize: 14, color: COLORS.foreground },
});
