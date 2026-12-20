import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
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
  cozySpacing,
  getGroupAccent,
} from '../theme/cozyTheme';

export interface QuickStatusRowProps {
  activePresetKey?: string | null;
  activeMessage?: string | null;
  activeEmoji?: string | null;
  groupType?: GroupType;
  onSelectPreset: (preset: QuickStatusPreset) => void;
  onSendCustomStatus: (message: string, emoji: string) => void;
  onClearStatus?: () => void;
}

export const QuickStatusRow: React.FC<QuickStatusRowProps> = ({
  activePresetKey = null,
  activeMessage = null,
  activeEmoji = null,
  groupType = 'partner',
  onSelectPreset,
  onSendCustomStatus,
  onClearStatus,
}) => {
  const accent = getGroupAccent(groupType);
  const [modalVisible, setModalVisible] = useState(false);
  const [customText, setCustomText] = useState('');
  const [selectedEmoji, setSelectedEmoji] = useState(CUSTOM_STATUS_EMOJIS[0]);

  const handleOpenModal = () => {
    setCustomText(activePresetKey ? '' : activeMessage ?? '');
    setSelectedEmoji(activeEmoji ?? CUSTOM_STATUS_EMOJIS[0]);
    setModalVisible(true);
  };

  const handleSubmitCustom = () => {
    const trimmed = customText.trim().slice(0, MAX_CUSTOM_STATUS_LENGTH);
    if (!trimmed) return;
    onSendCustomStatus(trimmed, selectedEmoji);
    setModalVisible(false);
    setCustomText('');
  };

  return (
    <View style={styles.wrapper}>
      <View style={styles.headerRow}>
        <Text style={styles.sectionLabel}>💬 Quick Status</Text>
        {!!activeMessage && onClearStatus && (
          <Pressable onPress={onClearStatus} style={styles.clearBtn}>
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
              onPress={() => onSelectPreset(preset)}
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

        <Pressable
          onPress={handleOpenModal}
          style={({ pressed }) => [
            styles.chip,
            styles.customChip,
            { transform: [{ scale: pressed ? 0.96 : 1 }] },
          ]}
        >
          <Text style={styles.chipEmoji}>✏️</Text>
          <Text style={styles.chipLabel}>+ Custom</Text>
        </Pressable>
      </ScrollView>

      {/* Custom Status Modal */}
      <Modal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalOverlay}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setModalVisible(false)}
          />
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>✨ Custom Status</Text>
            <Text style={styles.modalSubtitle}>
              Pops up as a cute speech bubble for your{' '}
              {groupType === 'partner' ? 'partner' : 'friend circle'}.
            </Text>

            {/* Emoji picker row */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.emojiRow}
            >
              {CUSTOM_STATUS_EMOJIS.map((emoji) => {
                const chosen = emoji === selectedEmoji;
                return (
                  <Pressable
                    key={emoji}
                    onPress={() => setSelectedEmoji(emoji)}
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

            {/* Status text input */}
            <View style={styles.inputBox}>
              <Text style={styles.inputEmojiPreview}>{selectedEmoji}</Text>
              <TextInput
                value={customText}
                onChangeText={(val) =>
                  setCustomText(val.slice(0, MAX_CUSTOM_STATUS_LENGTH))
                }
                placeholder="Grabbing iced matcha, want one?"
                placeholderTextColor={cozyColors.textMuted}
                maxLength={MAX_CUSTOM_STATUS_LENGTH}
                multiline
                style={styles.textInput}
                autoFocus
              />
            </View>

            <Text style={styles.charCounter}>
              {customText.length} / {MAX_CUSTOM_STATUS_LENGTH}
            </Text>

            <View style={styles.modalActions}>
              <Pressable
                onPress={() => setModalVisible(false)}
                style={styles.cancelBtn}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </Pressable>
              <Pressable
                disabled={customText.trim().length === 0}
                onPress={handleSubmitCustom}
                style={[
                  styles.saveBtn,
                  {
                    backgroundColor:
                      customText.trim().length > 0
                        ? accent.primary
                        : cozyColors.surfaceMuted,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.saveBtnText,
                    customText.trim().length === 0 && {
                      color: cozyColors.textMuted,
                    },
                  ]}
                >
                  Share Status
                </Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
};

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
  customChip: {
    backgroundColor: cozyColors.surface,
    borderStyle: 'dashed',
    borderColor: cozyColors.borderStrong,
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
  modalOverlay: {
    flex: 1,
    backgroundColor: cozyColors.scrim,
    justifyContent: 'center',
    padding: cozySpacing.lg,
  },
  modalCard: {
    backgroundColor: cozyColors.surface,
    borderRadius: cozyRadii.card,
    padding: cozySpacing.lg,
    gap: 12,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    ...cozyShadows.floating,
  },
  modalTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: cozyColors.text,
  },
  modalSubtitle: {
    fontSize: 13,
    fontWeight: '500',
    color: cozyColors.textSecondary,
  },
  emojiRow: {
    gap: 8,
    paddingVertical: 4,
  },
  emojiPill: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: cozyColors.canvas,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emojiOption: {
    fontSize: 19,
  },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: cozyColors.canvas,
    borderRadius: cozyRadii.md,
    borderWidth: 1.5,
    borderColor: cozyColors.borderStrong,
    padding: 12,
    gap: 8,
    minHeight: 84,
  },
  inputEmojiPreview: {
    fontSize: 20,
    marginTop: 2,
  },
  textInput: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: '600',
    color: cozyColors.text,
    padding: 0,
    textAlignVertical: 'top',
  },
  charCounter: {
    fontSize: 11.5,
    fontWeight: '700',
    color: cozyColors.textMuted,
    textAlign: 'right',
    marginTop: -6,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: cozyRadii.md,
    backgroundColor: cozyColors.surfaceMuted,
    alignItems: 'center',
  },
  cancelBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: cozyColors.textSecondary,
  },
  saveBtn: {
    flex: 1.4,
    paddingVertical: 12,
    borderRadius: cozyRadii.md,
    alignItems: 'center',
  },
  saveBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: cozyColors.text,
  },
});
