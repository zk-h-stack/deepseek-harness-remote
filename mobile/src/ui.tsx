import Ionicons from "@expo/vector-icons/Ionicons";
import React from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { C, s } from "./theme";
export type IconName = React.ComponentProps<typeof Ionicons>["name"];
export const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : "操作未完成，请稍后重试";
export function Icon({
  name,
  size = 22,
  color = C.ink,
}: {
  name: IconName;
  size?: number;
  color?: string;
}) {
  return <Ionicons name={name} size={size} color={color} />;
}

export function Button({
  label,
  onPress,
  busy = false,
  secondary = false,
  icon,
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  secondary?: boolean;
  icon?: IconName;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={busy}
      onPress={onPress}
      style={[
        s.button,
        secondary ? s.secondary : s.primary,
        busy && { opacity: 0.65 },
      ]}
    >
      {busy ? (
        <ActivityIndicator color={secondary ? C.green : "#fff"} />
      ) : icon ? (
        <Icon name={icon} color={secondary ? C.green : "#fff"} size={18} />
      ) : null}
      <Text style={[s.buttonText, secondary && { color: C.green }]}>
        {label}
      </Text>
    </Pressable>
  );
}

export function Field({
  label,
  value,
  onChange,
  placeholder,
  secret = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  secret?: boolean;
}) {
  return (
    <View style={s.field}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        style={s.input}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor="#9AA298"
        secureTextEntry={secret}
        autoCapitalize="none"
        autoCorrect={false}
        textContentType={secret ? "password" : "none"}
      />
    </View>
  );
}

export function Notice({ text }: { text: string }) {
  return text ? (
    <View style={s.notice}>
      <Icon name="information-circle-outline" color={C.gold} size={18} />
      <Text style={s.noticeText}>{text}</Text>
    </View>
  ) : null;
}

export function Header({
  title,
  subtitle,
  left,
  right,
}: {
  title: string;
  subtitle?: string;
  left?: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <View style={s.header}>
      {left}
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={s.headerTitle}>
          {title}
        </Text>
        {subtitle ? (
          <Text numberOfLines={1} style={s.subtitle}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right}
    </View>
  );
}

export function IconButton({
  name,
  onPress,
  label,
}: {
  name: IconName;
  onPress: () => void;
  label: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={s.iconButton}
    >
      <Icon name={name} />
    </Pressable>
  );
}

export function Sheet({
  visible,
  title,
  onClose,
  children,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={s.safe}>
        <Header
          title={title}
          right={<IconButton name="close" label="关闭" onPress={onClose} />}
        />
        {children}
      </SafeAreaView>
    </Modal>
  );
}

export function Brand() {
  return (
    <View style={s.brand}>
      <View style={s.logo}>
        <Icon name="layers-outline" size={29} color="#fff" />
      </View>
      <Text style={s.wordmark}>
        harness<Text style={{ color: "#A4B59C" }}> / </Text>
      </Text>
      <Text style={s.brandCaption}>你的工作空间，随时随地。</Text>
    </View>
  );
}
