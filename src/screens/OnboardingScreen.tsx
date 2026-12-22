import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AnimalId, AvatarConfig } from '../types/models';
import {
  ANIMAL_LIST,
  ANIMALS,
  getAnimalMeta,
  PASTEL_AVATAR_COLORS,
} from '../constants/animals';
import {
  cozyColors,
  cozyRadii,
  cozyShadows,
  cozySpacing,
  cozyTypography,
} from '../theme/cozyTheme';
import { AnimalAvatar } from '../components/AnimalAvatar';

export interface OnboardingPermissionsState {
  locationGranted: boolean;
  notificationsGranted: boolean;
  overlayGranted: boolean;
  batteryGranted?: boolean;
}

export interface OnboardingResult {
  displayName: string;
  partnerAvatar: AvatarConfig;
  friendAvatar: AvatarConfig;
}

export interface OnboardingScreenProps {
  initialDisplayName?: string;
  initialPartnerAvatar?: AvatarConfig;
  initialFriendAvatar?: AvatarConfig;
  permissions?: OnboardingPermissionsState;
  onRequestLocationPermission?: () => void | Promise<void>;
  onRequestNotificationPermission?: () => void | Promise<void>;
  onRequestOverlayPermission?: () => void | Promise<void>;
  onRequestBatteryPermission?: () => void | Promise<void>;
  onComplete: (result: OnboardingResult) => void | Promise<void>;
}

type Step = 0 | 1 | 2;

export const OnboardingScreen: React.FC<OnboardingScreenProps> = ({
  initialDisplayName = '',
  initialPartnerAvatar = {
    animal: 'bunny',
    color: ANIMALS.bunny.defaultColor,
  },
  initialFriendAvatar = {
    animal: 'frog',
    color: ANIMALS.frog.defaultColor,
  },
  permissions = {
    locationGranted: false,
    notificationsGranted: false,
    overlayGranted: false,
  },
  onRequestLocationPermission,
  onRequestNotificationPermission,
  onRequestOverlayPermission,
  onRequestBatteryPermission,
  onComplete,
}) => {
  const [step, setStep] = useState<Step>(0);
  const [displayName, setDisplayName] = useState(initialDisplayName);
  const [partnerAvatar, setPartnerAvatar] =
    useState<AvatarConfig>(initialPartnerAvatar);
  const [friendAvatar, setFriendAvatar] = useState<AvatarConfig>(() => {
    if (initialFriendAvatar.animal !== initialPartnerAvatar.animal) {
      return initialFriendAvatar;
    }
    const fallback =
      ANIMAL_LIST.find((a) => a.id !== initialPartnerAvatar.animal)?.id ??
      'shiba';
    return { animal: fallback, color: getAnimalMeta(fallback).defaultColor };
  });
  const [pickingFor, setPickingFor] = useState<'partner' | 'friends'>('partner');
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const avatarsAreDistinct = partnerAvatar.animal !== friendAvatar.animal;

  const handleSelectAnimal = (animalId: AnimalId) => {
    const meta = ANIMALS[animalId];
    if (pickingFor === 'partner') {
      if (animalId === friendAvatar.animal) {
        // Automatically shift friend avatar to keep them unmistakably distinct
        const fallback =
          ANIMAL_LIST.find((a) => a.id !== animalId)?.id ?? 'shiba';
        setPartnerAvatar({ animal: animalId, color: meta.defaultColor });
        setFriendAvatar({
          animal: fallback,
          color: ANIMALS[fallback].defaultColor,
        });
        setDuplicateWarning(
          `Switched your Friend Circle buddy to ${ANIMALS[fallback].name} so both floating avatars stay distinct!`,
        );
        return;
      }
      setDuplicateWarning(null);
      setPartnerAvatar({ animal: animalId, color: meta.defaultColor });
    } else {
      if (animalId === partnerAvatar.animal) {
        setDuplicateWarning(
          `${meta.name} is already your Partner avatar — pick a different animal for your Friend Circle bubble!`,
        );
        return;
      }
      setDuplicateWarning(null);
      setFriendAvatar({ animal: animalId, color: meta.defaultColor });
    }
  };

  const handleSelectColor = (hex: string) => {
    if (pickingFor === 'partner') {
      setPartnerAvatar((prev) => ({ ...prev, color: hex }));
    } else {
      setFriendAvatar((prev) => ({ ...prev, color: hex }));
    }
  };

  const handleFinish = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      await onComplete({
        displayName: displayName.trim() || 'PawPal',
        partnerAvatar,
        friendAvatar,
      });
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Could not finish setup. Check your connection and try again.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const activeConfig =
    pickingFor === 'partner' ? partnerAvatar : friendAvatar;

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}
      >
        {/* Cozy step indicator */}
        <View style={styles.stepHeader}>
          <View style={styles.stepPills}>
            {[0, 1, 2].map((idx) => (
              <View
                key={idx}
                style={[
                  styles.stepDot,
                  idx === step && styles.stepDotActive,
                  idx < step && styles.stepDotDone,
                ]}
              />
            ))}
          </View>
          <Text style={styles.stepCount}>Step {step + 1} of 3</Text>
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {step === 0 && (
            <View style={styles.stepContainer}>
              <View style={styles.heroAvatarDuo}>
                <AnimalAvatar
                  animal={partnerAvatar.animal}
                  color={partnerAvatar.color}
                  groupType="partner"
                  size={84}
                  reaction="tap_happy"
                />
                <AnimalAvatar
                  animal={friendAvatar.animal}
                  color={friendAvatar.color}
                  groupType="circle"
                  size={84}
                  memberCount={4}
                />
              </View>

              <Text style={styles.heroTitle}>Welcome to PawPing 🐾</Text>
              <Text style={styles.heroSubtitle}>
                Keep your favorite people close with adorable floating animal
                avatars, cozy buzzes, and live battery & distance updates.
              </Text>

              <View style={styles.card}>
                <Text style={styles.label}>What should your friends call you?</Text>
                <TextInput
                  value={displayName}
                  onChangeText={setDisplayName}
                  placeholder="e.g. Mochi, Alex, Jamie..."
                  placeholderTextColor={cozyColors.textMuted}
                  maxLength={28}
                  style={styles.nameInput}
                  returnKeyType="done"
                  onSubmitEditing={() => {
                    if (displayName.trim().length > 0) setStep(1);
                  }}
                />
                <Text style={styles.helperText}>
                  Shown under your cute animal pin and in speech bubbles.
                </Text>
              </View>
            </View>
          )}

          {step === 1 && (
            <View style={styles.stepContainer}>
              <Text style={styles.title}>Pick Your Two Animal Avatars</Text>
              <Text style={styles.subtitle}>
                Choose one animal for your Partner bubble and a different one
                for your Friend Circle bubble so you can tell them apart at a
                glance!
              </Text>

              {/* Side-by-side distinct preview cards */}
              <View style={styles.duoPickerRow}>
                <Pressable
                  onPress={() => {
                    setPickingFor('partner');
                    setDuplicateWarning(null);
                  }}
                  style={[
                    styles.slotCard,
                    pickingFor === 'partner' && {
                      borderColor: cozyColors.partner,
                      backgroundColor: cozyColors.partnerSoft,
                    },
                  ]}
                >
                  <AnimalAvatar
                    animal={partnerAvatar.animal}
                    color={partnerAvatar.color}
                    groupType="partner"
                    size={62}
                    interactive={false}
                  />
                  <Text style={styles.slotBadgePartner}>💕 Partner Avatar</Text>
                  <Text style={styles.slotAnimalName}>
                    {getAnimalMeta(partnerAvatar.animal).name}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    setPickingFor('friends');
                    setDuplicateWarning(null);
                  }}
                  style={[
                    styles.slotCard,
                    pickingFor === 'friends' && {
                      borderColor: cozyColors.friends,
                      backgroundColor: cozyColors.friendsSoft,
                    },
                  ]}
                >
                  <AnimalAvatar
                    animal={friendAvatar.animal}
                    color={friendAvatar.color}
                    groupType="circle"
                    size={62}
                    interactive={false}
                  />
                  <Text style={styles.slotBadgeFriends}>✨ Friends Avatar</Text>
                  <Text style={styles.slotAnimalName}>
                    {getAnimalMeta(friendAvatar.animal).name}
                  </Text>
                </Pressable>
              </View>

              {!!duplicateWarning && (
                <View style={styles.warningPill}>
                  <Text style={styles.warningText}>🐾 {duplicateWarning}</Text>
                </View>
              )}

              {/* 10 cute animals grid */}
              <View style={styles.card}>
                <Text style={styles.label}>
                  Editing:{' '}
                  {pickingFor === 'partner'
                    ? 'Partner Mascot'
                    : 'Friend Circle Mascot'}
                </Text>

                <View style={styles.animalGrid}>
                  {ANIMAL_LIST.map((animal) => {
                    const isSelectedHere = activeConfig.animal === animal.id;
                    const isUsedByOther =
                      pickingFor === 'partner'
                        ? friendAvatar.animal === animal.id
                        : partnerAvatar.animal === animal.id;

                    return (
                      <Pressable
                        key={animal.id}
                        onPress={() => handleSelectAnimal(animal.id)}
                        accessibilityRole="button"
                        accessibilityLabel={`Select ${animal.name}`}
                        style={[
                          styles.animalCell,
                          isSelectedHere && {
                            backgroundColor:
                              pickingFor === 'partner'
                                ? cozyColors.partnerSoft
                                : cozyColors.friendsSoft,
                            borderColor:
                              pickingFor === 'partner'
                                ? cozyColors.partner
                                : cozyColors.friends,
                          },
                          isUsedByOther && styles.animalCellOther,
                        ]}
                      >
                        <AnimalAvatar
                          animal={animal.id}
                          color={animal.defaultColor}
                          groupType={
                            pickingFor === 'partner' ? 'partner' : 'circle'
                          }
                          size={48}
                          showRing={isSelectedHere}
                          interactive={false}
                        />
                        <Text style={styles.animalCellName} numberOfLines={1}>
                          {animal.shortName}
                        </Text>
                        {isUsedByOther && (
                          <Text style={styles.usedTag}>
                            {pickingFor === 'partner' ? 'Friends' : 'Partner'}
                          </Text>
                        )}
                      </Pressable>
                    );
                  })}
                </View>

                {/* Pastel background swatch selector */}
                <Text style={[styles.label, { marginTop: 12 }]}>
                  Pastel Backdrop
                </Text>
                <View style={styles.swatchRow}>
                  {PASTEL_AVATAR_COLORS.map((hex) => {
                    const selected = activeConfig.color === hex;
                    return (
                      <Pressable
                        key={hex}
                        onPress={() => handleSelectColor(hex)}
                        style={[
                          styles.swatch,
                          { backgroundColor: hex },
                          selected && styles.swatchSelected,
                        ]}
                      />
                    );
                  })}
                </View>
              </View>
            </View>
          )}

          {step === 2 && (
            <View style={styles.stepContainer}>
              <Text style={styles.title}>Cozy Android Permissions</Text>
              <Text style={styles.subtitle}>
                PawPing only asks for what it needs to keep your floating animal
                avatars alive and responsive — even when the app is closed.
              </Text>

              {/* Location permission */}
              <View style={styles.permCard}>
                <View style={styles.permIconBubble}>
                  <Text style={styles.permIcon}>📍</Text>
                </View>
                <View style={styles.permBody}>
                  <Text style={styles.permTitle}>Location Access</Text>
                  <Text style={styles.permDesc}>
                    Shares live distance, saved place arrival alerts, and ~1 km
                    &ldquo;close by!&rdquo; speech bubbles.
                  </Text>
                </View>
                <Pressable
                  disabled={permissions.locationGranted}
                  onPress={onRequestLocationPermission}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="Allow location access"
                  style={[
                    styles.permBtn,
                    permissions.locationGranted && styles.permBtnGranted,
                  ]}
                >
                  <Text
                    style={[
                      styles.permBtnText,
                      permissions.locationGranted && styles.permBtnTextGranted,
                    ]}
                  >
                    {permissions.locationGranted ? '✓ Done' : 'Allow'}
                  </Text>
                </Pressable>
              </View>

              {/* Notifications permission */}
              <View style={styles.permCard}>
                <View
                  style={[
                    styles.permIconBubble,
                    { backgroundColor: cozyColors.partnerSoft },
                  ]}
                >
                  <Text style={styles.permIcon}>🔔</Text>
                </View>
                <View style={styles.permBody}>
                  <Text style={styles.permTitle}>Notifications & Buzzes</Text>
                  <Text style={styles.permDesc}>
                    Delivers custom heartbeat & SOS vibrations even when your
                    screen is off.
                  </Text>
                </View>
                <Pressable
                  disabled={permissions.notificationsGranted}
                  onPress={onRequestNotificationPermission}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="Allow notification permission"
                  style={[
                    styles.permBtn,
                    permissions.notificationsGranted && styles.permBtnGranted,
                  ]}
                >
                  <Text
                    style={[
                      styles.permBtnText,
                      permissions.notificationsGranted &&
                        styles.permBtnTextGranted,
                    ]}
                  >
                    {permissions.notificationsGranted ? '✓ Done' : 'Allow'}
                  </Text>
                </Pressable>
              </View>

              {/* Overlay permission */}
              <View style={styles.permCard}>
                <View
                  style={[
                    styles.permIconBubble,
                    { backgroundColor: cozyColors.friendsSoft },
                  ]}
                >
                  <Text style={styles.permIcon}>🫧</Text>
                </View>
                <View style={styles.permBody}>
                  <Text style={styles.permTitle}>Display Over Other Apps</Text>
                  <Text style={styles.permDesc}>
                    Lets your Partner & Friend Circle animal avatars float on
                    your home screen. Tap to wiggle, hold to open PawPing!
                  </Text>
                </View>
                <Pressable
                  disabled={permissions.overlayGranted}
                  onPress={onRequestOverlayPermission}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="Enable display over other apps"
                  style={[
                    styles.permBtn,
                    permissions.overlayGranted && styles.permBtnGranted,
                  ]}
                >
                  <Text
                    style={[
                      styles.permBtnText,
                      permissions.overlayGranted && styles.permBtnTextGranted,
                    ]}
                  >
                    {permissions.overlayGranted ? '✓ Done' : 'Enable'}
                  </Text>
                </Pressable>
              </View>

              {/* Unrestricted Battery permission (keeps pet alive after clearing Recent Apps) */}
              {onRequestBatteryPermission && (
                <View style={styles.permCard}>
                  <View
                    style={[
                      styles.permIconBubble,
                      { backgroundColor: '#FFF3D6' },
                    ]}
                  >
                    <Text style={styles.permIcon}>🔋</Text>
                  </View>
                  <View style={styles.permBody}>
                    <Text style={styles.permTitle}>Keep Pet Alive in Background</Text>
                    <Text style={styles.permDesc}>
                      Prevents Android from closing your floating mascot or
                      stopping buzz vibrations when you clear Recent Apps.
                    </Text>
                  </View>
                  <Pressable
                    disabled={Boolean(permissions.batteryGranted)}
                    onPress={onRequestBatteryPermission}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel="Allow unrestricted battery"
                    style={[
                      styles.permBtn,
                      permissions.batteryGranted && styles.permBtnGranted,
                    ]}
                  >
                    <Text
                      style={[
                        styles.permBtnText,
                        permissions.batteryGranted && styles.permBtnTextGranted,
                      ]}
                    >
                      {permissions.batteryGranted ? '✓ Done' : 'Allow'}
                    </Text>
                  </Pressable>
                </View>
              )}

              {!!submitError && (
                <View style={styles.warningPill}>
                  <Text style={styles.warningText}>⚠️ {submitError}</Text>
                </View>
              )}

              <Text style={styles.permFootnote}>
                You can toggle either floating avatar or pause location sharing
                anytime in Settings.
              </Text>
            </View>
          )}
        </ScrollView>

        {/* Bottom navigation bar */}
        <View style={styles.footer}>
          {step > 0 ? (
            <Pressable
              onPress={() => setStep((prev) => (prev - 1) as Step)}
              style={styles.backBtn}
            >
              <Text style={styles.backBtnText}>Back</Text>
            </Pressable>
          ) : (
            <View style={{ width: 8 }} />
          )}

          {step < 2 ? (
            <Pressable
              disabled={
                (step === 0 && displayName.trim().length === 0) ||
                (step === 1 && !avatarsAreDistinct)
              }
              onPress={() => setStep((prev) => (prev + 1) as Step)}
              style={[
                styles.primaryBtn,
                ((step === 0 && displayName.trim().length === 0) ||
                  (step === 1 && !avatarsAreDistinct)) &&
                  styles.primaryBtnDisabled,
              ]}
            >
              <Text style={styles.primaryBtnText}>Continue →</Text>
            </Pressable>
          ) : (
            <Pressable
              disabled={isSubmitting}
              onPress={handleFinish}
              style={styles.primaryBtn}
            >
              <Text style={styles.primaryBtnText}>
                {isSubmitting ? 'Setting up...' : 'Start PawPing 🐾'}
              </Text>
            </Pressable>
          )}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: cozyColors.canvas,
  },
  flex: {
    flex: 1,
  },
  stepHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: cozySpacing.lg,
    paddingTop: cozySpacing.sm,
    paddingBottom: cozySpacing.xs,
  },
  stepPills: {
    flexDirection: 'row',
    gap: 8,
  },
  stepDot: {
    width: 24,
    height: 8,
    borderRadius: 4,
    backgroundColor: cozyColors.border,
  },
  stepDotActive: {
    width: 36,
    backgroundColor: cozyColors.partner,
  },
  stepDotDone: {
    backgroundColor: cozyColors.friends,
  },
  stepCount: {
    ...cozyTypography.caption,
  },
  scrollContent: {
    padding: cozySpacing.lg,
    paddingBottom: 36,
  },
  stepContainer: {
    gap: 16,
  },
  heroAvatarDuo: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 20,
    marginTop: 12,
    marginBottom: 4,
  },
  heroTitle: {
    ...cozyTypography.heroTitle,
    textAlign: 'center',
  },
  heroSubtitle: {
    ...cozyTypography.body,
    color: cozyColors.textSecondary,
    textAlign: 'center',
    paddingHorizontal: 8,
  },
  title: {
    ...cozyTypography.title,
  },
  subtitle: {
    ...cozyTypography.body,
    color: cozyColors.textSecondary,
  },
  card: {
    backgroundColor: cozyColors.surface,
    borderRadius: cozyRadii.card,
    padding: cozySpacing.md,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    gap: 10,
    ...cozyShadows.card,
  },
  label: {
    fontSize: 14,
    fontWeight: '800',
    color: cozyColors.text,
  },
  nameInput: {
    backgroundColor: cozyColors.canvas,
    borderRadius: cozyRadii.md,
    borderWidth: 1.5,
    borderColor: cozyColors.borderStrong,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 16,
    fontWeight: '700',
    color: cozyColors.text,
  },
  helperText: {
    fontSize: 12,
    fontWeight: '600',
    color: cozyColors.textMuted,
  },
  duoPickerRow: {
    flexDirection: 'row',
    gap: 12,
  },
  slotCard: {
    flex: 1,
    backgroundColor: cozyColors.surface,
    borderRadius: cozyRadii.card,
    padding: 14,
    alignItems: 'center',
    borderWidth: 2,
    borderColor: cozyColors.border,
    gap: 6,
    ...cozyShadows.soft,
  },
  slotBadgePartner: {
    fontSize: 11.5,
    fontWeight: '800',
    color: cozyColors.partnerDeep,
  },
  slotBadgeFriends: {
    fontSize: 11.5,
    fontWeight: '800',
    color: cozyColors.friendsDeep,
  },
  slotAnimalName: {
    fontSize: 13.5,
    fontWeight: '800',
    color: cozyColors.text,
  },
  warningPill: {
    backgroundColor: cozyColors.warningSoft,
    borderRadius: cozyRadii.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: cozyColors.warning,
  },
  warningText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#9A570C',
  },
  animalGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'flex-start',
  },
  animalCell: {
    width: '23%',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderRadius: cozyRadii.md,
    backgroundColor: cozyColors.canvas,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    gap: 4,
  },
  animalCellOther: {
    opacity: 0.65,
  },
  animalCellName: {
    fontSize: 11.5,
    fontWeight: '700',
    color: cozyColors.text,
  },
  usedTag: {
    fontSize: 9.5,
    fontWeight: '800',
    color: cozyColors.textSecondary,
    backgroundColor: cozyColors.surfaceMuted,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
  },
  swatchRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  swatch: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    ...cozyShadows.soft,
  },
  swatchSelected: {
    borderColor: cozyColors.text,
    borderWidth: 2.5,
    transform: [{ scale: 1.1 }],
  },
  permCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: cozyColors.surface,
    borderRadius: cozyRadii.card,
    padding: 14,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    gap: 12,
    ...cozyShadows.card,
  },
  permIconBubble: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: cozyColors.butterSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  permIcon: {
    fontSize: 22,
  },
  permBody: {
    flex: 1,
    gap: 3,
  },
  permTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: cozyColors.text,
  },
  permDesc: {
    fontSize: 12.5,
    fontWeight: '500',
    color: cozyColors.textSecondary,
    lineHeight: 17,
  },
  permBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: cozyRadii.pill,
    backgroundColor: cozyColors.partner,
  },
  permBtnGranted: {
    backgroundColor: cozyColors.successSoft,
  },
  permBtnText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: cozyColors.text,
  },
  permBtnTextGranted: {
    color: '#2B7D56',
  },
  permFootnote: {
    fontSize: 12,
    fontWeight: '600',
    color: cozyColors.textMuted,
    textAlign: 'center',
    paddingHorizontal: 12,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: cozySpacing.lg,
    paddingVertical: cozySpacing.md,
    borderTopWidth: 1,
    borderTopColor: cozyColors.border,
    backgroundColor: cozyColors.canvas,
    gap: 12,
  },
  backBtn: {
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderRadius: cozyRadii.md,
    backgroundColor: cozyColors.surfaceMuted,
  },
  backBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: cozyColors.textSecondary,
  },
  primaryBtn: {
    flex: 1,
    paddingVertical: 15,
    borderRadius: cozyRadii.md,
    backgroundColor: cozyColors.partner,
    alignItems: 'center',
    ...cozyShadows.soft,
  },
  primaryBtnDisabled: {
    backgroundColor: cozyColors.surfaceMuted,
    opacity: 0.7,
  },
  primaryBtnText: {
    fontSize: 16,
    fontWeight: '800',
    color: cozyColors.text,
  },
});
