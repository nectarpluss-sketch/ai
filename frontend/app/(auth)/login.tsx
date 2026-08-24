import React, { useState } from "react";
import { View, Text, TextInput, StyleSheet, ActivityIndicator, Pressable } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";

import { Screen, Logo, BrandButton, brandTextStyle } from "@/src/components/ui";
import { COLORS, FONTS, RADIUS } from "@/src/theme/colors";
import { useAuth } from "@/src/context/AuthContext";

export default function Login() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (busy) return;
    if (!email.trim() || !password) {
      setError("أدخل البريد وكلمة المرور.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await login(email.trim(), password);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <KeyboardAwareScrollView
        contentContainerStyle={{ flexGrow: 1, justifyContent: "center", paddingHorizontal: 24, paddingTop: insets.top + 20, paddingBottom: insets.bottom + 20 }}
        bottomOffset={24}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ alignItems: "center", marginBottom: 32 }}>
          <Logo />
          <Text style={styles.title}>مرحبًا بعودتك</Text>
          <Text style={styles.sub}>سجّل الدخول للمتابعة إلى AI M580</Text>
        </View>

        <Text style={styles.label}>البريد الإلكتروني</Text>
        <TextInput
          testID="login-email"
          value={email}
          onChangeText={setEmail}
          placeholder="you@example.com"
          placeholderTextColor={COLORS.mutedForeground}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
          textAlign="left"
        />

        <Text style={[styles.label, { marginTop: 16 }]}>كلمة المرور</Text>
        <View style={styles.passwordRow}>
          <TextInput
            testID="login-password"
            value={password}
            onChangeText={setPassword}
            placeholder="••••••••"
            placeholderTextColor={COLORS.mutedForeground}
            secureTextEntry={!show}
            autoCapitalize="none"
            style={[styles.input, { flex: 1, borderWidth: 0, marginTop: 0 }]}
            textAlign="left"
            onSubmitEditing={submit}
          />
          <Pressable onPress={() => setShow((s) => !s)} hitSlop={8} style={{ paddingHorizontal: 12 }}>
            <Feather name={show ? "eye-off" : "eye"} size={18} color={COLORS.mutedForeground} />
          </Pressable>
        </View>

        {error && (
          <View testID="login-error" style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        <BrandButton testID="login-submit" onPress={submit} disabled={busy} style={{ marginTop: 24 }}>
          {busy ? <ActivityIndicator color={COLORS.primaryForeground} /> : <Text style={[brandTextStyle(), { fontSize: 16 }]}>تسجيل الدخول</Text>}
        </BrandButton>

        <Pressable testID="go-register" onPress={() => router.replace("/(auth)/register")} style={{ marginTop: 20, alignSelf: "center" }}>
          <Text style={styles.linkText}>
            ليس لديك حساب؟ <Text style={{ color: COLORS.primary, fontFamily: FONTS.bold }}>أنشئ حسابًا</Text>
          </Text>
        </Pressable>
      </KeyboardAwareScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { marginTop: 20, fontFamily: FONTS.extra, fontSize: 26, color: COLORS.foreground },
  sub: { marginTop: 6, fontFamily: FONTS.body, fontSize: 14, color: COLORS.mutedForeground },
  label: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.mutedForeground, textAlign: "right", marginBottom: 8 },
  input: { marginTop: 0, borderRadius: RADIUS.lg, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input, paddingHorizontal: 16, paddingVertical: 14, fontFamily: FONTS.body, fontSize: 15, color: COLORS.foreground },
  passwordRow: { flexDirection: "row", alignItems: "center", borderRadius: RADIUS.lg, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.input },
  errorBox: { marginTop: 16, borderRadius: RADIUS.md, borderWidth: 1, borderColor: "rgba(225,75,59,0.4)", backgroundColor: COLORS.destructiveBg, paddingHorizontal: 14, paddingVertical: 12 },
  errorText: { fontFamily: FONTS.medium, fontSize: 13, color: "#FCA5A5", textAlign: "right" },
  linkText: { fontFamily: FONTS.body, fontSize: 14, color: COLORS.mutedForeground },
});
