import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  LayoutChangeEvent,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { GroupType, SavedPlace } from '../types/models';
import { getAnimalMeta } from '../constants/animals';
import {
  PLACE_ICONS,
  PlacePreset,
  SAVED_PLACE_PRESETS,
} from '../constants/presets';
import {
  cozyColors,
  cozyRadii,
  cozyShadows,
  cozySpacing,
  cozyTypography,
} from '../theme/cozyTheme';
import type { CircleSummaryItem } from './DashboardScreen';

export interface NewPlacePayload {
  name: string;
  icon: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  alertsEnabled: boolean;
  groupType: GroupType;
  groupId?: string;
}

export interface PlacesScreenProps {
  places: SavedPlace[];
  hasPartner?: boolean;
  partnerGroupId?: string | null;
  circles?: CircleSummaryItem[];
  selectedCircleId?: string | null;
  currentLocation?: { lat: number; lng: number } | null;
  defaultGroupType?: GroupType;
  onAddPlace: (place: NewPlacePayload) => void | Promise<void>;
  onTogglePlaceAlerts: (
    placeId: string,
    alertsEnabled: boolean,
  ) => void | Promise<void>;
  onDeletePlace?: (placeId: string) => void | Promise<void>;
}

const MIN_RADIUS = 50;
const MAX_RADIUS = 500;
const RADIUS_STEP = 25;

interface RadiusSliderProps {
  value: number;
  onChange: (radius: number) => void;
}

const CozyRadiusSlider: React.FC<RadiusSliderProps> = ({ value, onChange }) => {
  const trackWidthRef = useRef(240);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const clampAndSnap = (raw: number) => {
    const clamped = Math.max(MIN_RADIUS, Math.min(MAX_RADIUS, raw));
    return Math.round(clamped / 10) * 10;
  };

  const updateFromX = (x: number) => {
    const ratio = Math.max(0, Math.min(1, x / Math.max(1, trackWidthRef.current)));
    const next = MIN_RADIUS + ratio * (MAX_RADIUS - MIN_RADIUS);
    onChangeRef.current(clampAndSnap(next));
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (evt) => {
        updateFromX(evt.nativeEvent.locationX);
      },
      onPanResponderMove: (evt) => {
        updateFromX(evt.nativeEvent.locationX);
      },
    }),
  ).current;

  const handleLayout = (evt: LayoutChangeEvent) => {
    trackWidthRef.current = evt.nativeEvent.layout.width;
  };

  const pct = ((value - MIN_RADIUS) / (MAX_RADIUS - MIN_RADIUS)) * 100;

  return (
    <View style={styles.sliderWrap}>
      <View style={styles.sliderHeader}>
        <Text style={styles.sliderLabel}>Alert Radius</Text>
        <View style={styles.sliderValuePill}>
          <Text style={styles.sliderValueText}>{value} m</Text>
        </View>
      </View>

      <View style={styles.sliderControlsRow}>
        <Pressable
          onPress={() => onChange(Math.max(MIN_RADIUS, value - RADIUS_STEP))}
          style={styles.stepBtn}
        >
          <Text style={styles.stepBtnText}>−</Text>
        </Pressable>

        <View
          onLayout={handleLayout}
          {...panResponder.panHandlers}
          style={styles.sliderTrackHitbox}
        >
          <View pointerEvents="none" style={styles.sliderTrack}>
            <View style={[styles.sliderFill, { width: `${pct}%` }]} />
          </View>
          <View
            pointerEvents="none"
            style={[styles.sliderThumb, { left: `${pct}%` }]}
          />
        </View>

        <Pressable
          onPress={() => onChange(Math.min(MAX_RADIUS, value + RADIUS_STEP))}
          style={styles.stepBtn}
        >
          <Text style={styles.stepBtnText}>+</Text>
        </Pressable>
      </View>

      <View style={styles.sliderBoundsRow}>
        <Text style={styles.sliderBoundText}>{MIN_RADIUS} m (Tight)</Text>
        <Text style={styles.sliderBoundText}>{MAX_RADIUS} m (Wide)</Text>
      </View>
    </View>
  );
};

export const PlacesScreen: React.FC<PlacesScreenProps> = ({
  places,
  hasPartner = true,
  partnerGroupId = null,
  circles = [],
  selectedCircleId = null,
  currentLocation = null,
  defaultGroupType = 'partner',
  onAddPlace,
  onTogglePlaceAlerts,
  onDeletePlace,
}) => {
  const [modalVisible, setModalVisible] = useState(false);
  const [placeName, setPlaceName] = useState('');
  const [placeIcon, setPlaceIcon] = useState('🏡');
  const [radiusMeters, setRadiusMeters] = useState(150);
  const [alertsEnabled, setAlertsEnabled] = useState(true);
  const [groupType, setGroupType] = useState<GroupType>(
    hasPartner ? defaultGroupType : circles.length > 0 ? 'circle' : defaultGroupType,
  );
  const [targetCircleId, setTargetCircleId] = useState<string | null>(
    selectedCircleId ?? circles[0]?.id ?? null,
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (
      targetCircleId &&
      circles.some((c) => c.id === targetCircleId)
    ) {
      return;
    }
    setTargetCircleId(selectedCircleId ?? circles[0]?.id ?? null);
  }, [circles, selectedCircleId, targetCircleId]);

  const openModalWithPreset = (preset?: PlacePreset) => {
    if (preset) {
      setPlaceName(preset.name);
      setPlaceIcon(preset.icon);
      setRadiusMeters(preset.defaultRadiusMeters);
    } else {
      setPlaceName('');
      setPlaceIcon('☕');
      setRadiusMeters(150);
    }
    if (!hasPartner && circles.length > 0) {
      setGroupType('circle');
    } else if (hasPartner && circles.length === 0) {
      setGroupType('partner');
    }
    setAlertsEnabled(true);
    setSaveError(null);
    setModalVisible(true);
  };

  const resolvedGroupId =
    groupType === 'partner'
      ? partnerGroupId ?? undefined
      : targetCircleId ?? circles[0]?.id ?? undefined;
  const hasAnySpace = hasPartner || circles.length > 0;
  const canSavePlace =
    !saving &&
    placeName.trim().length > 0 &&
    Boolean(currentLocation) &&
    hasAnySpace &&
    (groupType === 'partner' ? hasPartner : circles.length > 0);

  const handleSavePlace = async () => {
    const trimmed = placeName.trim();
    if (!trimmed || !currentLocation || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      await onAddPlace({
        name: trimmed,
        icon: placeIcon,
        lat: currentLocation.lat,
        lng: currentLocation.lng,
        radiusMeters,
        alertsEnabled,
        groupType,
        groupId: resolvedGroupId,
      });
      setModalVisible(false);
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Could not save place right now.',
      );
    } finally {
      setSaving(false);
    }
  };

  const getSpaceBadgeLabel = (place: SavedPlace): string | null => {
    if (partnerGroupId && place.groupId === partnerGroupId) {
      return '💕 Partner';
    }
    const circle = circles.find((c) => c.id === place.groupId);
    if (circle) {
      return `${getAnimalMeta(circle.animal).emoji} ${circle.name}`;
    }
    return null;
  };

  const confirmDelete = (place: SavedPlace) => {
    if (!onDeletePlace) return;
    Alert.alert(
      `Remove ${place.name}?`,
      'Arrival and departure alerts for this place will stop.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => void onDeletePlace(place.id),
        },
      ],
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.headerRow}>
          <View style={styles.flex}>
            <Text style={styles.title}>Saved Places 🏡</Text>
            <Text style={styles.subtitle}>
              Get gentle arrival & departure alerts for cozy spots.
            </Text>
          </View>
          <Pressable
            onPress={() => openModalWithPreset()}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel="Add saved place"
            style={styles.addBtn}
          >
            <Text style={styles.addBtnText}>+ Add</Text>
          </Pressable>
        </View>

        {/* Quick Preset Chips (Home, Work, School) */}
        <View style={styles.presetCard}>
          <Text style={styles.presetTitle}>✨ Quick Presets</Text>
          <View style={styles.presetRow}>
            {SAVED_PLACE_PRESETS.map((preset) => (
              <Pressable
                key={preset.key}
                onPress={() => openModalWithPreset(preset)}
                style={({ pressed }) => [
                  styles.presetChip,
                  { transform: [{ scale: pressed ? 0.96 : 1 }] },
                ]}
              >
                <Text style={styles.presetEmoji}>{preset.icon}</Text>
                <Text style={styles.presetLabel}>{preset.name}</Text>
                <Text style={styles.presetRadius}>
                  {preset.defaultRadiusMeters}m
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {/* Saved Places List */}
        {places.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyEmoji}>🗺️🌸</Text>
            <Text style={styles.emptyTitle}>No saved places yet</Text>
            <Text style={styles.emptySub}>
              Tap Home, Work, School, or + Add to create your first geofenced
              place using your current location.
            </Text>
          </View>
        ) : (
          <View style={styles.list}>
            {places.map((place) => {
              const spaceLabel = getSpaceBadgeLabel(place);
              return (
              <View key={place.id} style={styles.placeCard}>
                <View style={styles.placeIconBubble}>
                  <Text style={styles.placeIcon}>{place.icon || '📍'}</Text>
                </View>

                <View style={styles.placeBody}>
                  <Text style={styles.placeName}>{place.name}</Text>
                  <View style={styles.placeMetaRow}>
                    {spaceLabel && (
                      <View style={styles.spaceBadge}>
                        <Text style={styles.spaceBadgeText} numberOfLines={1}>
                          {spaceLabel}
                        </Text>
                      </View>
                    )}
                    <View style={styles.radiusBadge}>
                      <Text style={styles.radiusBadgeText}>
                        ◎ {place.radiusMeters} m
                      </Text>
                    </View>
                    <Text style={styles.placeAlertStatus}>
                      {place.alertsEnabled
                        ? 'Arrive/leave alerts on'
                        : 'Alerts paused'}
                    </Text>
                  </View>
                </View>

                <View style={styles.placeRightCol}>
                  <Switch
                    value={place.alertsEnabled}
                    onValueChange={(val) =>
                      void onTogglePlaceAlerts(place.id, val)
                    }
                    trackColor={{
                      false: cozyColors.borderStrong,
                      true: cozyColors.friends,
                    }}
                    thumbColor="#FFFFFF"
                  />
                  {onDeletePlace && (
                    <Pressable
                      onPress={() => confirmDelete(place)}
                      hitSlop={6}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${place.name}`}
                      style={styles.deleteBtn}
                    >
                      <Text style={styles.deleteBtnText}>Remove</Text>
                    </Pressable>
                  )}
                </View>
              </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* Add Custom Place Modal */}
      <Modal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalOverlay}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setModalVisible(false)}
          />
          <View style={styles.modalCard}>
            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.modalScrollContent}
            >
              <Text style={styles.modalTitle}>📍 Add Saved Place</Text>
              {currentLocation ? (
                <Text style={styles.modalSub}>
                  Pinned to your current GPS ({currentLocation.lat.toFixed(4)},{' '}
                  {currentLocation.lng.toFixed(4)})
                </Text>
              ) : (
                <View style={styles.gpsWarnBanner}>
                  <Text style={styles.gpsWarnText}>
                    ⚠️ Waiting for your GPS location before pinning a place…
                  </Text>
                </View>
              )}

              {/* Space selector (Partner vs Friend Circle) */}
              <View style={styles.groupRow}>
                <Pressable
                  disabled={!hasPartner}
                  onPress={() => setGroupType('partner')}
                  style={[
                    styles.groupPill,
                    groupType === 'partner' &&
                      hasPartner && {
                        backgroundColor: cozyColors.partnerSoft,
                        borderColor: cozyColors.partner,
                      },
                    !hasPartner && { opacity: 0.45 },
                  ]}
                >
                  <Text style={styles.groupPillText}>💕 Partner</Text>
                </Pressable>
                <Pressable
                  disabled={circles.length === 0}
                  onPress={() => setGroupType('circle')}
                  style={[
                    styles.groupPill,
                    groupType === 'circle' &&
                      circles.length > 0 && {
                        backgroundColor: cozyColors.friendsSoft,
                        borderColor: cozyColors.friends,
                      },
                    circles.length === 0 && { opacity: 0.45 },
                  ]}
                >
                  <Text style={styles.groupPillText}>✨ Friend Circle</Text>
                </Pressable>
              </View>

              {groupType === 'circle' && circles.length > 1 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.circlePickerRow}
                >
                  {circles.map((c) => {
                    const active = c.id === (targetCircleId ?? circles[0]?.id);
                    return (
                      <Pressable
                        key={c.id}
                        onPress={() => setTargetCircleId(c.id)}
                        style={[
                          styles.circlePickerChip,
                          active && styles.circlePickerChipActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.circlePickerText,
                            active && styles.circlePickerTextActive,
                          ]}
                          numberOfLines={1}
                        >
                          {getAnimalMeta(c.animal).emoji} {c.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              )}

              {!hasAnySpace && (
                <View style={styles.gpsWarnBanner}>
                  <Text style={styles.gpsWarnText}>
                    Pair with your partner or join a Friend Circle first to save places.
                  </Text>
                </View>
              )}

              {/* Icon selector */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.iconRow}
              >
                {PLACE_ICONS.map((icon) => (
                  <Pressable
                    key={icon}
                    onPress={() => setPlaceIcon(icon)}
                    style={[
                      styles.iconOption,
                      placeIcon === icon && styles.iconOptionActive,
                    ]}
                  >
                    <Text style={styles.iconOptionText}>{icon}</Text>
                  </Pressable>
                ))}
              </ScrollView>

              <TextInput
                value={placeName}
                onChangeText={setPlaceName}
                placeholder="Place name (e.g. Cozy Cafe, Home)"
                placeholderTextColor={cozyColors.textMuted}
                maxLength={32}
                style={styles.nameInput}
              />

              {/* Radius Slider 50m - 500m */}
              <CozyRadiusSlider
                value={radiusMeters}
                onChange={setRadiusMeters}
              />

              {/* Per-place alert toggle */}
              <View style={styles.alertToggleRow}>
                <View style={styles.flex}>
                  <Text style={styles.alertToggleTitle}>
                    Arrival & Departure Alerts
                  </Text>
                  <Text style={styles.alertToggleSub}>
                    Show speech bubble & push alert when someone enters/leaves
                  </Text>
                </View>
                <Switch
                  value={alertsEnabled}
                  onValueChange={setAlertsEnabled}
                  trackColor={{
                    false: cozyColors.borderStrong,
                    true: cozyColors.partner,
                  }}
                  thumbColor="#FFFFFF"
                />
              </View>

              {!!saveError && (
                <View style={styles.gpsWarnBanner}>
                  <Text style={styles.gpsWarnText}>⚠️ {saveError}</Text>
                </View>
              )}

              <View style={styles.modalActions}>
                <Pressable
                  onPress={() => setModalVisible(false)}
                  style={styles.cancelBtn}
                >
                  <Text style={styles.cancelBtnText}>Cancel</Text>
                </Pressable>
                <Pressable
                  disabled={!canSavePlace}
                  onPress={() => void handleSavePlace()}
                  style={[
                    styles.saveBtn,
                    !canSavePlace && {
                      backgroundColor: cozyColors.surfaceMuted,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.saveBtnText,
                      !canSavePlace && {
                        color: cozyColors.textMuted,
                      },
                    ]}
                  >
                    {saving ? 'Saving…' : 'Save Place'}
                  </Text>
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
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
  scrollContent: {
    padding: cozySpacing.md,
    paddingBottom: 32,
    gap: 16,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  title: {
    ...cozyTypography.title,
  },
  subtitle: {
    fontSize: 12.5,
    fontWeight: '600',
    color: cozyColors.textSecondary,
    marginTop: 2,
  },
  addBtn: {
    backgroundColor: cozyColors.partner,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: cozyRadii.pill,
    ...cozyShadows.soft,
  },
  addBtnText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: cozyColors.text,
  },
  presetCard: {
    backgroundColor: cozyColors.surface,
    borderRadius: cozyRadii.card,
    padding: cozySpacing.md,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    gap: 10,
    ...cozyShadows.card,
  },
  presetTitle: {
    fontSize: 14.5,
    fontWeight: '800',
    color: cozyColors.text,
  },
  presetRow: {
    flexDirection: 'row',
    gap: 10,
  },
  presetChip: {
    flex: 1,
    backgroundColor: cozyColors.canvas,
    borderRadius: cozyRadii.md,
    paddingVertical: 12,
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    gap: 3,
  },
  presetEmoji: {
    fontSize: 22,
  },
  presetLabel: {
    fontSize: 13,
    fontWeight: '800',
    color: cozyColors.text,
  },
  presetRadius: {
    fontSize: 11,
    fontWeight: '700',
    color: cozyColors.textMuted,
  },
  emptyCard: {
    backgroundColor: cozyColors.surface,
    borderRadius: cozyRadii.card,
    padding: cozySpacing.lg,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    alignItems: 'center',
    gap: 8,
    ...cozyShadows.card,
  },
  emptyEmoji: {
    fontSize: 32,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: cozyColors.text,
  },
  emptySub: {
    fontSize: 13,
    fontWeight: '500',
    color: cozyColors.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
  },
  list: {
    gap: 12,
  },
  placeCard: {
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
  placeIconBubble: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: cozyColors.butterSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  placeIcon: {
    fontSize: 22,
  },
  placeBody: {
    flex: 1,
    gap: 5,
  },
  placeName: {
    fontSize: 16,
    fontWeight: '800',
    color: cozyColors.text,
  },
  placeMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  radiusBadge: {
    backgroundColor: cozyColors.friendsSkySoft,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: cozyRadii.pill,
  },
  spaceBadge: {
    backgroundColor: cozyColors.partnerSoft,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: cozyRadii.pill,
    maxWidth: 130,
  },
  spaceBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: cozyColors.text,
  },
  radiusBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#346EA8',
  },
  placeAlertStatus: {
    fontSize: 11.5,
    fontWeight: '600',
    color: cozyColors.textMuted,
  },
  placeRightCol: {
    alignItems: 'flex-end',
    gap: 4,
  },
  deleteBtn: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  deleteBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: cozyColors.dangerDeep,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: cozyColors.scrim,
    justifyContent: 'center',
    padding: cozySpacing.md,
  },
  modalCard: {
    backgroundColor: cozyColors.surface,
    borderRadius: cozyRadii.card,
    padding: cozySpacing.lg,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    maxHeight: '88%',
    ...cozyShadows.floating,
  },
  modalScrollContent: {
    gap: 12,
  },
  gpsWarnBanner: {
    backgroundColor: cozyColors.warningSoft,
    borderRadius: cozyRadii.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: cozyColors.warning,
  },
  gpsWarnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#9A570C',
  },
  circlePickerRow: {
    gap: 6,
    paddingVertical: 2,
  },
  circlePickerChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: cozyRadii.pill,
    backgroundColor: cozyColors.canvas,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
  },
  circlePickerChipActive: {
    backgroundColor: cozyColors.friendsSoft,
    borderColor: cozyColors.friends,
  },
  circlePickerText: {
    fontSize: 12,
    fontWeight: '700',
    color: cozyColors.textSecondary,
    maxWidth: 130,
  },
  circlePickerTextActive: {
    color: cozyColors.friendsDeep,
    fontWeight: '800',
  },
  modalTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: cozyColors.text,
  },
  modalSub: {
    fontSize: 12,
    fontWeight: '600',
    color: cozyColors.textSecondary,
    marginTop: -6,
  },
  groupRow: {
    flexDirection: 'row',
    gap: 8,
  },
  groupPill: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: cozyRadii.pill,
    backgroundColor: cozyColors.canvas,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    alignItems: 'center',
  },
  groupPillText: {
    fontSize: 13,
    fontWeight: '800',
    color: cozyColors.text,
  },
  iconRow: {
    gap: 8,
    paddingVertical: 2,
  },
  iconOption: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: cozyColors.canvas,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconOptionActive: {
    backgroundColor: cozyColors.butterSoft,
    borderColor: cozyColors.warning,
  },
  iconOptionText: {
    fontSize: 19,
  },
  nameInput: {
    backgroundColor: cozyColors.canvas,
    borderRadius: cozyRadii.md,
    borderWidth: 1.5,
    borderColor: cozyColors.borderStrong,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    fontWeight: '700',
    color: cozyColors.text,
  },
  sliderWrap: {
    gap: 8,
    backgroundColor: cozyColors.canvas,
    padding: 12,
    borderRadius: cozyRadii.md,
    borderWidth: 1,
    borderColor: cozyColors.border,
  },
  sliderHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sliderLabel: {
    fontSize: 13.5,
    fontWeight: '800',
    color: cozyColors.text,
  },
  sliderValuePill: {
    backgroundColor: cozyColors.partnerSoft,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: cozyRadii.pill,
  },
  sliderValueText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: cozyColors.partnerDeep,
  },
  sliderControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  stepBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: cozyColors.surface,
    borderWidth: 1.5,
    borderColor: cozyColors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnText: {
    fontSize: 16,
    fontWeight: '800',
    color: cozyColors.text,
  },
  sliderTrackHitbox: {
    flex: 1,
    height: 28,
    justifyContent: 'center',
  },
  sliderTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: cozyColors.border,
    overflow: 'hidden',
  },
  sliderFill: {
    height: '100%',
    backgroundColor: cozyColors.partner,
    borderRadius: 4,
  },
  sliderThumb: {
    position: 'absolute',
    marginLeft: -10,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: cozyColors.surface,
    borderWidth: 3,
    borderColor: cozyColors.partnerDeep,
    ...cozyShadows.soft,
  },
  sliderBoundsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  sliderBoundText: {
    fontSize: 11,
    fontWeight: '600',
    color: cozyColors.textMuted,
  },
  alertToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  alertToggleTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: cozyColors.text,
  },
  alertToggleSub: {
    fontSize: 11.5,
    fontWeight: '500',
    color: cozyColors.textSecondary,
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
    backgroundColor: cozyColors.partner,
    alignItems: 'center',
  },
  saveBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: cozyColors.text,
  },
});
