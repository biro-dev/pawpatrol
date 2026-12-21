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
import { ANIMALS } from './src/constants/animals';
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
  getCircleGroup,
  getPartnerGroup,
  isStatusActive,
  leaveGroup,
  redeemInviteCode,
  removeCircleMember,
  setStatus,
  subscribeToGroupMembers,
  subscribeToProfileChanges,
  subscribeToStatuses,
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
import { getSupabase, isSupabaseConfigured } from './src/config/supabase';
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
  DashboardPerson,
  DashboardScreen,
} from './src/screens/DashboardScreen';
import { MapScreen } from './src/screens/MapScreen';
import { NewPlacePayload, PlacesScreen } from './src/screens/PlacesScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';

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
  onRequestOverlayPermission: () => void;
  onRequestBatteryOptimization: () => void;
  onRequestUsageStatsPermission: () => void;
  onUnpairPartner: () => Promise<void>;
  onLeaveCircle: () => Promise<void>;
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
      friends={ctx.friendPeople}
      savedPlaces={ctx.places}
      partnerGroupId={ctx.partnerGroup?.id ?? null}
      circleGroupId={ctx.circleGroup?.id ?? null}
      focusUserId={ctx.mapFocusUserId}
      onClearFocusUser={() => ctx.setMapFocusUserId(null)}
      onOpenDirections={(lat, lng) => ctx.onOpenDirections(lat, lng)}
      onQuickBuzz={(groupType, uid) =>
        void ctx.onSendBuzz(groupType, 'short', [uid])
      }
      onHoldOpenDashboard={(tab) => {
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
      hasCircle={Boolean(ctx.circleGroup)}
      partnerName={ctx.partnerPerson?.displayName ?? null}
      circleName={ctx.circleGroup?.name ?? null}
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
      onChangeDistanceUnit={(unit: DistanceUnit) =>
        void ctx.onProfilePatch({ distanceUnit: unit })
      }
      onRequestOverlayPermission={ctx.onRequestOverlayPermission}
      onRequestBatteryOptimization={ctx.onRequestBatteryOptimization}
      onRequestUsageStatsPermission={ctx.onRequestUsageStatsPermission}
      onOpenPairing={ctx.onOpenPairing}
      onUnpairPartner={ctx.onUnpairPartner}
      onLeaveCircle={ctx.onLeaveCircle}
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
): AvatarReaction {
  if (activeSpeech?.reason === 'buzz') {
    return activeSpeech.text.includes('SOS') || activeSpeech.emoji === '🚨'
      ? 'sos'
      : 'buzzed';
  }
  if (!loc) return 'idle';
  if (stale || loc.movementState === 'sleeping') return 'sleepy';
  if (loc.isCharging) return 'charging';
  if (loc.batteryLevel <= 15) return 'low_battery';
  if (loc.movementState === 'driving') return 'driving';
  if (loc.movementState === 'walking' || loc.movementState === 'running') {
    return 'walking';
  }
  if (loc.movementState === 'gaming') return 'gaming';
  if (loc.movementState === 'using_phone') return 'using_phone';
  return 'idle';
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
  const [circleGroup, setCircleGroup] = useState<Group | null>(null);
  const [partnerMembers, setPartnerMembers] = useState<GroupMember[]>([]);
  const [circleMembers, setCircleMembers] = useState<GroupMember[]>([]);
  const [activeInviteCode, setActiveInviteCode] = useState<InviteCode | null>(
    null,
  );
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingError, setPairingError] = useState<string | null>(null);

  const [myLocation, setMyLocation] = useState<LocationSnapshot | null>(null);
  const [partnerLocations, setPartnerLocations] = useState<LocationSnapshot[]>(
    [],
  );
  const [circleLocations, setCircleLocations] = useState<LocationSnapshot[]>(
    [],
  );
  const [partnerStatuses, setPartnerStatuses] = useState<UserStatus[]>([]);
  const [circleStatuses, setCircleStatuses] = useState<UserStatus[]>([]);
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

  const proximityStateRef = useRef<
    Record<string, { within1Km: boolean; lastAlertAtMs: number | null }>
  >({});
  const membersRef = useRef<GroupMember[]>([]);
  const placesRef = useRef<SavedPlace[]>([]);
  const speechTimersRef = useRef<
    Record<string, ReturnType<typeof setTimeout>>
  >({});

  useEffect(() => {
    membersRef.current = [...partnerMembers, ...circleMembers];
  }, [partnerMembers, circleMembers]);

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
    const [pg, cg] = await Promise.all([getPartnerGroup(), getCircleGroup()]);
    setPartnerGroup(pg);
    setCircleGroup(cg);
    const [pm, cm] = await Promise.all([
      pg ? fetchGroupMembers(pg.id) : Promise.resolve([]),
      cg ? fetchGroupMembers(cg.id) : Promise.resolve([]),
    ]);
    setPartnerMembers(pm);
    setCircleMembers(cm);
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
        const [doneOnboarding, existingProfile] = await Promise.all([
          isOnboarded(),
          getMyProfile(),
        ]);
        await refreshPermissions();
        if (mounted) {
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

  // Handle partnermap://dashboard?tab=partner|friends deep links from floating bubbles
  useEffect(() => {
    const handleUrl = (url: string | null) => {
      if (!url) return;
      const parsed = ExpoLinking.parse(url);
      if (parsed.hostname === 'dashboard' || parsed.path === 'dashboard') {
        const tabParam = parsed.queryParams?.tab;
        const nextTab = tabParam === 'friends' ? 'friends' : 'partner';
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
    return addBubbleDismissListener((bubbleType) => {
      if (!profile) return;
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
    const circleGroupId = circleGroup?.id ?? null;
    if (!onboarded || !profileId) return;

    let cancelled = false;
    const targets: Array<{ groupId: string; type: GroupType }> = [];
    if (partnerGroupId && shareWithPartner) {
      targets.push({ groupId: partnerGroupId, type: 'partner' });
    }
    if (circleGroupId && shareWithFriends) {
      targets.push({ groupId: circleGroupId, type: 'circle' });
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
          groupId: partnerGroupId ?? circleGroupId ?? 'self',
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
    circleGroup?.id,
  ]);

  // Subscribe to partner & circle realtime streams
  useEffect(() => {
    const profileId = profile?.id;
    const partnerGroupId = partnerGroup?.id ?? null;
    const circleGroupId = circleGroup?.id ?? null;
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

    if (circleGroupId) {
      groupIds.push(circleGroupId);
      unsubs.push(
        subscribeToGroupMembers(circleGroupId, (members) => {
          // If the creator removed this user from the circle, clear local circle state immediately
          if (!members.some((m) => m.userId === profileId)) {
            void refreshGroups();
            return;
          }
          setCircleMembers(members);
        }),
        subscribeToGroupLocations(circleGroupId, setCircleLocations),
        subscribeToStatuses(circleGroupId, setCircleStatuses),
      );
      void fetchStatuses(circleGroupId).then(setCircleStatuses);
    } else {
      setCircleLocations([]);
      setCircleStatuses([]);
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
          if (circleGroupId) {
            void fetchGroupMembers(circleGroupId)
              .then(setCircleMembers)
              .catch(() => undefined);
          }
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
              (m) => m.userId === ev.userId,
            );
            const place = placesRef.current.find((p) => p.id === ev.placeId);
            const actorName = member?.profile?.displayName ?? 'Someone';
            const placeName = place?.name ?? 'a saved place';
            const groupType: GroupType =
              gid === partnerGroupId ? 'partner' : 'circle';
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
                    : (member?.profile?.friendAvatar.animal ?? 'shiba'),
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
            const sender = membersRef.current.find(
              (m) => m.userId === buzz.fromUserId,
            );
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
                    : (sender?.profile?.friendAvatar.animal ?? 'shiba'),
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
          void FloatingAvatarBridge.showSpeechBubble(
            payload.groupType,
            payload.speechText,
            5000,
          );
        }),
      );
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [profile?.id, partnerGroup?.id, circleGroup?.id, setSpeechBubbleForUser, refreshGroups]);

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
      const avatarCfg =
        groupType === 'partner'
          ? member.profile?.partnerAvatar
          : member.profile?.friendAvatar;

      const stale = loc ? isLocationStale(loc.updatedAt, nowTick) : false;

      return {
        userId: member.userId,
        displayName: member.profile?.displayName ?? 'Friend',
        animal: avatarCfg?.animal ?? (groupType === 'partner' ? 'bunny' : 'shiba'),
        color: avatarCfg?.color,
        location: loc,
        status,
        reaction: deriveReaction(loc, activeSpeech, stale),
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

  const friendPeople = useMemo<DashboardPerson[]>(() => {
    if (!profile) return [];
    return circleMembers
      .filter((m) => m.userId !== profile.id)
      .map((m) => buildPerson(m, 'circle', circleLocations, circleStatuses));
  }, [profile, circleMembers, circleLocations, circleStatuses, buildPerson]);

  // Evaluate ~1 km proximity speech bubbles for both Partner and Friend Circle
  useEffect(() => {
    if (!profile) return;
    const unit = profile.distanceUnit;
    const checkPerson = (person: DashboardPerson, groupType: GroupType) => {
      if (person.distanceMeters == null) return;
      const prev = proximityStateRef.current[person.userId] ?? {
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
      proximityStateRef.current[person.userId] = {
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
        void FloatingAvatarBridge.showSpeechBubble(
          groupType,
          bubble.text,
          5000,
        );
        setActivityFeed((old) => [
          {
            id: `prox-${person.userId}-${now}`,
            groupId:
              (groupType === 'partner' ? partnerGroup?.id : circleGroup?.id) ??
              '',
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

    if (partnerPerson) checkPerson(partnerPerson, 'partner');
    friendPeople.forEach((f) => checkPerson(f, 'circle'));
  }, [
    profile,
    partnerPerson,
    friendPeople,
    partnerGroup?.id,
    circleGroup?.id,
    setSpeechBubbleForUser,
  ]);

  const friendUserIdsKey = useMemo(
    () => friendPeople.map((f) => f.userId).join(','),
    [friendPeople],
  );

  // Sync native closed-app buzz context so floating bubbles can buzz even when JS is closed
  useEffect(() => {
    const bridge = FloatingAvatarBridge as typeof FloatingAvatarBridge & {
      syncBuzzContext?: (
        ctx: {
          supabaseUrl: string;
          anonKey: string;
          accessToken: string;
          userId: string;
          partnerGroupId: string | null;
          partnerUserId: string | null;
          circleGroupId: string | null;
          circleUserIds: string[];
        } | null,
      ) => Promise<void>;
    };
    if (typeof bridge.syncBuzzContext !== 'function') return;

    const userId = profile?.id;
    if (!isSupabaseConfigured() || !userId) {
      void bridge.syncBuzzContext(null);
      return;
    }

    const supabaseUrl = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? '').trim();
    const anonKey = (process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '').trim();
    const partnerGroupId = partnerGroup?.id ?? null;
    const partnerUserId = partnerPerson?.userId ?? null;
    const circleGroupId = circleGroup?.id ?? null;
    const circleUserIds = friendUserIdsKey ? friendUserIdsKey.split(',') : [];

    let cancelled = false;
    const sync = async () => {
      try {
        const { data } = await getSupabase().auth.getSession();
        const accessToken = data.session?.access_token;
        if (cancelled) return;
        if (!accessToken || !supabaseUrl || !anonKey) {
          void bridge.syncBuzzContext?.(null);
          return;
        }
        void bridge.syncBuzzContext?.({
          supabaseUrl,
          anonKey,
          accessToken,
          userId,
          partnerGroupId,
          partnerUserId,
          circleGroupId,
          circleUserIds,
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
    circleGroup?.id,
    friendUserIdsKey,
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

  // Sync dual Android floating bubbles whenever profile or live partner/friend data changes
  useEffect(() => {
    if (!profile || !groupsLoaded) return;
    const partnerVisible = Boolean(profile.floatingPartnerEnabled);
    void FloatingAvatarBridge.updateBubble({
      bubbleType: 'partner',
      visible: partnerVisible,
      // Always honor the user's chosen Partner Avatar from Settings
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

    const leadFriend = friendPeople[0] ?? null;
    const circleVisible = Boolean(
      profile.floatingFriendsEnabled && friendPeople.length > 0,
    );
    void FloatingAvatarBridge.updateBubble({
      bubbleType: 'circle',
      visible: circleVisible,
      // Bug fix: Always honor the user's chosen Friend Circle Avatar from Settings
      animal: profile.friendAvatar.animal,
      accentColor: profile.friendAvatar.color,
      label: circleGroup?.name ?? 'Friends',
      memberCount: friendPeople.length + 1,
      batteryLevel: leadFriend?.location?.batteryLevel ?? null,
      isCharging: leadFriend?.location?.isCharging ?? false,
      moodEmoji: leadFriend?.status?.emoji ?? null,
      reaction: leadFriend?.reaction ?? 'idle',
      speechText: leadFriend?.speechBubble?.text ?? null,
      // Strictly never show thought bubble on the Friend Circle widget
      thoughtText: null,
    });
  }, [profile, groupsLoaded, partnerPerson, friendPeople, circleGroup?.name, partnerThoughtText]);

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

  const handleGenerateInvite = async (type: GroupType, circleName?: string) => {
    setPairingBusy(true);
    setPairingError(null);
    try {
      const existing = type === 'partner' ? partnerGroup : circleGroup;
      if (existing) {
        const code = await createInviteCode(existing.id);
        setActiveInviteCode(code);
      } else {
        const { invite } = await createGroupWithInvite(type, circleName);
        setActiveInviteCode(invite);
        await refreshGroups();
      }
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
      await redeemInviteCode(code);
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
    ) => {
      const group = groupType === 'partner' ? partnerGroup : circleGroup;
      if (!group) return;
      const toUserIds =
        target === 'circle'
          ? friendPeople.map((f) => f.userId)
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
    [partnerGroup, circleGroup, friendPeople, partnerPerson],
  );

  // Listen for native floating bubble taps to send a quick short buzz
  useEffect(() => {
    return addFloatingAvatarListener((ev) => {
      if (ev.event === 'tap') {
        const target: 'circle' | string[] =
          ev.bubbleType === 'circle'
            ? 'circle'
            : partnerPerson
              ? [partnerPerson.userId]
              : [];
        void handleSendBuzz(ev.bubbleType, 'short', target).catch(() => {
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

  const handleRemoveCircleMember = useCallback(
    async (targetUserId: string) => {
      if (!circleGroup) return;
      try {
        await removeCircleMember(circleGroup.id, targetUserId);
        setCircleMembers((prev) =>
          prev.filter((m) => m.userId !== targetUserId),
        );
        const fresh = await fetchGroupMembers(circleGroup.id);
        setCircleMembers(fresh);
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
        await leaveGroup(circleGroup.id);
        await refreshGroups();
      },
    };
  }, [
    dashboardTab,
    mapFocusUserId,
    profile,
    connection,
    myLocation,
    partnerGroup,
    circleGroup,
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
                      circleMemberCount={circleMembers.length}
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
