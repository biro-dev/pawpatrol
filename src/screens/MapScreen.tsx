import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import {
  Camera,
  CameraRef,
  MapView,
  MarkerView,
} from '@maplibre/maplibre-react-native';
import {
  DistanceUnit,
  GroupType,
  LocationSnapshot,
  SavedPlace,
  UserProfile,
} from '../types/models';
import {
  cozyColors,
  cozyRadii,
  cozyShadows,
  cozySpacing,
} from '../theme/cozyTheme';
import { getBatteryPillColors, PartnerPin } from '../components/PartnerPin';
import { getActivityMeta } from '../utils/movement';
import { DashboardPerson } from './DashboardScreen';

export type MapFilter = 'all' | 'partner' | 'friends';

export interface MapScreenProps {
  profile: UserProfile;
  myLocation?: LocationSnapshot | null;
  partner?: DashboardPerson | null;
  friends: DashboardPerson[];
  savedPlaces?: SavedPlace[];
  partnerGroupId?: string | null;
  circleGroupId?: string | null;
  focusUserId?: string | null;
  onClearFocusUser?: () => void;
  styleUrl?: string;
  onOpenDirections?: (lat: number, lng: number, label: string) => void;
  onQuickBuzz?: (groupType: GroupType, userId: string) => void;
  onHoldOpenDashboard?: (tab: 'partner' | 'friends') => void;
}

const DEFAULT_STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';
const FALLBACK_COORDINATE: [number, number] = [-122.4194, 37.7749]; // [lng, lat]

function formatDistanceCompact(
  meters: number | null | undefined,
  unit: DistanceUnit,
): string {
  if (typeof meters !== 'number' || !Number.isFinite(meters)) return '--';
  if (unit === 'mi') {
    const yd = meters * 1.09361;
    return yd < 500 ? `${Math.round(yd)} yd` : `${(meters / 1609.344).toFixed(1)} mi`;
  }
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
}

export const MapScreen: React.FC<MapScreenProps> = ({
  profile,
  myLocation = null,
  partner = null,
  friends,
  savedPlaces = [],
  partnerGroupId = null,
  circleGroupId = null,
  focusUserId = null,
  onClearFocusUser,
  styleUrl,
  onOpenDirections,
  onQuickBuzz,
  onHoldOpenDashboard,
}) => {
  const insets = useSafeAreaInsets();
  const cameraRef = useRef<CameraRef>(null);
  const hasAutoCenteredRef = useRef(false);
  const lastFocusedIdRef = useRef<string | null>(null);
  const [filter, setFilter] = useState<MapFilter>('all');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(
    focusUserId,
  );
  const [sheetExpanded, setSheetExpanded] = useState(true);

  const resolvedStyleUrl =
    styleUrl ||
    process.env.EXPO_PUBLIC_MAPLIBRE_STYLE_URL ||
    DEFAULT_STYLE_URL;

  const visiblePeople = useMemo(() => {
    const list: Array<{ person: DashboardPerson; groupType: GroupType }> = [];
    const seen = new Set<string>();
    if ((filter === 'all' || filter === 'partner') && partner) {
      list.push({ person: partner, groupType: 'partner' });
      seen.add(partner.userId);
    }
    if (filter === 'all' || filter === 'friends') {
      friends.forEach((f) => {
        if (filter === 'all' && seen.has(f.userId)) return;
        list.push({ person: f, groupType: 'circle' });
      });
    }
    return list;
  }, [filter, partner, friends]);

  const visiblePlaces = useMemo(() => {
    if (filter === 'partner' && partnerGroupId) {
      return savedPlaces.filter((p) => p.groupId === partnerGroupId);
    }
    if (filter === 'friends' && circleGroupId) {
      return savedPlaces.filter((p) => p.groupId === circleGroupId);
    }
    return savedPlaces;
  }, [savedPlaces, filter, partnerGroupId, circleGroupId]);

  const initialCenter = useMemo<[number, number]>(() => {
    if (myLocation) return [myLocation.lng, myLocation.lat];
    if (partner?.location) return [partner.location.lng, partner.location.lat];
    if (friends[0]?.location) {
      return [friends[0].location.lng, friends[0].location.lat];
    }
    return FALLBACK_COORDINATE;
  }, [myLocation, partner, friends]);

  const flyToCoord = (lng: number, lat: number, zoom = 14.5) => {
    cameraRef.current?.setCamera({
      centerCoordinate: [lng, lat],
      zoomLevel: zoom,
      animationDuration: 650,
      animationMode: 'flyTo',
    });
  };

  const fitCoords = (coords: Array<[number, number]>) => {
    if (coords.length === 0) return;
    if (coords.length === 1) {
      flyToCoord(coords[0][0], coords[0][1], 14.5);
      return;
    }

    let minLng = coords[0][0];
    let maxLng = coords[0][0];
    let minLat = coords[0][1];
    let maxLat = coords[0][1];

    coords.forEach(([lng, lat]) => {
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    });

    const lngPad = Math.max(0.005, (maxLng - minLng) * 0.15);
    const latPad = Math.max(0.005, (maxLat - minLat) * 0.15);

    cameraRef.current?.fitBounds(
      [maxLng + lngPad, maxLat + latPad],
      [minLng - lngPad, minLat - latPad],
      [insets.top + 90, 56, 220, 56],
      700,
    );
  };

  // Bug fix M1: Auto-center once as soon as the first real GPS coordinate arrives
  useEffect(() => {
    if (hasAutoCenteredRef.current) return;
    const coords: Array<[number, number]> = [];
    if (myLocation) coords.push([myLocation.lng, myLocation.lat]);
    if (partner?.location) coords.push([partner.location.lng, partner.location.lat]);
    friends.forEach((f) => {
      if (f.location) coords.push([f.location.lng, f.location.lat]);
    });
    if (coords.length === 0) return;
    hasAutoCenteredRef.current = true;
    fitCoords(coords);
  }, [myLocation, partner?.location, friends]);

  // Bug fix M2: Fly to focusUserId ONCE per navigation request instead of fighting user pan on every GPS tick
  useEffect(() => {
    if (!focusUserId) {
      lastFocusedIdRef.current = null;
      return;
    }
    if (lastFocusedIdRef.current === focusUserId) return;

    const target =
      partner?.userId === focusUserId
        ? partner
        : friends.find((f) => f.userId === focusUserId);
    if (!target) return;

    lastFocusedIdRef.current = focusUserId;
    hasAutoCenteredRef.current = true;
    setSelectedUserId(focusUserId);
    setSheetExpanded(true);

    if (target.location) {
      flyToCoord(target.location.lng, target.location.lat, 15);
    }
    onClearFocusUser?.();
  }, [focusUserId, partner, friends, onClearFocusUser]);

  // Clear selection if current filter hides the selected buddy
  useEffect(() => {
    if (!selectedUserId) return;
    const stillVisible = visiblePeople.some(
      (entry) => entry.person.userId === selectedUserId,
    );
    if (!stillVisible) {
      setSelectedUserId(null);
    }
  }, [selectedUserId, visiblePeople]);

  const handleRecenterMe = () => {
    if (!myLocation) return;
    flyToCoord(myLocation.lng, myLocation.lat, 15);
  };

  const handleRecenterPartner = () => {
    if (!partner?.location) return;
    setSelectedUserId(partner.userId);
    flyToCoord(partner.location.lng, partner.location.lat, 15);
  };

  const handleRecenterFriends = () => {
    const coords: Array<[number, number]> = friends
      .filter((f) => !!f.location)
      .map((f) => [f.location!.lng, f.location!.lat]);
    fitCoords(coords);
  };

  const handleFitAll = () => {
    const coords: Array<[number, number]> = [];
    if (myLocation) coords.push([myLocation.lng, myLocation.lat]);
    visiblePeople.forEach(({ person }) => {
      if (person.location) {
        coords.push([person.location.lng, person.location.lat]);
      }
    });
    fitCoords(coords);
  };

  const selectedEntry =
    visiblePeople.find((entry) => entry.person.userId === selectedUserId) ??
    null;

  const handleDirections = (person: DashboardPerson) => {
    if (!person.location) return;
    if (onOpenDirections) {
      onOpenDirections(
        person.location.lat,
        person.location.lng,
        person.displayName,
      );
      return;
    }
    const url = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
      `${person.location.lat},${person.location.lng}`,
    )}`;
    void Linking.openURL(url);
  };

  return (
    <View style={styles.root}>
      <MapView
        style={styles.map}
        mapStyle={resolvedStyleUrl}
        logoEnabled={false}
        attributionPosition={{ bottom: 16, right: 12 }}
      >
        <Camera
          ref={cameraRef}
          defaultSettings={{
            centerCoordinate: initialCenter,
            zoomLevel: 13.5,
          }}
        />

        {/* Saved Places Markers */}
        {visiblePlaces.map((place) => (
          <MarkerView
            key={`place-${place.id}`}
            coordinate={[place.lng, place.lat]}
            anchor={{ x: 0.5, y: 0.5 }}
          >
            <View style={styles.placeMarker}>
              <Text style={styles.placeMarkerIcon}>{place.icon}</Text>
              <Text style={styles.placeMarkerName} numberOfLines={1}>
                {place.name}
              </Text>
            </View>
          </MarkerView>
        ))}

        {/* Current User ("Me") Pin */}
        {myLocation && (
          <MarkerView
            key="me-pin"
            coordinate={[myLocation.lng, myLocation.lat]}
            anchor={{ x: 0.5, y: 0.85 }}
          >
            <PartnerPin
              name="Me"
              animal={
                filter === 'friends'
                  ? profile.friendAvatar.animal
                  : profile.partnerAvatar.animal
              }
              color={
                filter === 'friends'
                  ? profile.friendAvatar.color
                  : profile.partnerAvatar.color
              }
              groupType={filter === 'friends' ? 'circle' : 'partner'}
              batteryLevel={myLocation.batteryLevel}
              isCharging={myLocation.isCharging}
              movementState={myLocation.movementState}
              onPress={handleRecenterMe}
            />
          </MarkerView>
        )}

        {/* Partner & Friends Pins */}
        {visiblePeople.map(({ person, groupType }) => {
          if (!person.location) return null;
          const isSelected = selectedUserId === person.userId;

          return (
            <MarkerView
              key={`${groupType}-${person.userId}`}
              coordinate={[person.location.lng, person.location.lat]}
              anchor={{ x: 0.5, y: 0.85 }}
            >
              <PartnerPin
                name={person.displayName}
                animal={person.animal}
                color={person.color}
                groupType={groupType}
                batteryLevel={person.location.batteryLevel}
                isCharging={person.location.isCharging}
                movementState={person.location.movementState}
                statusPresetKey={person.status?.presetKey ?? null}
                reaction={person.reaction}
                speechBubble={person.speechBubble}
                moodEmoji={person.status?.emoji ?? null}
                isStale={person.isStale}
                selected={isSelected}
                onPress={() => {
                  setSelectedUserId(person.userId);
                  setSheetExpanded(true);
                  flyToCoord(person.location!.lng, person.location!.lat, 15);
                }}
                onHoldOpenDashboard={
                  onHoldOpenDashboard
                    ? () =>
                        onHoldOpenDashboard(
                          groupType === 'partner' ? 'partner' : 'friends',
                        )
                    : undefined
                }
              />
            </MarkerView>
          );
        })}
      </MapView>

      {/* Top Filter Pills Overlay */}
      <SafeAreaView pointerEvents="box-none" style={styles.topOverlay} edges={['top']}>
        <View style={styles.filterBar}>
          {(
            [
              { key: 'all', label: '🐾 All' },
              { key: 'partner', label: '💕 Partner' },
              { key: 'friends', label: `✨ Friends (${friends.length})` },
            ] as const
          ).map((item) => {
            const active = filter === item.key;
            const activeBg =
              item.key === 'partner'
                ? cozyColors.partnerSoft
                : item.key === 'friends'
                  ? cozyColors.friendsSoft
                  : cozyColors.butterSoft;
            const activeBorder =
              item.key === 'partner'
                ? cozyColors.partner
                : item.key === 'friends'
                  ? cozyColors.friends
                  : cozyColors.warning;

            return (
              <Pressable
                key={item.key}
                onPress={() => setFilter(item.key)}
                style={[
                  styles.filterPill,
                  active && {
                    backgroundColor: activeBg,
                    borderColor: activeBorder,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.filterPillText,
                    active && styles.filterPillTextActive,
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </SafeAreaView>

      {/* Right-Side Recenter Controls — safe below top filter bar */}
      <View style={[styles.recenterCol, { top: insets.top + 66 }]}>
        <Pressable onPress={handleRecenterMe} style={styles.recenterBtn}>
          <Text style={styles.recenterIcon}>📍</Text>
          <Text style={styles.recenterLabel}>Me</Text>
        </Pressable>
        <Pressable
          disabled={!partner?.location}
          onPress={handleRecenterPartner}
          style={[
            styles.recenterBtn,
            !partner?.location && styles.recenterBtnDisabled,
          ]}
        >
          <Text style={styles.recenterIcon}>💕</Text>
          <Text style={styles.recenterLabel}>Partner</Text>
        </Pressable>
        <Pressable
          disabled={friends.every((f) => !f.location)}
          onPress={handleRecenterFriends}
          style={[
            styles.recenterBtn,
            friends.every((f) => !f.location) && styles.recenterBtnDisabled,
          ]}
        >
          <Text style={styles.recenterIcon}>✨</Text>
          <Text style={styles.recenterLabel}>Friends</Text>
        </Pressable>
        <Pressable onPress={handleFitAll} style={styles.recenterBtn}>
          <Text style={styles.recenterIcon}>🗺️</Text>
          <Text style={styles.recenterLabel}>Fit All</Text>
        </Pressable>
      </View>

      {/* Cozy Bottom Sheet */}
      <View style={styles.bottomSheet}>
        <Pressable
          onPress={() => setSheetExpanded((prev) => !prev)}
          style={styles.sheetHandleWrap}
        >
          <View style={styles.sheetHandle} />
        </Pressable>

        {selectedEntry ? (() => {
          const selectedActivity = getActivityMeta(
            selectedEntry.person.location?.movementState,
            {
              isStale: selectedEntry.person.isStale,
              statusPresetKey: selectedEntry.person.status?.presetKey,
              statusEmoji: selectedEntry.person.status?.emoji,
            },
          );
          return (
          <View style={styles.selectedSheetContent}>
            <View style={styles.selectedHeaderRow}>
              <View style={styles.selectedTitleCol}>
                <View style={styles.selectedNameRow}>
                  <Text style={styles.selectedName} numberOfLines={1}>
                    {selectedEntry.person.displayName}
                  </Text>
                  <View
                    style={[
                      styles.sheetActivityPill,
                      {
                        backgroundColor: selectedActivity.bg,
                        borderColor: selectedActivity.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.sheetActivityText,
                        { color: selectedActivity.textColor },
                      ]}
                    >
                      {selectedActivity.icon} {selectedActivity.label}
                    </Text>
                  </View>
                </View>
                <Text style={styles.selectedMeta}>
                  {selectedEntry.groupType === 'partner'
                    ? '💕 Partner'
                    : '✨ Friend Circle'}{' '}
                  •{' '}
                  {formatDistanceCompact(
                    selectedEntry.person.distanceMeters,
                    profile.distanceUnit,
                  )}
                  {selectedEntry.person.etaText
                    ? ` (${selectedEntry.person.etaText})`
                    : ''}
                </Text>
              </View>

              {typeof selectedEntry.person.location?.batteryLevel === 'number' && (
                <View
                  style={[
                    styles.sheetBatteryPill,
                    {
                      backgroundColor: getBatteryPillColors(
                        selectedEntry.person.location.batteryLevel,
                        selectedEntry.person.location.isCharging,
                      ).bg,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.sheetBatteryText,
                      {
                        color: getBatteryPillColors(
                          selectedEntry.person.location.batteryLevel,
                          selectedEntry.person.location.isCharging,
                        ).text,
                      },
                    ]}
                  >
                    {selectedEntry.person.location.isCharging ? '⚡ ' : '🔋 '}
                    {Math.round(selectedEntry.person.location.batteryLevel)}%
                  </Text>
                </View>
              )}

              <Pressable
                onPress={() => setSelectedUserId(null)}
                style={styles.closeSelectedBtn}
              >
                <Text style={styles.closeSelectedText}>✕</Text>
              </Pressable>
            </View>

            {sheetExpanded && (
              <View style={styles.sheetActionsRow}>
                {onQuickBuzz && (
                  <Pressable
                    onPress={() =>
                      onQuickBuzz(
                        selectedEntry.groupType,
                        selectedEntry.person.userId,
                      )
                    }
                    style={[
                      styles.sheetActionBtn,
                      {
                        backgroundColor:
                          selectedEntry.groupType === 'partner'
                            ? cozyColors.partner
                            : cozyColors.friends,
                      },
                    ]}
                  >
                    <Text style={styles.sheetActionText}>💓 Quick Buzz</Text>
                  </Pressable>
                )}

                <Pressable
                  disabled={!selectedEntry.person.location}
                  onPress={() => handleDirections(selectedEntry.person)}
                  style={[
                    styles.sheetActionBtn,
                    { backgroundColor: cozyColors.friendsSkySoft },
                    !selectedEntry.person.location && { opacity: 0.45 },
                  ]}
                >
                  <Text style={styles.sheetActionText}>🧭 Directions</Text>
                </Pressable>
              </View>
            )}
          </View>
          );
        })() : (
          <View style={styles.overviewSheetContent}>
            <View style={styles.overviewHeader}>
              <Text style={styles.overviewTitle}>
                🐾 Nearby ({visiblePeople.length})
              </Text>
              <Text style={styles.overviewHint}>Tap a buddy to center</Text>
            </View>

            {sheetExpanded && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.peopleStrip}
              >
                {visiblePeople.length === 0 ? (
                  <Text style={styles.emptyStripText}>
                    No one visible in this filter yet.
                  </Text>
                ) : (
                  visiblePeople.map(({ person, groupType }) => {
                    const chipActivity = getActivityMeta(
                      person.location?.movementState,
                      {
                        isStale: person.isStale,
                        statusPresetKey: person.status?.presetKey,
                        statusEmoji: person.status?.emoji,
                      },
                    );
                    return (
                    <Pressable
                      key={`chip-${groupType}-${person.userId}`}
                      onPress={() => {
                        setSelectedUserId(person.userId);
                        if (person.location) {
                          flyToCoord(
                            person.location.lng,
                            person.location.lat,
                            15,
                          );
                        }
                      }}
                      style={[
                        styles.personChip,
                        {
                          borderColor:
                            groupType === 'partner'
                              ? cozyColors.partner
                              : cozyColors.friends,
                        },
                      ]}
                    >
                      <Text style={styles.personChipName} numberOfLines={1}>
                        {chipActivity.icon} {person.displayName}
                      </Text>
                      <Text style={styles.personChipMeta} numberOfLines={1}>
                        {chipActivity.shortLabel} •{' '}
                        {formatDistanceCompact(
                          person.distanceMeters,
                          profile.distanceUnit,
                        )}
                        {typeof person.location?.batteryLevel === 'number'
                          ? ` • ${Math.round(person.location.batteryLevel)}%`
                          : ''}
                      </Text>
                    </Pressable>
                    );
                  })
                )}
              </ScrollView>
            )}
          </View>
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: cozyColors.canvas,
  },
  map: {
    flex: 1,
  },
  topOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: cozySpacing.md,
    paddingTop: cozySpacing.xs,
  },
  filterBar: {
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
  },
  filterPill: {
    backgroundColor: cozyColors.surface,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: cozyRadii.pill,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    ...cozyShadows.bubble,
  },
  filterPillText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: cozyColors.textSecondary,
  },
  filterPillTextActive: {
    color: cozyColors.text,
    fontWeight: '800',
  },
  recenterCol: {
    position: 'absolute',
    right: 12,
    gap: 8,
  },
  recenterBtn: {
    backgroundColor: cozyColors.surface,
    borderRadius: cozyRadii.pill,
    paddingHorizontal: 10,
    paddingVertical: 7,
    alignItems: 'center',
    minWidth: 50,
    ...cozyShadows.bubble,
  },
  recenterBtnDisabled: {
    opacity: 0.45,
  },
  recenterIcon: {
    fontSize: 16,
  },
  recenterLabel: {
    fontSize: 10.5,
    fontWeight: '800',
    color: cozyColors.text,
    marginTop: 2,
  },
  placeMarker: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: cozyColors.butterSoft,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: cozyRadii.pill,
    borderWidth: 1.5,
    borderColor: cozyColors.warning,
    gap: 4,
    ...cozyShadows.soft,
  },
  placeMarkerIcon: {
    fontSize: 12,
  },
  placeMarkerName: {
    fontSize: 11,
    fontWeight: '800',
    color: cozyColors.text,
    maxWidth: 90,
  },
  bottomSheet: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 12,
    backgroundColor: cozyColors.surface,
    borderRadius: cozyRadii.card,
    paddingHorizontal: 16,
    paddingBottom: 14,
    paddingTop: 6,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    ...cozyShadows.floating,
  },
  sheetHandleWrap: {
    alignItems: 'center',
    paddingVertical: 6,
  },
  sheetHandle: {
    width: 38,
    height: 4.5,
    borderRadius: 3,
    backgroundColor: cozyColors.borderStrong,
  },
  selectedSheetContent: {
    gap: 12,
  },
  selectedHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  selectedTitleCol: {
    flex: 1,
    gap: 3,
  },
  selectedNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  selectedName: {
    fontSize: 17,
    fontWeight: '800',
    color: cozyColors.text,
  },
  sheetActivityPill: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: cozyRadii.pill,
    borderWidth: 1,
  },
  sheetActivityText: {
    fontSize: 11,
    fontWeight: '800',
  },
  selectedMeta: {
    fontSize: 12.5,
    fontWeight: '600',
    color: cozyColors.textSecondary,
  },
  sheetBatteryPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: cozyRadii.pill,
  },
  sheetBatteryText: {
    fontSize: 11.5,
    fontWeight: '800',
  },
  closeSelectedBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: cozyColors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeSelectedText: {
    fontSize: 12,
    fontWeight: '800',
    color: cozyColors.textSecondary,
  },
  sheetActionsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  sheetActionBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: cozyRadii.md,
    alignItems: 'center',
  },
  sheetActionText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: cozyColors.text,
  },
  overviewSheetContent: {
    gap: 10,
  },
  overviewHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  overviewTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: cozyColors.text,
  },
  overviewHint: {
    fontSize: 11.5,
    fontWeight: '600',
    color: cozyColors.textMuted,
  },
  peopleStrip: {
    gap: 8,
    paddingVertical: 2,
  },
  emptyStripText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: cozyColors.textMuted,
  },
  personChip: {
    backgroundColor: cozyColors.canvas,
    borderRadius: cozyRadii.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1.5,
    minWidth: 110,
    gap: 2,
  },
  personChipName: {
    fontSize: 13,
    fontWeight: '800',
    color: cozyColors.text,
  },
  personChipMeta: {
    fontSize: 11.5,
    fontWeight: '600',
    color: cozyColors.textSecondary,
  },
});
