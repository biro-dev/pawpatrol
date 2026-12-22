import React, { useEffect, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { GroupType } from '../types/models';
import {
  CUSTOM_STATUS_EMOJIS,
  MAX_CUSTOM_STATUS_LENGTH,
  QUICK_STATUS_PRESETS,
  QuickStatusPreset,
} from '../constants/presets';
import {
  cozyColors,
  cozyRadii,
  cozyShadows,
  getGroupAccent,
} from '../theme/cozyTheme';

export interface QuickStatusRowProps {
  activePresetKey?: string | null;
  activeMessage?: string | null;
  activeEmoji?: string | null;
  groupType?: GroupType;
  contextKey?: string;
  disabled?: boolean;
  onSelectPreset: (preset: QuickStatusPreset) => void;
  onSendCustomStatus: (message: string, emoji: string) => void | Promise<void>;
  onClearStatus?: () => void;
}

export const QuickStatusRow: React.FC<QuickStatusRowProps> = React.memo(
  ({
    activePresetKey = null,
    activeMessage = null,
    activeEmoji = null,
    groupType = 'partner',
    contextKey,
    disabled = false,
    onSelectPreset,
    onSendCustomStatus,
    onClearStatus,
  }) => {
    const accent = getGroupAccent(groupType);
    const [customText, setCustomText] = useState('');
    const [selectedEmoji, setSelectedEmoji] = useState(
      activeEmoji ?? CUSTOM_STATUS_EMOJIS[0],
    );
    const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
    const [isSending, setIsSending] = useState(false);

    useEffect(() => {
      setCustomText('');
      setEmojiPickerOpen(false);
    }, [contextKey]);

    useEffect(() => {
      if (activeEmoji) {
        setSelectedEmoji(activeEmoji);
      }
    }, [activeEmoji]);

    const canSend = !disabled && !isSending && customText.trim().length > 0;

    const handleSubmitCustom = async () => {
      if (disabled || isSending) return;
      const trimmed = customText.trim().slice(0, MAX_CUSTOM_STATUS_LENGTH);
      if (!trimmed) return;
      setIsSending(true);
      try {
        await onSendCustomStatus(trimmed, selectedEmoji);
        setCustomText('');
        setEmojiPickerOpen(false);
      } catch {
        // Keep draft intact if sending failed so user can retry
      } finally {
        setIsSending(false);
      }
    };

    return (
      <View style={[styles.wrapper, disabled && { opacity: 0.6 }]}>
        <View style={styles.headerRow}>
          <Text style={styles.sectionLabel}>💬 Quick Status</Text>
          {!!activeMessage && onClearStatus && !disabled && (
            <Pressable
              onPress={onClearStatus}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Clear current status"
              style={styles.clearBtn}
            >
              <Text style={styles.clearBtnText}>Clear</Text>
            </Pressable>
          )}
        </View>

        {!!activeMessage && (
          <View
            style={[
              styles.activeBanner,
              { backgroundColor: accent.soft, borderColor: accent.primary },
            ]}
          >
            <Text style={styles.activeBannerText}>
              Your status: {activeEmoji ? `${activeEmoji} ` : ''}
              {activeMessage}
            </Text>
          </View>
        )}

        {/* Prominent Inline Custom Status Composer */}
        <View
          style={[
            styles.composerBar,
            { borderColor: emojiPickerOpen ? accent.primary : cozyColors.borderStrong },
          ]}
        >
          <Pressable
            disabled={disabled}
            onPress={() => setEmojiPickerOpen((prev) => !prev)}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel="Choose status emoji"
            style={({ pressed }) => [
              styles.emojiTrigger,
              emojiPickerOpen && {
                backgroundColor: accent.soft,
                borderColor: accent.primary,
              },
              { transform: [{ scale: pressed ? 0.94 : 1 }] },
            ]}
          >
            <Text style={styles.emojiTriggerText}>{selectedEmoji}</Text>
          </Pressable>

          <TextInput
            editable={!disabled && !isSending}
            value={customText}
            onChangeText={(val) =>
              setCustomText(val.slice(0, MAX_CUSTOM_STATUS_LENGTH))
            }
            placeholder={
              disabled ? 'Pair first to share a status...' : 'Write whatever you want...'
            }
            placeholderTextColor={cozyColors.textMuted}
            maxLength={MAX_CUSTOM_STATUS_LENGTH}
            returnKeyType="send"
            onSubmitEditing={() => void handleSubmitCustom()}
            style={styles.composerInput}
          />

          <Pressable
            disabled={!canSend}
            onPress={() => void handleSubmitCustom()}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel="Send custom status"
            style={({ pressed }) => [
              styles.sendBtn,
              {
                backgroundColor: canSend
                  ? accent.primary
                  : cozyColors.surfaceMuted,
                transform: [{ scale: pressed && canSend ? 0.95 : 1 }],
              },
            ]}
          >
            <Text
              style={[
                styles.sendBtnText,
                !canSend && styles.sendBtnTextDisabled,
              ]}
            >
              {isSending ? '...' : 'Send'}
            </Text>
          </Pressable>
        </View>

        {customText.length >= 60 && (
          <Text style={styles.charCount}>
            {customText.length}/{MAX_CUSTOM_STATUS_LENGTH}
          </Text>
        )}

        {emojiPickerOpen && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.emojiStrip}
          >
            {CUSTOM_STATUS_EMOJIS.map((emoji) => {
              const chosen = emoji === selectedEmoji;
              return (
                <Pressable
                  key={emoji}
                  onPress={() => {
                    setSelectedEmoji(emoji);
                    setEmojiPickerOpen(false);
                  }}
                  style={[
                    styles.emojiPill,
                    chosen && {
                      backgroundColor: accent.soft,
                      borderColor: accent.primary,
                    },
                  ]}
                >
                  <Text style={styles.emojiOption}>{emoji}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        {/* One-Tap Preset Shortcuts */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsRow}
        >
          {QUICK_STATUS_PRESETS.map((preset) => {
            const isActive = activePresetKey === preset.key;
            return (
              <Pressable
                key={preset.key}
                disabled={disabled}
                onPress={() => onSelectPreset(preset)}
                accessibilityRole="button"
                accessibilityLabel={`Set status ${preset.label}`}
                style={({ pressed }) => [
                  styles.chip,
                  {
                    backgroundColor: isActive ? accent.primary : preset.tint,
                    borderColor: isActive ? accent.deep : cozyColors.border,
                    transform: [{ scale: pressed ? 0.96 : 1 }],
                  },
                ]}
              >
                <Text style={styles.chipEmoji}>{preset.emoji}</Text>
                <Text
                  style={[
                    styles.chipLabel,
                    isActive && styles.chipLabelActive,
                  ]}
                >
                  {preset.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    );
  },
);

QuickStatusRow.displayName = 'QuickStatusRow';

const styles = StyleSheet.create({
  wrapper: {
    gap: 8,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 2,
  },
  sectionLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: cozyColors.text,
  },
  clearBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: cozyRadii.pill,
    backgroundColor: cozyColors.surfaceMuted,
  },
  clearBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: cozyColors.textSecondary,
  },
  activeBanner: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: cozyRadii.sm,
    borderWidth: 1.5,
  },
  activeBannerText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: cozyColors.text,
  },
  composerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: cozyColors.surface,
    borderRadius: cozyRadii.pill,
    borderWidth: 1.5,
    borderColor: cozyColors.borderStrong,
    paddingHorizontal: 6,
    paddingVertical: 5,
    gap: 8,
    ...cozyShadows.soft,
  },
  emojiTrigger: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: cozyColors.canvas,
    borderWidth: 1,
    borderColor: cozyColors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emojiTriggerText: {
    fontSize: 17,
  },
  composerInput: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '600',
    color: cozyColors.text,
    paddingVertical: 6,
    paddingHorizontal: 2,
  },
  sendBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: cozyRadii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: cozyColors.text,
  },
  sendBtnTextDisabled: {
    color: cozyColors.textMuted,
  },
  charCount: {
    fontSize: 11,
    fontWeight: '700',
    color: cozyColors.textMuted,
    textAlign: 'right',
    paddingHorizontal: 6,
  },
  emojiStrip: {
    gap: 6,
    paddingVertical: 2,
    paddingHorizontal: 2,
  },
  emojiPill: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: cozyColors.surface,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emojiOption: {
    fontSize: 17,
  },
  chipsRow: {
    gap: 8,
    paddingVertical: 2,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: cozyRadii.pill,
    borderWidth: 1.5,
    gap: 6,
    ...cozyShadows.soft,
  },
  chipEmoji: {
    fontSize: 14,
  },
  chipLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: cozyColors.text,
  },
  chipLabelActive: {
    color: cozyColors.text,
  },
});
