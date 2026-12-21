import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Linking,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as ExpoLinking from 'expo-linking';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import {
  NavigationContainer,
  useNavigationContainerRef,
} from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import type {
  ActivityFeedItem,
  AnimalId,
  AvatarConfig,
  AvatarReaction,
  BuzzPattern,
  ConnectionStatus,
  DistanceUnit,
  Group,
  GroupMember,
  GroupType,
  InviteCode,
  LocationSnapshot,
  SavedPlace,
  SpeechBubbleMessage,
  UserProfile,
  UserStatus,
} from './src/types/models';
import { ANIMAL_LIST, ANIMALS } from './src/constants/animals';
import type { QuickStatusPreset } from './src/constants/presets';
import { cozyColors } from './src/theme/cozyTheme';
import {
  buildGoogleMapsDirectionsUrl,
  estimateRoughEta,
  evaluateProximity1Km,
  haversineDistanceMeters,
} from './src/utils/geo';
import {
  classifyMovement,
  formatSpeed,
  isLocationStale,
} from './src/utils/movement';
import {
  createBuzzSpeechBubble,
  createPlaceSpeechBubble,
  createProximitySpeechBubble,
  isSpeechBubbleActive,
} from './src/utils/speechBubbles';
import {
  getMyProfile,
  initAuth,
  isOnboarded,
  setOnboarded,
  signInAnonymously,
  updateMyProfile,
} from './src/services/authService';
import {
  clearStatus,
  createGroupWithInvite,
  createInviteCode,
  fetchGroupMembers,
  fetchStatuses,
  getCircleGroups,
  getPartnerGroup,
  isStatusActive,
  leaveGroup,
  redeemInviteCode,
  removeCircleMember,
  setStatus,
  subscribeToGroupMembers,
  subscribeToProfileChanges,
  subscribeToStatuses,
  updateMyCircleAvatar,
} from './src/services/groupService';
import {
  setTrackingTargets,
  startBackgroundTracking,
  startForegroundTracking,
  subscribeToGroupLocations,
  subscribeToMyLocation,
} from './src/services/locationService';
import {
  getBatterySnapshot,
  startBatteryMonitoring,
} from './src/services/batteryService';
import {
  addBuzzNotificationListeners,
  BUZZ_PATTERNS,
  configureNotifications,
  playBuzzFeedback,
  registerForPushNotifications,
  sendBuzz,
  subscribeToIncomingBuzzes,
} from './src/services/notificationService';
import {
  getSupabase,
  isSupabaseConfigured,
  readJSON,
  writeJSON,
} from './src/config/supabase';
import {
  createPlace,
  deletePlace,
  fetchPlaces,
  startPlaceAlerts,
  subscribeToPlaceEvents,
  subscribeToPlaces,
  syncGeofences,
  updatePlace,
} from './src/services/placesService';
import {
  getConnectionStatus,
  initOfflineQueue,
  subscribeConnection,
} from './src/services/offlineQueueService';
import {
  addBubbleDismissListener,
  addFloatingAvatarListener,
  FloatingAvatarBridge,
} from './src/native/FloatingAvatarBridge';

import {
  OnboardingPermissionsState,
  OnboardingResult,
  OnboardingScreen,
} from './src/screens/OnboardingScreen';
import { PairingScreen } from './src/screens/PairingScreen';
import {
  CircleSummaryItem,
  DashboardPerson,
  DashboardScreen,
} from './src/screens/DashboardScreen';
import { MapCircleItem, MapScreen } from './src/screens/MapScreen';
import { NewPlacePayload, PlacesScreen } from './src/screens/PlacesScreen';
import {
  CircleSettingsItem,
  SettingsScreen,
} from './src/screens/SettingsScreen';

type MainTabParamList = {
  Dashboard: { tab?: 'partner' | 'friends' } | undefined;
  Map: { focusUserId?: string } | undefined;
  Places: undefined;
  Settings: undefined;
};

type RootStackParamList = {
  MainTabs: undefined;
  Pairing: { initialTab?: 'partner' | 'friends' } | undefined;
};

const Tab = createBottomTabNavigator<MainTabParamList>();
const Stack = createNativeStackNavigator<RootStackParamList>();

interface MainTabsContextValue {
  dashboardTab: 'partner' | 'friends';
  setDashboardTab: (tab: 'partner' | 'friends') => void;
  mapFocusUserId: string | null;
  setMapFocusUserId: (uid: string | null) => void;
  profile: UserProfile;
  connection: ConnectionStatus;
  myLocation: LocationSnapshot | null;
  partnerGroup: Group | null;
  circleGroup: Group | null;
  circleGroups: Group[];
  selectedCircleId: string | null;
  setSelectedCircleId: (groupId: string | null) => void;
  circleSummaries: CircleSummaryItem[];
  mapCircles: MapCircleItem[];
  settingsCircles: CircleSettingsItem[];
  friendsByCircle: Record<string, DashboardPerson[]>;
  allFriendPeople: DashboardPerson[];
  partnerPerson: DashboardPerson | null;
  friendPeople: DashboardPerson[];
  myPartnerStatus: UserStatus | null;
  myFriendsStatus: UserStatus | null;
  places: SavedPlace[];
  activityFeed: ActivityFeedItem[];
  lastNormalBuzzAtMs: number | null;
  overlayPermissionGranted: boolean;
  batteryOptimizationIgnored: boolean;
  pushTokenRegistered: boolean;
  usageStatsGranted: boolean;
  isCircleCreator: boolean;
  onRemoveCircleMember: (userId: string) => Promise<void>;
  onSendBuzz: (
    groupType: GroupType,
    pattern: BuzzPattern,
    target: 'circle' | string[],
    groupId?: string,
  ) => Promise<void>;
  onAvatarTap: (groupType: GroupType, userId: string) => void;
  onSelectStatusPreset: (
    groupType: GroupType,
    preset: QuickStatusPreset,
  ) => Promise<void>;
  onSendCustomStatus: (
    groupType: GroupType,
    message: string,
    emoji: string,
  ) => Promise<void>;
  onClearStatus: (groupType: GroupType) => Promise<void>;
  onOpenDirections: (lat: number, lng: number) => void;
  onOpenPairing: (tab: 'partner' | 'friends') => void;
  onAddPlace: (payload: NewPlacePayload) => Promise<void>;
  onTogglePlaceAlerts: (placeId: string, enabled: boolean) => Promise<void>;
  onDeletePlace: (placeId: string) => Promise<void>;
  onProfilePatch: (patch: Partial<UserProfile>) => Promise<void>;
  onToggleCircleFloating: (groupId: string, enabled: boolean) => void;
  onChangeCircleAvatar: (
    groupId: string,
    avatar: AvatarConfig,
  ) => Promise<void>;
  onRequestOverlayPermission: () => void;
  onRequestBatteryOptimization: () => void;
  onRequestUsageStatsPermission: () => void;
  onUnpairPartner: () => Promise<void>;
  onLeaveCircle: () => Promise<void>;
  onLeaveCircleById: (groupId: string) => Promise<void>;
}

const MainTabsContext = createContext<MainTabsContextValue | null>(null);

const DashboardTabRoute: React.FC<{ navigation: { navigate: (name: 'Map', params?: { focusUserId?: string }) => void } }> = ({ navigation }) => {
  const ctx = useContext(MainTabsContext);
  if (!ctx) return null;
  return (
    <DashboardScreen
      initialTab={ctx.dashboardTab}
      profile={ctx.profile}
      connection={ctx.connection}
      partner={ctx.partnerPerson}
      friends={ctx.friendPeople}
      circleName={ctx.circleGroup?.name}
      circles={ctx.circleSummaries}
      selectedCircleId={ctx.selectedCircleId}
      onSelectCircle={ctx.setSelectedCircleId}
      isCircleCreator={ctx.isCircleCreator}
      onRemoveCircleMember={ctx.onRemoveCircleMember}
      myPartnerStatus={ctx.myPartnerStatus}
      myFriendsStatus={ctx.myFriendsStatus}
      activityFeed={ctx.activityFeed}
      lastNormalBuzzAtMs={ctx.lastNormalBuzzAtMs}
      onSendBuzz={ctx.onSendBuzz}
      onSelectStatusPreset={ctx.onSelectStatusPreset}
      onSendCustomStatus={ctx.onSendCustomStatus}
      onClearStatus={ctx.onClearStatus}
      onOpenDirections={(lat, lng) => ctx.onOpenDirections(lat, lng)}
      onOpenMapForPerson={(uid) => {
        ctx.setMapFocusUserId(uid);
        navigation.navigate('Map', { focusUserId: uid });
      }}
      onOpenPairing={ctx.onOpenPairing}
      onAvatarTap={ctx.onAvatarTap}
    />
  );
};

const MapTabRoute: React.FC<{ navigation: { navigate: (name: 'Dashboard', params?: { tab?: 'partner' | 'friends' }) => void } }> = ({ navigation }) => {
  const ctx = useContext(MainTabsContext);
  if (!ctx) return null;
  return (
    <MapScreen
      profile={ctx.profile}
      myLocation={ctx.myLocation}
      partner={ctx.partnerPerson}
      friends={ctx.allFriendPeople}
      circles={ctx.mapCircles}
      friendsByCircle={ctx.friendsByCircle}
      savedPlaces={ctx.places}
      partnerGroupId={ctx.partnerGroup?.id ?? null}
      circleGroupId={ctx.circleGroup?.id ?? null}
      circleGroupIds={ctx.circleGroups.map((g) => g.id)}
      focusUserId={ctx.mapFocusUserId}
      onClearFocusUser={() => ctx.setMapFocusUserId(null)}
      onOpenDirections={(lat, lng) => ctx.onOpenDirections(lat, lng)}
      onQuickBuzz={(groupType, uid, groupId) =>
        void ctx.onSendBuzz(groupType, 'short', [uid], groupId)
      }
      onHoldOpenDashboard={(tab, groupId) => {
        if (groupId) ctx.setSelectedCircleId(groupId);
        ctx.setDashboardTab(tab);
        navigation.navigate('Dashboard', { tab });
      }}
    />
  );
};

const PlacesTabRoute: React.FC = () => {
  const ctx = useContext(MainTabsContext);
  if (!ctx) return null;
  return (
    <PlacesScreen
      places={ctx.places}
      currentLocation={
        ctx.myLocation
          ? { lat: ctx.myLocation.lat, lng: ctx.myLocation.lng }
          : null
      }
      onAddPlace={ctx.onAddPlace}
      onTogglePlaceAlerts={ctx.onTogglePlaceAlerts}
      onDeletePlace={ctx.onDeletePlace}
    />
  );
};

const SettingsTabRoute: React.FC = () => {
  const ctx = useContext(MainTabsContext);
  if (!ctx) return null;
  return (
    <SettingsScreen
      profile={ctx.profile}
      hasPartner={Boolean(ctx.partnerGroup)}
      hasCircle={ctx.circleGroups.length > 0}
      partnerName={ctx.partnerPerson?.displayName ?? null}
      circleName={ctx.circleGroup?.name ?? null}
      circles={ctx.settingsCircles}
      overlayPermissionGranted={ctx.overlayPermissionGranted}
      batteryOptimizationIgnored={ctx.batteryOptimizationIgnored}
      pushTokenRegistered={ctx.pushTokenRegistered}
      usageStatsGranted={ctx.usageStatsGranted}
      onToggleFloatingPartner={(enabled) =>
        void ctx.onProfilePatch({ floatingPartnerEnabled: enabled })
      }
      onToggleFloatingFriends={(enabled) =>
        void ctx.onProfilePatch({ floatingFriendsEnabled: enabled })
      }
      onToggleCircleFloating={ctx.onToggleCircleFloating}
      onToggleShareWithPartner={(enabled) =>
        void ctx.onProfilePatch({ shareWithPartner: enabled })
      }
      onToggleShareWithFriends={(enabled) =>
        void ctx.onProfilePatch({ shareWithFriends: enabled })
      }
      onChangePartnerAvatar={(avatar: AvatarConfig) =>
        ctx.onProfilePatch({ partnerAvatar: avatar })
      }
      onChangeFriendAvatar={(avatar: AvatarConfig) =>
        ctx.onProfilePatch({ friendAvatar: avatar })
      }
      onChangeCircleAvatar={ctx.onChangeCircleAvatar}
      onChangeDistanceUnit={(unit: DistanceUnit) =>
        void ctx.onProfilePatch({ distanceUnit: unit })
      }
      onRequestOverlayPermission={ctx.onRequestOverlayPermission}
      onRequestBatteryOptimization={ctx.onRequestBatteryOptimization}
      onRequestUsageStatsPermission={ctx.onRequestUsageStatsPermission}
      onOpenPairing={ctx.onOpenPairing}
      onUnpairPartner={ctx.onUnpairPartner}
      onLeaveCircle={ctx.onLeaveCircle}
      onLeaveCircleById={ctx.onLeaveCircleById}
    />
  );
};

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  componentDidCatch(error: unknown) {
    console.error('[AppErrorBoundary]', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <View style={styles.loadingContainer}>
          <Text style={styles.loadingEmoji}>🐾</Text>
          <Text style={styles.loadingText}>Oops, PawPing hiccuped</Text>
          <Text
            style={{
              fontSize: 12,
              color: cozyColors.textSecondary,
              textAlign: 'center',
              paddingHorizontal: 24,
            }}
          >
            {this.state.message}
          </Text>
          <Text
            onPress={() => this.setState({ hasError: false, message: '' })}
            style={{
              marginTop: 8,
              backgroundColor: cozyColors.partner,
              color: cozyColors.textOnAccent,
              paddingHorizontal: 20,
              paddingVertical: 10,
              borderRadius: 999,
              fontWeight: '700',
              overflow: 'hidden',
            }}
          >
            Try Again
          </Text>
        </View>
      );
    }
    return this.props.children;
  }
}

const MainTabsHost: React.FC = React.memo(() => {
  const insets = useSafeAreaInsets();
  const bottomPad = Math.max(8, insets.bottom);
  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        lazy: true,
        tabBarActiveTintColor: cozyColors.text,
        tabBarInactiveTintColor: cozyColors.textMuted,
        tabBarStyle: {
          backgroundColor: cozyColors.surface,
          borderTopColor: cozyColors.border,
          height: 58 + bottomPad,
          paddingBottom: bottomPad,
          paddingTop: 6,
        },
      }}
    >
      <Tab.Screen
        name="Dashboard"
        component={DashboardTabRoute}
        options={{
          tabBarLabel: 'Home',
          tabBarIcon: () => <Text style={{ fontSize: 18 }}>🐾</Text>,
        }}
      />
      <Tab.Screen
        name="Map"
        component={MapTabRoute}
        options={{
          tabBarLabel: 'Map',
          tabBarIcon: () => <Text style={{ fontSize: 18 }}>🗺️</Text>,
        }}
      />
      <Tab.Screen
        name="Places"
        component={PlacesTabRoute}
        options={{
          tabBarLabel: 'Places',
          tabBarIcon: () => <Text style={{ fontSize: 18 }}>🏠</Text>,
        }}
      />
      <Tab.Screen
        name="Settings"
        component={SettingsTabRoute}
        options={{
          tabBarLabel: 'Settings',
          tabBarIcon: () => <Text style={{ fontSize: 18 }}>⚙️</Text>,
        }}
      />
    </Tab.Navigator>
  );
});

function deriveReaction(
  loc: LocationSnapshot | null | undefined,
  activeSpeech: SpeechBubbleMessage | null | undefined,
  stale = false,
  status: UserStatus | null | undefined = null,
): AvatarReaction {
  if (activeSpeech?.reason === 'buzz') {
    return activeSpeech.text.includes('SOS') || activeSpeech.emoji === '🚨'
      ? 'sos'
      : 'buzzed';
  }
  if (!loc) return 'idle';
  if (stale || loc.movementState === 'sleeping') return 'sleepy';
  if (loc.movementState === 'driving') return 'driving';
  if (loc.movementState === 'running') return 'running';
  if (loc.movementState === 'walking') return 'walking';
  if (
    loc.movementState === 'gaming' ||
    ((loc.movementState === 'stationary' || loc.movementState === 'using_phone') &&
      (status?.presetKey === 'gaming' || status?.emoji === '🎮'))
  ) {
    return 'gaming';
  }
  if (loc.movementState === 'using_phone') return 'using_phone';
  return 'idle';
}

const HIDDEN_CIRCLES_STORAGE_KEY = 'overlay.hiddenCircles';

function pickDistinctAnimal(
  used: Set<AnimalId>,
  preferred?: AnimalId,
): AnimalId {
  if (preferred && !used.has(preferred)) return preferred;
  const unused = ANIMAL_LIST.find((a) => !used.has(a.id));
  if (unused) return unused.id;
  return ANIMAL_LIST[used.size % ANIMAL_LIST.length].id;
}

export default function App() {
  const navRef = useNavigationContainerRef<RootStackParamList>();

  const [booting, setBooting] = useState(true);
  const [onboarded, setOnboardedState] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [permissions, setPermissions] = useState<OnboardingPermissionsState>({
    locationGranted: false,
    notificationsGranted: false,
    overlayGranted: false,
  });
  const [batteryOptIgnored, setBatteryOptIgnored] = useState(false);
  const [usageStatsGranted, setUsageStatsGranted] = useState(false);
  const [pushTokenRegistered, setPushTokenRegistered] = useState(false);
  const [groupsLoaded, setGroupsLoaded] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const [connection, setConnection] = useState<ConnectionStatus>(
    getConnectionStatus(),
  );
  const [partnerGroup, setPartnerGroup] = useState<Group | null>(null);
  const [circleGroups, setCircleGroups] = useState<Group[]>([]);
  const [selectedCircleId, setSelectedCircleId] = useState<string | null>(null);
  const [partnerMembers, setPartnerMembers] = useState<GroupMember[]>([]);
  const [circleMembersByGroup, setCircleMembersByGroup] = useState<
    Record<string, GroupMember[]>
  >({});
  const [activeInviteCode, setActiveInviteCode] = useState<InviteCode | null>(
    null,
  );
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingError, setPairingError] = useState<string | null>(null);

  const [myLocation, setMyLocation] = useState<LocationSnapshot | null>(null);
  const [partnerLocations, setPartnerLocations] = useState<LocationSnapshot[]>(
    [],
  );
  const [circleLocationsByGroup, setCircleLocationsByGroup] = useState<
    Record<string, LocationSnapshot[]>
  >({});
  const [partnerStatuses, setPartnerStatuses] = useState<UserStatus[]>([]);
  const [circleStatusesByGroup, setCircleStatusesByGroup] = useState<
    Record<string, UserStatus[]>
  >({});
  const [hiddenCircleBubbles, setHiddenCircleBubbles] = useState<
    Record<string, boolean>
  >({});
  const [places, setPlaces] = useState<SavedPlace[]>([]);
  const [activityFeed, setActivityFeed] = useState<ActivityFeedItem[]>([]);
  const [speechByUserId, setSpeechByUserId] = useState<
    Record<string, SpeechBubbleMessage>
  >({});
  const [lastNormalBuzzAtMs, setLastNormalBuzzAtMs] = useState<number | null>(
    null,
  );
  const [dashboardTab, setDashboardTab] = useState<'partner' | 'friends'>(
    'partner',
  );
  const [mapFocusUserId, setMapFocusUserId] = useState<string | null>(null);

  const circleGroup = useMemo(
    () =>
      circleGroups.find((g) => g.id === selectedCircleId) ??
      circleGroups[0] ??
      null,
    [circleGroups, selectedCircleId],
  );
  const circleMembers = useMemo(
    () => (circleGroup ? (circleMembersByGroup[circleGroup.id] ?? []) : []),
    [circleGroup, circleMembersByGroup],
  );
  const circleStatuses = useMemo(
    () => (circleGroup ? (circleStatusesByGroup[circleGroup.id] ?? []) : []),
    [circleGroup, circleStatusesByGroup],
  );
  const circleGroupIdsKey = useMemo(
    () => circleGroups.map((g) => g.id).join(','),
    [circleGroups],
  );

  const proximityStateRef = useRef<
    Record<string, { within1Km: boolean; lastAlertAtMs: number | null }>
  >({});
  const membersRef = useRef<GroupMember[]>([]);
  const placesRef = useRef<SavedPlace[]>([]);
  const prevCircleIdsRef = useRef<string[]>([]);
  const legacyCircleClearedRef = useRef(false);
  const speechTimersRef = useRef<
    Record<string, ReturnType<typeof setTimeout>>
  >({});

  useEffect(() => {
    membersRef.current = [
      ...partnerMembers,
      ...Object.values(circleMembersByGroup).flat(),
    ];
  }, [partnerMembers, circleMembersByGroup]);

  useEffect(() => {
    placesRef.current = places;
  }, [places]);

  useEffect(() => {
    const timers = speechTimersRef.current;
    return () => {
      Object.values(timers).forEach(clearTimeout);
    };
  }, []);

  const setSpeechBubbleForUser = useCallback(
    (userId: string, bubble: SpeechBubbleMessage) => {
      setSpeechByUserId((prev) => ({ ...prev, [userId]: bubble }));
      const existing = speechTimersRef.current[userId];
      if (existing) clearTimeout(existing);
      const delayMs = Math.max(500, bubble.expiresAtMs - Date.now() + 100);
      speechTimersRef.current[userId] = setTimeout(() => {
        delete speechTimersRef.current[userId];
        setSpeechByUserId((prev) => {
          const cur = prev[userId];
          if (!cur || cur !== bubble) return prev;
          const next = { ...prev };
          delete next[userId];
          return next;
        });
      }, delayMs);
    },
    [],
  );

  const refreshGroups = useCallback(async () => {
    const [pg, cgs] = await Promise.all([getPartnerGroup(), getCircleGroups()]);
    setPartnerGroup(pg);
    setCircleGroups(cgs);
    setSelectedCircleId((prev) =>
      prev && cgs.some((g) => g.id === prev) ? prev : (cgs[0]?.id ?? null),
    );
    const [pm, ...cmList] = await Promise.all([
      pg ? fetchGroupMembers(pg.id) : Promise.resolve([]),
      ...cgs.map((cg) => fetchGroupMembers(cg.id)),
    ]);
    setPartnerMembers(pm);
    const nextByGroup: Record<string, GroupMember[]> = {};
    cgs.forEach((cg, idx) => {
      nextByGroup[cg.id] = cmList[idx] ?? [];
    });
    setCircleMembersByGroup(nextByGroup);
    setGroupsLoaded(true);
  }, []);

  const refreshPermissions = useCallback(async () => {
    try {
      const [loc, notif, overlay, batteryIgnored, usageGranted] = await Promise.all([
        Location.getForegroundPermissionsAsync(),
        Notifications.getPermissionsAsync(),
        FloatingAvatarBridge.hasOverlayPermission(),
        FloatingAvatarBridge.isIgnoringBatteryOptimizations(),
        FloatingAvatarBridge.hasUsageStatsPermission(),
      ]);
      setPermissions({
        locationGranted: loc.status === 'granted',
        notificationsGranted: notif.status === 'granted',
        overlayGranted: overlay,
      });
      setBatteryOptIgnored(batteryIgnored);
      setUsageStatsGranted(usageGranted);
    } catch {
      // Non-fatal in non-native environments
    }
  }, []);

  // Re-check permissions & refresh group rosters when returning to foreground
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refreshPermissions();
        if (profile?.id) {
          void refreshGroups();
        }
        setNowTick(Date.now());
      }
    });
    return () => sub.remove();
  }, [refreshPermissions, refreshGroups, profile?.id]);

  // 30-second foreground tick so stale/sleeping pin states update live
  useEffect(() => {
    const id = setInterval(() => {
      setNowTick(Date.now());
    }, 30_000);
    return () => clearInterval(id);
  }, []);

  // Bootstrap auth, offline queue, notifications, and deep links
  useEffect(() => {
    let mounted = true;
    const unsubConn = subscribeConnection((status) => {
      if (mounted) setConnection(status);
    });

    (async () => {
      try {
        await initOfflineQueue();
        await configureNotifications();
        await initAuth();
        const [doneOnboarding, existingProfile, savedHiddenCircles] =
          await Promise.all([
            isOnboarded(),
            getMyProfile(),
            readJSON<Record<string, boolean>>(HIDDEN_CIRCLES_STORAGE_KEY, {}),
          ]);
        await refreshPermissions();
        if (mounted) {
          setHiddenCircleBubbles(savedHiddenCircles ?? {});
          setProfile(existingProfile);
          setOnboardedState(Boolean(doneOnboarding && existingProfile));
          if (existingProfile?.pushToken) {
            setPushTokenRegistered(true);
          }
        }
        if (existingProfile) {
          await refreshGroups();
          void registerForPushNotifications()
            .then((token) => {
              if (mounted && token) setPushTokenRegistered(true);
            })
            .catch(() => undefined);
        }
      } catch (err) {
        console.warn('[App] bootstrap error:', err);
      } finally {
        if (mounted) setBooting(false);
      }
    })();

    return () => {
      mounted = false;
      unsubConn();
    };
  }, [refreshGroups, refreshPermissions]);

  // Handle partnermap://dashboard?tab=partner|friends&groupId=... deep links from floating bubbles
  useEffect(() => {
    const handleUrl = (url: string | null) => {
      if (!url) return;
      const parsed = ExpoLinking.parse(url);
      if (parsed.hostname === 'dashboard' || parsed.path === 'dashboard') {
        const tabParam = parsed.queryParams?.tab;
        const groupIdParam = parsed.queryParams?.groupId;
        const nextTab = tabParam === 'friends' ? 'friends' : 'partner';
        if (typeof groupIdParam === 'string' && groupIdParam.length > 0) {
          setSelectedCircleId(groupIdParam);
        }
        setDashboardTab(nextTab);
        if (navRef.isReady()) {
          navRef.navigate('MainTabs');
        }
      }
    };

    void ExpoLinking.getInitialURL().then(handleUrl);
    const sub = ExpoLinking.addEventListener('url', ({ url }) =>
      handleUrl(url),
    );
    return () => sub.remove();
  }, [navRef]);

  // Listen for native bubble dismiss (dragged to X)
  useEffect(() => {
    return addBubbleDismissListener((bubbleType, groupId) => {
      if (!profile) return;
      if (bubbleType === 'circle' && groupId) {
        setHiddenCircleBubbles((prev) => {
          const next = { ...prev, [groupId]: true };
          void writeJSON(HIDDEN_CIRCLES_STORAGE_KEY, next);
          return next;
        });
        return;
      }
      const patch =
        bubbleType === 'partner'
          ? { floatingPartnerEnabled: false }
          : { floatingFriendsEnabled: false };
      void updateMyProfile(patch).then(setProfile);
    });
  }, [profile]);

  // Start location + battery tracking once onboarded
  useEffect(() => {
    const profileId = profile?.id;
    const shareWithPartner = profile?.shareWithPartner;
    const shareWithFriends = profile?.shareWithFriends;
    const partnerGroupId = partnerGroup?.id ?? null;
    const circleIds = circleGroupIdsKey ? circleGroupIdsKey.split(',') : [];
    if (!onboarded || !profileId) return;

    let cancelled = false;
    const targets: Array<{ groupId: string; type: GroupType }> = [];
    if (partnerGroupId && shareWithPartner) {
      targets.push({ groupId: partnerGroupId, type: 'partner' });
    }
    if (shareWithFriends) {
      circleIds.forEach((gid) => {
        targets.push({ groupId: gid, type: 'circle' });
      });
    }
    void setTrackingTargets(targets);

    let stopBattery: (() => void) | null = null;
    void startBatteryMonitoring().then((stop) => {
      if (cancelled) {
        stop();
      } else {
        stopBattery = stop;
      }
    });
    const unsubMyLoc = subscribeToMyLocation((sample) => {
      void Promise.all([
        getBatterySnapshot(),
        FloatingAvatarBridge.getDeviceActivity(),
      ]).then(([bat, deviceActivity]) => {
        if (cancelled) return;
        setMyLocation({
          groupId: partnerGroupId ?? circleIds[0] ?? 'self',
          userId: profileId,
          lat: sample.lat,
          lng: sample.lng,
          accuracy: sample.accuracy,
          speedMps: sample.speedMps,
          movementState: classifyMovement(sample.speedMps, {
            accuracy: sample.accuracy,
            deviceActivity,
          }),
          batteryLevel: bat.level,
          isCharging: bat.isCharging,
          updatedAt: new Date(sample.timestamp).toISOString(),
        });
      });
    });
    let stopFg: (() => void) | null = null;
    void startForegroundTracking().then((stop) => {
      if (cancelled) {
        stop();
      } else {
        stopFg = stop;
      }
    });
    void startBackgroundTracking();

    return () => {
      cancelled = true;
      stopBattery?.();
      unsubMyLoc();
      stopFg?.();
    };
  }, [
    onboarded,
    profile?.id,
    profile?.shareWithPartner,
    profile?.shareWithFriends,
    partnerGroup?.id,
    circleGroupIdsKey,
  ]);

  // Subscribe to partner & all circle realtime streams
  useEffect(() => {
    const profileId = profile?.id;
    const partnerGroupId = partnerGroup?.id ?? null;
    const circleIds = circleGroupIdsKey ? circleGroupIdsKey.split(',') : [];
    if (!profileId) return;
    const unsubs: Array<() => void> = [];
    const groupIds: string[] = [];

    if (partnerGroupId) {
      groupIds.push(partnerGroupId);
      unsubs.push(
        subscribeToGroupMembers(partnerGroupId, setPartnerMembers),
        subscribeToGroupLocations(partnerGroupId, setPartnerLocations),
        subscribeToStatuses(partnerGroupId, setPartnerStatuses),
      );
      void fetchStatuses(partnerGroupId).then(setPartnerStatuses);
    } else {
      setPartnerLocations([]);
      setPartnerStatuses([]);
    }

    if (circleIds.length > 0) {
      for (const cid of circleIds) {
        groupIds.push(cid);
        unsubs.push(
          subscribeToGroupMembers(cid, (members) => {
            // If the creator removed this user from this circle, refresh all groups immediately
            if (!members.some((m) => m.userId === profileId)) {
              void refreshGroups();
              return;
            }
            setCircleMembersByGroup((prev) => ({ ...prev, [cid]: members }));
          }),
          subscribeToGroupLocations(cid, (locs) => {
            setCircleLocationsByGroup((prev) => ({ ...prev, [cid]: locs }));
          }),
          subscribeToStatuses(cid, (statuses) => {
            setCircleStatusesByGroup((prev) => ({ ...prev, [cid]: statuses }));
          }),
        );
        void fetchStatuses(cid).then((statuses) => {
          setCircleStatusesByGroup((prev) => ({ ...prev, [cid]: statuses }));
        });
      }
    } else {
      setCircleLocationsByGroup({});
      setCircleStatusesByGroup({});
    }

    if (groupIds.length > 0) {
      // Live profile updates (partner or circle member changed their animal/color/name)
      unsubs.push(
        subscribeToProfileChanges(() => {
          if (partnerGroupId) {
            void fetchGroupMembers(partnerGroupId)
              .then(setPartnerMembers)
              .catch(() => undefined);
          }
          circleIds.forEach((cid) => {
            void fetchGroupMembers(cid)
              .then((members) =>
                setCircleMembersByGroup((prev) => ({ ...prev, [cid]: members })),
              )
              .catch(() => undefined);
          });
        }),
      );
      // Places & geofencing
      Promise.all(groupIds.map((gid) => fetchPlaces(gid))).then((all) => {
        setPlaces(all.flat());
      });
      void syncGeofences(groupIds);
      unsubs.push(startPlaceAlerts(groupIds, profileId));

      for (const gid of groupIds) {
        unsubs.push(
          subscribeToPlaces(gid, (groupPlaces) => {
            setPlaces((prev) => [
              ...prev.filter((p) => p.groupId !== gid),
              ...groupPlaces,
            ]);
          }),
          subscribeToPlaceEvents(gid, (ev) => {
            const member = membersRef.current.find(
              (m) => m.userId === ev.userId && m.groupId === gid,
            ) ?? membersRef.current.find((m) => m.userId === ev.userId);
            const place = placesRef.current.find((p) => p.id === ev.placeId);
            const actorName = member?.profile?.displayName ?? 'Someone';
            const placeName = place?.name ?? 'a saved place';
            const groupType: GroupType =
              gid === partnerGroupId ? 'partner' : 'circle';
            const targetBubbleId =
              groupType === 'circle' ? `circle:${gid}` : 'partner';
            const bubble = createPlaceSpeechBubble(
              actorName,
              placeName,
              ev.eventType,
            );
            setSpeechBubbleForUser(ev.userId, bubble);
            void FloatingAvatarBridge.showSpeechBubble(
              groupType,
              bubble.text,
              5000,
              targetBubbleId,
            );
            setActivityFeed((prev) => [
              {
                id: ev.id,
                groupId: gid,
                groupType,
                kind: ev.eventType === 'enter' ? 'place_enter' : 'place_exit',
                actorName,
                actorAnimal:
                  groupType === 'partner'
                    ? (member?.profile?.partnerAvatar.animal ?? 'bunny')
                    : (member?.avatarAnimal ??
                      member?.profile?.friendAvatar.animal ??
                      'shiba'),
                summary: bubble.text,
                emoji: ev.eventType === 'enter' ? '📍' : '👋',
                createdAt: ev.createdAt,
              },
              ...prev.slice(0, 29),
            ]);
          }),
        );
      }

      // Incoming buzzes (realtime + push notification listeners)
      unsubs.push(
        subscribeToIncomingBuzzes(
          groupIds,
          profileId,
          (buzz) => {
            const groupType: GroupType =
              buzz.groupId === partnerGroupId ? 'partner' : 'circle';
            FloatingAvatarBridge.markBuzzSeen(buzz.id);
            const targetBubbleId =
              groupType === 'circle' ? `circle:${buzz.groupId}` : 'partner';
            const sender =
              membersRef.current.find(
                (m) => m.userId === buzz.fromUserId && m.groupId === buzz.groupId,
              ) ?? membersRef.current.find((m) => m.userId === buzz.fromUserId);
            const senderName = sender?.profile?.displayName ?? 'Partner';
            const bubble = createBuzzSpeechBubble(
              senderName,
              buzz.pattern,
              buzz.message,
            );
            setSpeechBubbleForUser(buzz.fromUserId, bubble);
            void FloatingAvatarBridge.showSpeechBubble(
              groupType,
              bubble.text,
              5000,
              targetBubbleId,
            );
            if (Platform.OS === 'android') {
              if (FloatingAvatarBridge.isNativeOverlayAvailable()) {
                void FloatingAvatarBridge.triggerBackgroundVibration(
                  BUZZ_PATTERNS[buzz.pattern].vibrationMs,
                );
              } else {
                void playBuzzFeedback(buzz.pattern);
              }
            }
            setActivityFeed((prev) => [
              {
                id: buzz.id,
                groupId: buzz.groupId,
                groupType,
                kind: 'buzz',
                actorName: senderName,
                actorAnimal:
                  groupType === 'partner'
                    ? (sender?.profile?.partnerAvatar.animal ?? 'bunny')
                    : (sender?.avatarAnimal ??
                      sender?.profile?.friendAvatar.animal ??
                      'shiba'),
                summary: bubble.text,
                emoji: bubble.emoji ?? '🐾',
                createdAt: buzz.createdAt,
              },
              ...prev.slice(0, 29),
            ]);
          },
          { vibrate: Platform.OS !== 'android' },
        ),
        addBuzzNotificationListeners((payload) => {
          const bubble = createBuzzSpeechBubble(
            payload.fromName,
            payload.pattern,
            payload.message,
          );
          setSpeechBubbleForUser(payload.fromUserId, bubble);
          const targetBubbleId =
            payload.groupType === 'circle' && payload.groupId
              ? `circle:${payload.groupId}`
              : 'partner';
          void FloatingAvatarBridge.showSpeechBubble(
            payload.groupType,
            payload.speechText,
            5000,
            targetBubbleId,
          );
        }),
      );
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [profile?.id, partnerGroup?.id, circleGroupIdsKey, setSpeechBubbleForUser, refreshGroups]);

  // Build Partner & Friend DashboardPerson view models + ~1 km proximity speech bubble alerts
  const buildPerson = useCallback(
    (
      member: GroupMember,
      groupType: GroupType,
      locs: LocationSnapshot[],
      statuses: UserStatus[],
    ): DashboardPerson => {
      const loc = locs.find((l) => l.userId === member.userId) ?? null;
      const status = statuses.find((s) => s.userId === member.userId) ?? null;
      const rawSpeech = speechByUserId[member.userId] ?? null;
      const activeSpeech = isSpeechBubbleActive(rawSpeech) ? rawSpeech : null;

      let distanceMeters: number | null = null;
      if (myLocation && loc) {
        distanceMeters = haversineDistanceMeters(
          { lat: myLocation.lat, lng: myLocation.lng },
          { lat: loc.lat, lng: loc.lng },
        );
      }

      const unit: DistanceUnit = profile?.distanceUnit ?? 'km';
      const avatarCfg: AvatarConfig | undefined =
        groupType === 'partner'
          ? member.profile?.partnerAvatar
          : member.avatarAnimal && ANIMALS[member.avatarAnimal]
            ? {
                animal: member.avatarAnimal,
                color:
                  member.avatarColor ??
                  ANIMALS[member.avatarAnimal].defaultColor,
              }
            : member.profile?.friendAvatar;

      const stale = loc ? isLocationStale(loc.updatedAt, nowTick) : false;

      return {
        userId: member.userId,
        displayName: member.profile?.displayName ?? 'Friend',
        animal: avatarCfg?.animal ?? (groupType === 'partner' ? 'bunny' : 'shiba'),
        color: avatarCfg?.color,
        location: loc,
        status,
        reaction: deriveReaction(loc, activeSpeech, stale, status),
        speechBubble: activeSpeech,
        distanceMeters,
        etaText:
          distanceMeters != null && loc
            ? estimateRoughEta(distanceMeters, loc.movementState)
            : null,
        speedText: loc ? formatSpeed(loc.speedMps, unit) : null,
        isStale: stale,
      };
    },
    [myLocation, profile?.distanceUnit, speechByUserId, nowTick],
  );

  const partnerPerson = useMemo<DashboardPerson | null>(() => {
    if (!profile) return null;
    const other = partnerMembers.find((m) => m.userId !== profile.id);
    if (!other) return null;
    return buildPerson(other, 'partner', partnerLocations, partnerStatuses);
  }, [profile, partnerMembers, partnerLocations, partnerStatuses, buildPerson]);

  // Resolve a guaranteed-distinct mascot avatar for every Friend Circle
  const circleAvatarsByGroup = useMemo<Record<string, AvatarConfig>>(() => {
    const map: Record<string, AvatarConfig> = {};
    if (!profile) return map;
    const used = new Set<AnimalId>([profile.partnerAvatar.animal]);
    circleGroups.forEach((cg, idx) => {
      const myRow = (circleMembersByGroup[cg.id] ?? []).find(
        (m) => m.userId === profile.id,
      );
      if (myRow?.avatarAnimal && ANIMALS[myRow.avatarAnimal]) {
        const chosen: AvatarConfig = {
          animal: myRow.avatarAnimal,
          color:
            myRow.avatarColor ?? ANIMALS[myRow.avatarAnimal].defaultColor,
        };
        map[cg.id] = chosen;
        used.add(chosen.animal);
        return;
      }
      const preferred = idx === 0 ? profile.friendAvatar.animal : undefined;
      const picked = pickDistinctAnimal(used, preferred);
      const color =
        idx === 0 && picked === profile.friendAvatar.animal
          ? profile.friendAvatar.color
          : ANIMALS[picked].defaultColor;
      map[cg.id] = { animal: picked, color };
      used.add(picked);
    });
    return map;
  }, [profile, circleGroups, circleMembersByGroup]);

  const friendsByCircle = useMemo<Record<string, DashboardPerson[]>>(() => {
    const out: Record<string, DashboardPerson[]> = {};
    if (!profile) return out;
    circleGroups.forEach((cg) => {
      const members = circleMembersByGroup[cg.id] ?? [];
      const locs = circleLocationsByGroup[cg.id] ?? [];
      const statuses = circleStatusesByGroup[cg.id] ?? [];
      out[cg.id] = members
        .filter((m) => m.userId !== profile.id)
        .map((m) => buildPerson(m, 'circle', locs, statuses));
    });
    return out;
  }, [
    profile,
    circleGroups,
    circleMembersByGroup,
    circleLocationsByGroup,
    circleStatusesByGroup,
    buildPerson,
  ]);

  const friendPeople = useMemo<DashboardPerson[]>(
    () => (circleGroup ? (friendsByCircle[circleGroup.id] ?? []) : []),
    [circleGroup, friendsByCircle],
  );

  const allFriendPeople = useMemo<DashboardPerson[]>(() => {
    const list: DashboardPerson[] = [];
    const seen = new Set<string>();
    circleGroups.forEach((cg) => {
      (friendsByCircle[cg.id] ?? []).forEach((p) => {
        if (seen.has(p.userId)) return;
        seen.add(p.userId);
        list.push(p);
      });
    });
    return list;
  }, [circleGroups, friendsByCircle]);

  const circleMemberCounts = useMemo<Record<string, number>>(() => {
    const counts: Record<string, number> = {};
    circleGroups.forEach((cg) => {
      counts[cg.id] = (circleMembersByGroup[cg.id] ?? []).length;
    });
    return counts;
  }, [circleGroups, circleMembersByGroup]);

  const circleSummaries = useMemo<CircleSummaryItem[]>(
    () =>
      circleGroups.map((cg) => {
        const av = circleAvatarsByGroup[cg.id] ?? {
          animal: 'shiba',
          color: ANIMALS.shiba.defaultColor,
        };
        return {
          id: cg.id,
          name: cg.name || 'Friend Circle',
          memberCount: (circleMembersByGroup[cg.id] ?? []).length,
          animal: av.animal,
          color: av.color,
        };
      }),
    [circleGroups, circleAvatarsByGroup, circleMembersByGroup],
  );

  const mapCircles = useMemo<MapCircleItem[]>(
    () =>
      circleSummaries.map((c) => ({
        id: c.id,
        name: c.name,
        animal: c.animal,
        color: c.color,
      })),
    [circleSummaries],
  );

  const settingsCircles = useMemo<CircleSettingsItem[]>(
    () =>
      circleGroups.map((cg) => {
        const av = circleAvatarsByGroup[cg.id] ?? {
          animal: 'shiba',
          color: ANIMALS.shiba.defaultColor,
        };
        return {
          id: cg.id,
          name: cg.name || 'Friend Circle',
          avatar: av,
          floatingEnabled: Boolean(
            profile?.floatingFriendsEnabled && !hiddenCircleBubbles[cg.id],
          ),
          memberCount: (circleMembersByGroup[cg.id] ?? []).length,
        };
      }),
    [
      circleGroups,
      circleAvatarsByGroup,
      circleMembersByGroup,
      profile?.floatingFriendsEnabled,
      hiddenCircleBubbles,
    ],
  );

  // Evaluate ~1 km proximity speech bubbles for Partner and ALL Friend Circles
  useEffect(() => {
    if (!profile) return;
    const unit = profile.distanceUnit;
    const checkPerson = (
      person: DashboardPerson,
      groupType: GroupType,
      groupId: string,
    ) => {
      if (person.distanceMeters == null) return;
      const proxKey = `${groupId}:${person.userId}`;
      const prev = proximityStateRef.current[proxKey] ?? {
        within1Km: false,
        lastAlertAtMs: null,
      };
      const now = Date.now();
      const result = evaluateProximity1Km(
        prev.within1Km,
        person.distanceMeters,
        prev.lastAlertAtMs,
        now,
      );
      proximityStateRef.current[proxKey] = {
        within1Km: result.within1Km,
        lastAlertAtMs: result.shouldAlert ? now : prev.lastAlertAtMs,
      };
      if (result.shouldAlert) {
        const bubble = createProximitySpeechBubble(
          person.displayName,
          person.distanceMeters,
          unit,
          now,
        );
        setSpeechBubbleForUser(person.userId, bubble);
        const targetBubbleId =
          groupType === 'circle' ? `circle:${groupId}` : 'partner';
        void FloatingAvatarBridge.showSpeechBubble(
          groupType,
          bubble.text,
          5000,
          targetBubbleId,
        );
        setActivityFeed((old) => [
          {
            id: `prox-${groupId}-${person.userId}-${now}`,
            groupId,
            groupType,
            kind: 'proximity',
            actorName: person.displayName,
            actorAnimal: person.animal,
            summary: bubble.text,
            emoji: '✨',
            createdAt: new Date(now).toISOString(),
          },
          ...old.slice(0, 29),
        ]);
      }
    };

    if (partnerPerson && partnerGroup) {
      checkPerson(partnerPerson, 'partner', partnerGroup.id);
    }
    circleGroups.forEach((cg) => {
      (friendsByCircle[cg.id] ?? []).forEach((f) =>
        checkPerson(f, 'circle', cg.id),
      );
    });
  }, [
    profile,
    partnerPerson,
    partnerGroup,
    circleGroups,
    friendsByCircle,
    setSpeechBubbleForUser,
  ]);

  const circlesBuzzKey = useMemo(
    () =>
      circleGroups
        .map(
          (cg) =>
            `${cg.id}:${(friendsByCircle[cg.id] ?? []).map((f) => f.userId).join(',')}`,
        )
        .join('|'),
    [circleGroups, friendsByCircle],
  );

  // Sync native closed-app buzz context so every floating bubble (partner + each circle) can buzz when JS is closed
  useEffect(() => {
    const userId = profile?.id;
    if (!isSupabaseConfigured() || !userId) {
      void FloatingAvatarBridge.syncBuzzContext(null);
      return;
    }

    const supabaseUrl = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? '').trim();
    const anonKey = (process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '').trim();
    const partnerGroupId = partnerGroup?.id ?? null;
    const partnerUserId = partnerPerson?.userId ?? null;
    const circlesPayload = circleGroups.map((cg) => ({
      groupId: cg.id,
      userIds: (friendsByCircle[cg.id] ?? []).map((f) => f.userId),
    }));
    const activeCirclePayload =
      circlesPayload.find((c) => c.groupId === circleGroup?.id) ??
      circlesPayload[0] ??
      null;

    let cancelled = false;
    const sync = async () => {
      try {
        const { data } = await getSupabase().auth.getSession();
        const accessToken = data.session?.access_token;
        const refreshToken = data.session?.refresh_token ?? null;
        if (cancelled) return;
        if (!accessToken || !supabaseUrl || !anonKey) {
          void FloatingAvatarBridge.syncBuzzContext(null);
          return;
        }
        void FloatingAvatarBridge.syncBuzzContext({
          supabaseUrl,
          anonKey,
          accessToken,
          refreshToken,
          userId,
          partnerGroupId,
          partnerUserId,
          partnerName: partnerPerson?.displayName ?? null,
          circleGroupId: activeCirclePayload?.groupId ?? null,
          circleUserIds: activeCirclePayload?.userIds ?? [],
          circles: circlesPayload,
        });
      } catch (err) {
        console.warn('[App] syncBuzzContext error:', err);
      }
    };

    void sync();
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void sync();
      }
    });

    return () => {
      cancelled = true;
      appStateSub.remove();
    };
  }, [
    profile?.id,
    partnerGroup?.id,
    partnerPerson?.userId,
    partnerPerson?.displayName,
    circleGroup?.id,
    circlesBuzzKey,
  ]);

  const myPartnerStatus = useMemo(
    () => partnerStatuses.find((s) => s.userId === profile?.id) ?? null,
    [partnerStatuses, profile?.id],
  );
  const myFriendsStatus = useMemo(
    () => circleStatuses.find((s) => s.userId === profile?.id) ?? null,
    [circleStatuses, profile?.id],
  );

  // Partner-only status thought bubble (partner's active status when paired, or own preview when solo)
  const activePartnerThoughtStatus = useMemo(() => {
    const candidate = partnerPerson ? partnerPerson.status : myPartnerStatus;
    if (!candidate) return null;
    return isStatusActive(candidate, nowTick) ? candidate : null;
  }, [partnerPerson, myPartnerStatus, nowTick]);

  const partnerThoughtText = useMemo(() => {
    if (!activePartnerThoughtStatus) return null;
    const parts = [
      activePartnerThoughtStatus.emoji?.trim(),
      activePartnerThoughtStatus.message?.trim(),
    ].filter(Boolean);
    return parts.length > 0 ? parts.join(' ').slice(0, 80) : null;
  }, [activePartnerThoughtStatus]);

  // Clear partner thought bubble promptly if it expires while app is open
  useEffect(() => {
    if (!activePartnerThoughtStatus) return;
    const msLeft = Date.parse(activePartnerThoughtStatus.expiresAt) - Date.now();
    if (!Number.isFinite(msLeft) || msLeft <= 0) return;
    const t = setTimeout(() => setNowTick(Date.now()), Math.min(msLeft + 250, 2_147_483_000));
    return () => clearTimeout(t);
  }, [activePartnerThoughtStatus]);

  // Sync Android floating bubbles: 1 Partner widget + 1 distinct animal widget per Friend Circle
  useEffect(() => {
    if (!profile || !groupsLoaded) return;

    // One-time cleanup of legacy un-scoped 'circle' widget from earlier versions
    if (!legacyCircleClearedRef.current) {
      legacyCircleClearedRef.current = true;
      void FloatingAvatarBridge.hideBubble('circle', 'circle');
    }

    const partnerVisible = Boolean(profile.floatingPartnerEnabled);
    void FloatingAvatarBridge.updateBubble({
      bubbleType: 'partner',
      bubbleId: 'partner',
      visible: partnerVisible,
      animal: profile.partnerAvatar.animal,
      accentColor: profile.partnerAvatar.color,
      label: partnerPerson?.displayName ?? profile.displayName ?? 'Partner',
      batteryLevel: partnerPerson?.location?.batteryLevel ?? null,
      isCharging: partnerPerson?.location?.isCharging ?? false,
      moodEmoji: partnerPerson?.status?.emoji ?? null,
      reaction: partnerPerson?.reaction ?? 'idle',
      speechText: partnerPerson?.speechBubble?.text ?? null,
      thoughtText: partnerThoughtText,
    });

    // Hide widgets for any circle the user left or was removed from
    const currentCircleIds = circleGroups.map((cg) => cg.id);
    const currentSet = new Set(currentCircleIds);
    prevCircleIdsRef.current.forEach((oldId) => {
      if (!currentSet.has(oldId)) {
        void FloatingAvatarBridge.hideBubble('circle', `circle:${oldId}`);
      }
    });
    prevCircleIdsRef.current = currentCircleIds;

    // Update each Friend Circle's own independent floating animal widget
    circleGroups.forEach((cg) => {
      const otherFriends = friendsByCircle[cg.id] ?? [];
      const leadFriend = otherFriends[0] ?? null;
      const avatar = circleAvatarsByGroup[cg.id] ?? {
        animal: profile.friendAvatar.animal,
        color: profile.friendAvatar.color,
      };
      const circleVisible = Boolean(
        profile.floatingFriendsEnabled &&
          !hiddenCircleBubbles[cg.id] &&
          otherFriends.length > 0,
      );
      void FloatingAvatarBridge.updateBubble({
        bubbleType: 'circle',
        bubbleId: `circle:${cg.id}`,
        visible: circleVisible,
        animal: avatar.animal,
        accentColor: avatar.color,
        label: cg.name || 'Friends',
        memberCount: otherFriends.length + 1,
        batteryLevel: leadFriend?.location?.batteryLevel ?? null,
        isCharging: leadFriend?.location?.isCharging ?? false,
        moodEmoji: leadFriend?.status?.emoji ?? null,
        reaction: leadFriend?.reaction ?? 'idle',
        speechText: leadFriend?.speechBubble?.text ?? null,
        // Strictly never show thought bubble on any Friend Circle widget
        thoughtText: null,
      });
    });
  }, [
    profile,
    groupsLoaded,
    partnerPerson,
    partnerThoughtText,
    circleGroups,
    friendsByCircle,
    circleAvatarsByGroup,
    hiddenCircleBubbles,
  ]);

  // Handlers
  const handleCompleteOnboarding = async (result: OnboardingResult) => {
    await signInAnonymously(result.displayName);
    const updated = await updateMyProfile({
      displayName: result.displayName,
      partnerAvatar: result.partnerAvatar,
      friendAvatar: result.friendAvatar,
    });
    await setOnboarded(true);
    setProfile(updated);
    setOnboardedState(true);
    await refreshGroups();
    void registerForPushNotifications()
      .then((token) => {
        if (token) setPushTokenRegistered(true);
      })
      .catch(() => undefined);
  };

  const assignDistinctCircleAvatar = async (newGroupId: string) => {
    if (!profile) return;
    const used = new Set<AnimalId>([profile.partnerAvatar.animal]);
    circleGroups.forEach((cg) => {
      if (cg.id === newGroupId) return;
      const av = circleAvatarsByGroup[cg.id];
      if (av) used.add(av.animal);
    });
    const preferred =
      circleGroups.length === 0 ? profile.friendAvatar.animal : undefined;
    const animal = pickDistinctAnimal(used, preferred);
    const color =
      circleGroups.length === 0 && animal === profile.friendAvatar.animal
        ? profile.friendAvatar.color
        : ANIMALS[animal].defaultColor;
    try {
      await updateMyCircleAvatar(newGroupId, { animal, color });
    } catch (err) {
      console.warn('[App] assignDistinctCircleAvatar:', err);
    }
  };

  const handleGenerateInvite = async (
    type: GroupType,
    circleName?: string,
    opts?: { groupId?: string; createNew?: boolean },
  ) => {
    setPairingBusy(true);
    setPairingError(null);
    try {
      if (type === 'partner') {
        if (partnerGroup) {
          const code = await createInviteCode(partnerGroup.id);
          setActiveInviteCode(code);
        } else {
          const { invite } = await createGroupWithInvite('partner');
          setActiveInviteCode(invite);
          await refreshGroups();
        }
        return;
      }

      // Friend Circle: invite to a specific existing circle, or create a brand-new one
      if (opts?.groupId && !opts?.createNew) {
        const code = await createInviteCode(opts.groupId);
        setActiveInviteCode(code);
        setSelectedCircleId(opts.groupId);
        return;
      }

      if (opts?.createNew || circleGroups.length === 0) {
        const { group, invite } = await createGroupWithInvite(
          'circle',
          circleName,
        );
        await assignDistinctCircleAvatar(group.id);
        setActiveInviteCode(invite);
        setSelectedCircleId(group.id);
        await refreshGroups();
        return;
      }

      const targetCircle = circleGroup ?? circleGroups[0];
      const code = await createInviteCode(targetCircle.id);
      setActiveInviteCode(code);
    } catch (err) {
      setPairingError(
        err instanceof Error ? err.message : 'Could not create invite code.',
      );
    } finally {
      setPairingBusy(false);
    }
  };

  const handleRedeemInvite = async (code: string) => {
    setPairingBusy(true);
    setPairingError(null);
    try {
      const joined = await redeemInviteCode(code);
      if (joined.type === 'circle') {
        await assignDistinctCircleAvatar(joined.id);
        setSelectedCircleId(joined.id);
      }
      setActiveInviteCode(null);
      await refreshGroups();
    } catch (err) {
      setPairingError(
        err instanceof Error ? err.message : 'Could not redeem invite code.',
      );
    } finally {
      setPairingBusy(false);
    }
  };

  const handleSendBuzz = useCallback(
    async (
      groupType: GroupType,
      pattern: BuzzPattern,
      target: 'circle' | string[],
      explicitGroupId?: string,
    ) => {
      const group =
        groupType === 'partner'
          ? partnerGroup
          : (explicitGroupId
              ? circleGroups.find((g) => g.id === explicitGroupId)
              : null) ?? circleGroup;
      if (!group) return;
      const circleFriends =
        groupType === 'circle' ? (friendsByCircle[group.id] ?? []) : [];
      const toUserIds =
        target === 'circle'
          ? circleFriends.map((f) => f.userId)
          : target.length > 0
            ? target
            : partnerPerson
              ? [partnerPerson.userId]
              : [];
      if (toUserIds.length === 0) return;
      await sendBuzz({ groupId: group.id, toUserIds, pattern });
      if (pattern !== 'sos') {
        setLastNormalBuzzAtMs(Date.now());
      }
    },
    [partnerGroup, circleGroups, circleGroup, friendsByCircle, partnerPerson],
  );

  // Listen for native floating bubble taps to send a quick short buzz to the exact circle or partner
  useEffect(() => {
    return addFloatingAvatarListener((ev) => {
      if (ev.event === 'tap') {
        const target: 'circle' | string[] =
          ev.bubbleType === 'circle'
            ? 'circle'
            : partnerPerson
              ? [partnerPerson.userId]
              : [];
        void handleSendBuzz(
          ev.bubbleType,
          'short',
          target,
          ev.groupId ?? undefined,
        ).catch(() => {
          // Ignore BuzzCooldownError / unpaired errors on rapid playful taps
        });
      }
    });
  }, [handleSendBuzz, partnerPerson]);

  const handleSelectStatusPreset = async (
    groupType: GroupType,
    preset: QuickStatusPreset,
  ) => {
    const group = groupType === 'partner' ? partnerGroup : circleGroup;
    if (!group) return;
    await setStatus([group.id], {
      presetKey: preset.key,
      emoji: preset.emoji,
      message: preset.label,
    });
  };

  const handleSendCustomStatus = async (
    groupType: GroupType,
    message: string,
    emoji: string,
  ) => {
    const group = groupType === 'partner' ? partnerGroup : circleGroup;
    if (!group) return;
    await setStatus([group.id], {
      presetKey: null,
      emoji,
      message,
    });
  };

  const handleClearStatus = async (groupType: GroupType) => {
    const group = groupType === 'partner' ? partnerGroup : circleGroup;
    if (!group) return;
    await clearStatus([group.id]);
  };

  const handleOpenDirections = (lat: number, lng: number) => {
    const url = buildGoogleMapsDirectionsUrl(lat, lng);
    void Linking.openURL(url);
  };

  const handleAddPlace = async (payload: NewPlacePayload) => {
    const group =
      payload.groupType === 'partner'
        ? (partnerGroup ?? circleGroup)
        : (circleGroup ?? partnerGroup);
    if (!group) return;
    await createPlace({
      groupId: group.id,
      name: payload.name,
      icon: payload.icon,
      lat: payload.lat,
      lng: payload.lng,
      radiusMeters: payload.radiusMeters,
      alertsEnabled: payload.alertsEnabled,
    });
  };

  const handleProfilePatch = async (patch: Partial<UserProfile>) => {
    if (!profile) return;
    try {
      const updated = await updateMyProfile(patch);
      setProfile(updated);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Could not update settings.';
      Alert.alert('Update Failed', message);
      throw err;
    }
  };

  const handleToggleCircleFloating = useCallback(
    (groupId: string, enabled: boolean) => {
      setHiddenCircleBubbles((prev) => {
        const next = { ...prev, [groupId]: !enabled };
        void writeJSON(HIDDEN_CIRCLES_STORAGE_KEY, next);
        return next;
      });
      if (enabled && profile && !profile.floatingFriendsEnabled) {
        void updateMyProfile({ floatingFriendsEnabled: true })
          .then(setProfile)
          .catch(() => undefined);
      }
    },
    [profile],
  );

  const handleChangeCircleAvatar = useCallback(
    async (groupId: string, avatar: AvatarConfig) => {
      if (!profile) return;
      try {
        await updateMyCircleAvatar(groupId, avatar);
        setCircleMembersByGroup((prev) => ({
          ...prev,
          [groupId]: (prev[groupId] ?? []).map((m) =>
            m.userId === profile.id
              ? { ...m, avatarAnimal: avatar.animal, avatarColor: avatar.color }
              : m,
          ),
        }));
        if (circleGroups[0]?.id === groupId) {
          void updateMyProfile({ friendAvatar: avatar })
            .then(setProfile)
            .catch(() => undefined);
        }
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Could not update circle avatar.';
        Alert.alert('Update Failed', message);
        throw err;
      }
    },
    [profile, circleGroups],
  );

  const handleLeaveCircleById = useCallback(
    async (groupId: string) => {
      await leaveGroup(groupId);
      void FloatingAvatarBridge.hideBubble('circle', `circle:${groupId}`);
      setHiddenCircleBubbles((prev) => {
        if (!(groupId in prev)) return prev;
        const next = { ...prev };
        delete next[groupId];
        void writeJSON(HIDDEN_CIRCLES_STORAGE_KEY, next);
        return next;
      });
      await refreshGroups();
    },
    [refreshGroups],
  );

  const handleRemoveCircleMember = useCallback(
    async (targetUserId: string) => {
      if (!circleGroup) return;
      const targetGroupId = circleGroup.id;
      try {
        await removeCircleMember(targetGroupId, targetUserId);
        setCircleMembersByGroup((prev) => ({
          ...prev,
          [targetGroupId]: (prev[targetGroupId] ?? []).filter(
            (m) => m.userId !== targetUserId,
          ),
        }));
        const fresh = await fetchGroupMembers(targetGroupId);
        setCircleMembersByGroup((prev) => ({
          ...prev,
          [targetGroupId]: fresh,
        }));
      } catch (err) {
        Alert.alert(
          'Could Not Remove Member',
          err instanceof Error ? err.message : 'Please try again.',
        );
      }
    },
    [circleGroup],
  );

  const isCircleCreator = Boolean(
    circleGroup && profile && circleGroup.createdBy === profile.id,
  );

  const isPushTokenRegistered =
    pushTokenRegistered || Boolean(profile?.pushToken);

  // IMPORTANT: Keep all hooks ABOVE any conditional early return (React Rules of Hooks)
  const mainTabsCtxValue = useMemo<MainTabsContextValue | null>(() => {
    if (!profile) return null;
    return {
      dashboardTab,
      setDashboardTab,
      mapFocusUserId,
      setMapFocusUserId,
      profile,
      connection,
      myLocation,
      partnerGroup,
      circleGroup,
      circleGroups,
      selectedCircleId: circleGroup?.id ?? null,
      setSelectedCircleId,
      circleSummaries,
      mapCircles,
      settingsCircles,
      friendsByCircle,
      allFriendPeople,
      partnerPerson,
      friendPeople,
      myPartnerStatus,
      myFriendsStatus,
      places,
      activityFeed,
      lastNormalBuzzAtMs,
      overlayPermissionGranted: permissions.overlayGranted,
      batteryOptimizationIgnored: batteryOptIgnored,
      pushTokenRegistered: isPushTokenRegistered,
      usageStatsGranted,
      isCircleCreator,
      onRemoveCircleMember: handleRemoveCircleMember,
      onSendBuzz: handleSendBuzz,
      onAvatarTap: (groupType, userId) => {
        void handleSendBuzz(groupType, 'short', [userId]).catch(() => {
          // Ignore BuzzCooldownError / non-fatal errors on rapid avatar taps
        });
      },
      onSelectStatusPreset: handleSelectStatusPreset,
      onSendCustomStatus: handleSendCustomStatus,
      onClearStatus: handleClearStatus,
      onOpenDirections: handleOpenDirections,
      onOpenPairing: (tab) => {
        navRef.navigate('Pairing', { initialTab: tab });
      },
      onAddPlace: handleAddPlace,
      onTogglePlaceAlerts: async (placeId, alertsEnabled) => {
        const target = places.find((p) => p.id === placeId);
        if (!target) return;
        await updatePlace(target, { alertsEnabled });
      },
      onDeletePlace: async (placeId) => {
        const target = places.find((p) => p.id === placeId);
        if (!target) return;
        await deletePlace({ id: target.id, groupId: target.groupId });
      },
      onProfilePatch: handleProfilePatch,
      onToggleCircleFloating: handleToggleCircleFloating,
      onChangeCircleAvatar: handleChangeCircleAvatar,
      onRequestOverlayPermission: () => {
        void FloatingAvatarBridge.requestOverlayPermission().then(
          refreshPermissions,
        );
      },
      onRequestBatteryOptimization: () => {
        void FloatingAvatarBridge.requestIgnoreBatteryOptimizations().then(
          refreshPermissions,
        );
      },
      onRequestUsageStatsPermission: () => {
        void FloatingAvatarBridge.requestUsageStatsPermission().then(
          refreshPermissions,
        );
      },
      onUnpairPartner: async () => {
        if (!partnerGroup) return;
        await leaveGroup(partnerGroup.id);
        await refreshGroups();
      },
      onLeaveCircle: async () => {
        if (!circleGroup) return;
        await handleLeaveCircleById(circleGroup.id);
      },
      onLeaveCircleById: handleLeaveCircleById,
    };
  }, [
    dashboardTab,
    mapFocusUserId,
    profile,
    connection,
    myLocation,
    partnerGroup,
    circleGroup,
    circleGroups,
    circleSummaries,
    mapCircles,
    settingsCircles,
    friendsByCircle,
    allFriendPeople,
    partnerPerson,
    friendPeople,
    myPartnerStatus,
    myFriendsStatus,
    places,
    activityFeed,
    lastNormalBuzzAtMs,
    permissions.overlayGranted,
    batteryOptIgnored,
    usageStatsGranted,
    isCircleCreator,
    handleRemoveCircleMember,
    handleToggleCircleFloating,
    handleChangeCircleAvatar,
    handleLeaveCircleById,
    isPushTokenRegistered,
    handleSendBuzz,
    navRef,
    refreshPermissions,
    refreshGroups,
  ]);

  if (booting) {
    return (
      <AppErrorBoundary>
        <GestureHandlerRootView style={styles.root}>
          <SafeAreaProvider>
            <View style={styles.loadingContainer}>
              <Text style={styles.loadingEmoji}>🐾</Text>
              <ActivityIndicator size="large" color={cozyColors.partner} />
              <Text style={styles.loadingText}>Waking up PawPing…</Text>
            </View>
          </SafeAreaProvider>
        </GestureHandlerRootView>
      </AppErrorBoundary>
    );
  }

  if (!onboarded || !profile) {
    return (
      <AppErrorBoundary>
        <GestureHandlerRootView style={styles.root}>
          <SafeAreaProvider>
            <StatusBar style="dark" />
            <OnboardingScreen
              initialPartnerAvatar={{
                animal: 'bunny',
                color: ANIMALS.bunny.defaultColor,
              }}
              initialFriendAvatar={{
                animal: 'shiba',
                color: ANIMALS.shiba.defaultColor,
              }}
              permissions={permissions}
              onRequestLocationPermission={async () => {
                await Location.requestForegroundPermissionsAsync();
                await refreshPermissions();
              }}
              onRequestNotificationPermission={async () => {
                await Notifications.requestPermissionsAsync();
                await refreshPermissions();
              }}
              onRequestOverlayPermission={async () => {
                await FloatingAvatarBridge.requestOverlayPermission();
                await refreshPermissions();
              }}
              onComplete={handleCompleteOnboarding}
            />
          </SafeAreaProvider>
        </GestureHandlerRootView>
      </AppErrorBoundary>
    );
  }

  return (
    <AppErrorBoundary>
      <GestureHandlerRootView style={styles.root}>
        <SafeAreaProvider>
          <StatusBar style="dark" />
          <MainTabsContext.Provider value={mainTabsCtxValue}>
            <NavigationContainer ref={navRef}>
              <Stack.Navigator screenOptions={{ headerShown: false }}>
                <Stack.Screen name="MainTabs" component={MainTabsHost} />
                <Stack.Screen
                  name="Pairing"
                  options={{ presentation: 'modal' }}
                >
                  {({ route, navigation }) => (
                    <PairingScreen
                      initialTab={route.params?.initialTab ?? 'partner'}
                      partnerGroup={partnerGroup}
                      partnerMemberName={partnerPerson?.displayName ?? null}
                      circleGroup={circleGroup}
                      circleGroups={circleGroups}
                      circleMemberCount={circleMembers.length}
                      circleMemberCounts={circleMemberCounts}
                      circleAvatars={circleAvatarsByGroup}
                      activeInviteCode={activeInviteCode}
                      isLoading={pairingBusy}
                      errorMessage={pairingError}
                      onGenerateInvite={handleGenerateInvite}
                      onRedeemInvite={(code) => handleRedeemInvite(code)}
                      onContinueToApp={() => navigation.goBack()}
                    />
                  )}
                </Stack.Screen>
              </Stack.Navigator>
            </NavigationContainer>
          </MainTabsContext.Provider>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </AppErrorBoundary>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: cozyColors.canvas,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: cozyColors.canvas,
    gap: 12,
  },
  loadingEmoji: {
    fontSize: 44,
  },
  loadingText: {
    fontSize: 16,
    fontWeight: '600',
    color: cozyColors.text,
  },
});
