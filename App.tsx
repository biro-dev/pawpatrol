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
  NavigatorScreenParams,
  useNavigationContainerRef,
} from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import {
  createNativeStackNavigator,
  NativeStackScreenProps,
} from '@react-navigation/native-stack';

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
import {
  inferEmotionFromStatus,
  type QuickStatusPreset,
} from './src/constants/presets';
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
  hydrateNativeRefreshedSession,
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
  fetchMyGroups,
  fetchStatuses,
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
  registerGeofences,
  setTrackingTargets,
  startBackgroundTracking,
  startForegroundTracking,
  stopBackgroundTracking,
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
  claimBuzzOnce,
  configureNotifications,
  fetchRecentBuzzes,
  parseBuzzPayload,
  playBuzzFeedback,
  registerForPushNotifications,
  sendBuzz,
  showLocalNotification,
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
  describePlaceEvent,
  fetchPlaces,
  subscribeToPlaceEvents,
  subscribeToPlaces,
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
  MainTabs: NavigatorScreenParams<MainTabParamList> | undefined;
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
  groupsLoaded: boolean;
  hasPartnerGroup: boolean;
  connection: ConnectionStatus;
  myLocation: LocationSnapshot | null;
  partnerGroup: Group | null;
  circleGroup: Group | null;
  circleGroups: Group[];
  circleGroupIds: string[];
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
  vibrateInSilentMode: boolean;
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
  onToggleCircleMemberFloating: (
    groupId: string,
    userId: string,
    enabled: boolean,
  ) => void;
  onToggleVibrateInSilentMode: (enabled: boolean) => void;
  onTestBuzzVibration: () => void;
  onChangeCircleAvatar: (
    groupId: string,
    avatar: AvatarConfig,
  ) => Promise<void>;
  onRequestOverlayPermission: () => void;
  onRequestBatteryOptimization: () => void;
  onOpenAutoStartSettings: () => void;
  onRequestUsageStatsPermission: () => void;
  onUnpairPartner: () => Promise<void>;
  onLeaveCircle: () => Promise<void>;
  onLeaveCircleById: (groupId: string) => Promise<void>;
}

const MainTabsContext = createContext<MainTabsContextValue | null>(null);

interface PairingContextValue {
  partnerGroup: Group | null;
  partnerMemberName: string | null;
  circleGroup: Group | null;
  circleGroups: Group[];
  circleMemberCount: number;
  circleMemberCounts: Record<string, number>;
  circleAvatars: Record<string, AvatarConfig>;
  activeInviteCode: InviteCode | null;
  isLoading: boolean;
  errorMessage: string | null;
  onGenerateInvite: (
    type: GroupType,
    circleName?: string,
    opts?: { groupId?: string; createNew?: boolean },
  ) => Promise<void>;
  onRedeemInvite: (code: string) => Promise<void>;
}

const PairingContext = createContext<PairingContextValue | null>(null);

const PairingScreenRoute: React.FC<
  NativeStackScreenProps<RootStackParamList, 'Pairing'>
> = ({ route, navigation }) => {
  const ctx = useContext(PairingContext);
  if (!ctx) return null;
  return (
    <PairingScreen
      initialTab={route.params?.initialTab ?? 'partner'}
      partnerGroup={ctx.partnerGroup}
      partnerMemberName={ctx.partnerMemberName}
      circleGroup={ctx.circleGroup}
      circleGroups={ctx.circleGroups}
      circleMemberCount={ctx.circleMemberCount}
      circleMemberCounts={ctx.circleMemberCounts}
      circleAvatars={ctx.circleAvatars}
      activeInviteCode={ctx.activeInviteCode}
      isLoading={ctx.isLoading}
      errorMessage={ctx.errorMessage}
      onGenerateInvite={ctx.onGenerateInvite}
      onRedeemInvite={ctx.onRedeemInvite}
      onContinueToApp={() => navigation.goBack()}
    />
  );
};

const DashboardTabRoute: React.FC<{ navigation: { navigate: (name: 'Map', params?: { focusUserId?: string }) => void } }> = ({ navigation }) => {
  const ctx = useContext(MainTabsContext);
  if (!ctx) return null;
  return (
    <DashboardScreen
      initialTab={ctx.dashboardTab}
      onTabChange={ctx.setDashboardTab}
      groupsLoaded={ctx.groupsLoaded}
      hasPartnerGroup={ctx.hasPartnerGroup}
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
      circleGroupIds={ctx.circleGroupIds}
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
      hasPartner={Boolean(ctx.partnerGroup)}
      partnerGroupId={ctx.partnerGroup?.id ?? null}
      circles={ctx.circleSummaries}
      selectedCircleId={ctx.selectedCircleId}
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
      vibrateInSilentMode={ctx.vibrateInSilentMode}
      onToggleFloatingPartner={(enabled) =>
        void ctx.onProfilePatch({ floatingPartnerEnabled: enabled })
      }
      onToggleFloatingFriends={(enabled) =>
        void ctx.onProfilePatch({ floatingFriendsEnabled: enabled })
      }
      onToggleCircleFloating={ctx.onToggleCircleFloating}
      onToggleCircleMemberFloating={ctx.onToggleCircleMemberFloating}
      onToggleVibrateInSilentMode={ctx.onToggleVibrateInSilentMode}
      onTestBuzzVibration={ctx.onTestBuzzVibration}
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
      onOpenAutoStartSettings={ctx.onOpenAutoStartSettings}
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
    if (activeSpeech.text.includes('SOS') || activeSpeech.emoji === '🚨') {
      return 'sos';
    }
    if (
      activeSpeech.emoji === '💗' ||
      activeSpeech.text.toLowerCase().includes('thinking of you')
    ) {
      return 'love';
    }
    return 'buzzed';
  }
  const statusEmotion = inferEmotionFromStatus(status);
  if (!loc) return statusEmotion ?? 'idle';
  if (stale || loc.movementState === 'sleeping') return 'sleepy';
  if (loc.movementState === 'driving') return 'driving';
  if (loc.movementState === 'running') return 'running';
  if (loc.movementState === 'walking') return 'walking';
  if (loc.movementState === 'gaming' || statusEmotion === 'gaming') {
    return 'gaming';
  }
  if (statusEmotion) {
    return statusEmotion;
  }
  if (
    typeof loc.batteryLevel === 'number' &&
    loc.batteryLevel <= 15 &&
    !loc.isCharging &&
    loc.movementState === 'stationary'
  ) {
    return 'sad';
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
  const [vibrateInSilentMode, setVibrateInSilentMode] = useState(true);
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
  const [speechByKey, setSpeechByKey] = useState<
    Record<string, SpeechBubbleMessage>
  >({});
  const [lastNormalBuzzAtMsByGroup, setLastNormalBuzzAtMsByGroup] = useState<
    Record<string, number>
  >({});
  const [dashboardTab, setDashboardTab] = useState<'partner' | 'friends'>(
    'partner',
  );
  const [mapFocusUserId, setMapFocusUserId] = useState<string | null>(null);
  const [resyncTick, setResyncTick] = useState(0);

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
  const circleGroupIds = useMemo(
    () => circleGroups.map((g) => g.id),
    [circleGroups],
  );
  const circleGroupIdsKey = useMemo(
    () => circleGroupIds.join(','),
    [circleGroupIds],
  );

  const proximityStateRef = useRef<
    Record<string, { within1Km: boolean; lastAlertAtMs: number | null }>
  >({});
  const membersRef = useRef<GroupMember[]>([]);
  const placesRef = useRef<SavedPlace[]>([]);
  const circleCreatedByRef = useRef<Record<string, string>>({});
  const prevCircleIdsRef = useRef<string[]>([]);
  const prevMemberBubbleIdsRef = useRef<string[]>([]);
  const legacyCircleClearedRef = useRef(false);
  const lastActiveIsoRef = useRef<string>(new Date().toISOString());
  const lastBackgroundedAtRef = useRef<number>(0);
  const prevConnectedRef = useRef<boolean>(connection.isConnected);
  const myLocationRef = useRef<LocationSnapshot | null>(null);
  const locSeqRef = useRef(0);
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
    const map: Record<string, string> = {};
    circleGroups.forEach((cg) => {
      if (cg.createdBy) map[cg.id] = cg.createdBy;
    });
    circleCreatedByRef.current = map;
  }, [circleGroups]);

  useEffect(() => {
    placesRef.current = places;
  }, [places]);

  useEffect(() => {
    myLocationRef.current = myLocation;
  }, [myLocation]);

  useEffect(() => {
    const timers = speechTimersRef.current;
    return () => {
      Object.values(timers).forEach(clearTimeout);
    };
  }, []);

  const setSpeechBubble = useCallback(
    (groupId: string, userId: string, bubble: SpeechBubbleMessage) => {
      const key = `${groupId}:${userId}`;
      setSpeechByKey((prev) => ({ ...prev, [key]: bubble }));
      const existing = speechTimersRef.current[key];
      if (existing) clearTimeout(existing);
      const delayMs = Math.max(500, bubble.expiresAtMs - Date.now() + 100);
      speechTimersRef.current[key] = setTimeout(() => {
        delete speechTimersRef.current[key];
        setSpeechByKey((prev) => {
          const cur = prev[key];
          if (!cur || cur !== bubble) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }, delayMs);
    },
    [],
  );

  const refreshGroups = useCallback(async () => {
    try {
      const allGroups = await fetchMyGroups();
      const pg = allGroups.find((g) => g.type === 'partner') ?? null;
      const cgs = allGroups.filter((g) => g.type === 'circle');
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
    } catch (err) {
      console.warn('[App] refreshGroups failed:', err);
    } finally {
      setGroupsLoaded(true);
    }
  }, []);

  const refreshPermissions = useCallback(async () => {
    try {
      const [loc, notif, overlay, batteryIgnored, usageGranted, vibSilent] = await Promise.all([
        Location.getForegroundPermissionsAsync(),
        Notifications.getPermissionsAsync(),
        FloatingAvatarBridge.hasOverlayPermission(),
        FloatingAvatarBridge.isIgnoringBatteryOptimizations(),
        FloatingAvatarBridge.hasUsageStatsPermission(),
        FloatingAvatarBridge.getVibrateInSilentMode(),
      ]);
      setPermissions({
        locationGranted: loc.status === 'granted',
        notificationsGranted: notif.status === 'granted',
        overlayGranted: overlay,
      });
      setBatteryOptIgnored(batteryIgnored);
      setUsageStatsGranted(usageGranted);
      setVibrateInSilentMode(vibSilent);
    } catch {
      // Non-fatal in non-native environments
    }
  }, []);

  const handleReceivedBuzzEvent = useCallback(
    (
      buzz: {
        id: string;
        groupId: string;
        fromUserId: string;
        pattern: BuzzPattern;
        message?: string | null;
        createdAt: string;
      },
      options: { vibrateOnAndroid?: boolean } = {},
    ) => {
      const groupType: GroupType =
        buzz.groupId === partnerGroup?.id ? 'partner' : 'circle';
      FloatingAvatarBridge.markBuzzSeen(buzz.id);
      const targetBubbleId =
        groupType === 'circle'
          ? `circle:${buzz.groupId}:${buzz.fromUserId}`
          : 'partner';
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
      setSpeechBubble(buzz.groupId, buzz.fromUserId, bubble);
      void FloatingAvatarBridge.showSpeechBubble(
        groupType,
        bubble.text,
        5000,
        targetBubbleId,
      );
      if (options.vibrateOnAndroid !== false && Platform.OS === 'android') {
        if (FloatingAvatarBridge.isNativeOverlayAvailable()) {
          void FloatingAvatarBridge.triggerBackgroundVibration(
            BUZZ_PATTERNS[buzz.pattern].vibrationMs,
            buzz.pattern === 'sos',
          );
        } else {
          void playBuzzFeedback(buzz.pattern);
        }
      }
      setActivityFeed((prev) => {
        if (prev.some((item) => item.id === buzz.id)) return prev;
        return [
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
        ];
      });
    },
    [partnerGroup?.id, setSpeechBubble],
  );

  // Coordinate Supabase auto-refresh with native overlay poller, re-check permissions & catch up on resume
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        FloatingAvatarBridge.setJsActive(true);
        void hydrateNativeRefreshedSession().finally(() => {
          if (isSupabaseConfigured()) {
            getSupabase().auth.startAutoRefresh();
          }
        });
        void refreshPermissions();
        const awayMs =
          lastBackgroundedAtRef.current > 0
            ? Date.now() - lastBackgroundedAtRef.current
            : 0;
        if (profile?.id) {
          void refreshGroups();
          if (awayMs > 2_000) {
            setResyncTick((t) => t + 1);
            const allGroupIds = [
              ...(partnerGroup?.id ? [partnerGroup.id] : []),
              ...circleGroupIds,
            ];
            if (allGroupIds.length > 0) {
              const sinceIso = lastActiveIsoRef.current;
              void fetchRecentBuzzes(allGroupIds, sinceIso)
                .then(async (missed) => {
                  for (const b of missed) {
                    if (
                      b.fromUserId === profile.id ||
                      !b.toUserIds.includes(profile.id)
                    ) {
                      continue;
                    }
                    const unseen = await claimBuzzOnce(b.id);
                    if (unseen) {
                      const ageMs = Date.now() - Date.parse(b.createdAt);
                      handleReceivedBuzzEvent(b, {
                        vibrateOnAndroid: Number.isFinite(ageMs) && ageMs < 45_000,
                      });
                    }
                  }
                })
                .catch(() => undefined);
            }
          }
        }
        setNowTick(Date.now());
      } else if (state === 'background' || state === 'inactive') {
        lastActiveIsoRef.current = new Date().toISOString();
        lastBackgroundedAtRef.current = Date.now();
        if (isSupabaseConfigured()) {
          getSupabase().auth.stopAutoRefresh();
        }
        FloatingAvatarBridge.setJsActive(false);
      }
    });
    return () => sub.remove();
  }, [
    refreshPermissions,
    refreshGroups,
    profile?.id,
    partnerGroup?.id,
    circleGroupIds,
    handleReceivedBuzzEvent,
  ]);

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
    FloatingAvatarBridge.setJsActive(true);
    const unsubConn = subscribeConnection((status) => {
      if (mounted) setConnection(status);
    });

    (async () => {
      try {
        await initOfflineQueue();
        await configureNotifications();
        await hydrateNativeRefreshedSession();
        await initAuth();
        if (isSupabaseConfigured()) {
          getSupabase().auth.startAutoRefresh();
        }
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
        // Check if cold-launched from tapping a buzz push notification
        const lastResp = await Notifications.getLastNotificationResponseAsync().catch(
          () => null,
        );
        const launchPayload = parseBuzzPayload(
          lastResp?.notification.request.content.data,
        );
        if (mounted && launchPayload) {
          const nextTab =
            launchPayload.groupType === 'circle' ? 'friends' : 'partner';
          if (launchPayload.groupType === 'circle' && launchPayload.groupId) {
            setSelectedCircleId(launchPayload.groupId);
          }
          setDashboardTab(nextTab);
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

  // Resync groups, realtime feeds & retry push token registration when back online or permissions granted
  const isPushTokenRegistered =
    pushTokenRegistered || Boolean(profile?.pushToken);

  useEffect(() => {
    const wasConnected = prevConnectedRef.current;
    prevConnectedRef.current = connection.isConnected;
    if (!wasConnected && connection.isConnected && profile?.id) {
      void refreshGroups();
      setResyncTick((t) => t + 1);
    }
  }, [connection.isConnected, profile?.id, refreshGroups]);

  useEffect(() => {
    if (
      !profile?.id ||
      isPushTokenRegistered ||
      !permissions.notificationsGranted ||
      !connection.isConnected
    ) {
      return;
    }
    let cancelled = false;
    void registerForPushNotifications()
      .then((token) => {
        if (!cancelled && token) setPushTokenRegistered(true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [
    profile?.id,
    isPushTokenRegistered,
    permissions.notificationsGranted,
    connection.isConnected,
  ]);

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
          navRef.navigate('MainTabs', {
            screen: 'Dashboard',
            params: { tab: nextTab },
          });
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
    return addBubbleDismissListener((bubbleType, groupId, memberId) => {
      if (!profile) return;
      if (bubbleType === 'circle' && groupId) {
        const hideKey = memberId ? `${groupId}:${memberId}` : groupId;
        setHiddenCircleBubbles((prev) => {
          const next = { ...prev, [hideKey]: true };
          void writeJSON(HIDDEN_CIRCLES_STORAGE_KEY, next);
          return next;
        });
        return;
      }
      const patch =
        bubbleType === 'partner'
          ? { floatingPartnerEnabled: false }
          : { floatingFriendsEnabled: false };
      void updateMyProfile(patch)
        .then(setProfile)
        .catch(() => undefined);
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

    let stopBattery: (() => void) | null = null;
    let stopFg: (() => void) | null = null;
    const unsubMyLoc = subscribeToMyLocation((sample) => {
      const seq = ++locSeqRef.current;
      void Promise.all([
        getBatterySnapshot(),
        FloatingAvatarBridge.getDeviceActivity(),
      ]).then(([bat, deviceActivity]) => {
        if (cancelled || seq !== locSeqRef.current) return;
        const nextMovement = classifyMovement(sample.speedMps, {
          accuracy: sample.accuracy,
          deviceActivity,
        });
        const prev = myLocationRef.current;
        if (prev) {
          const moved = haversineDistanceMeters(
            { lat: prev.lat, lng: prev.lng },
            { lat: sample.lat, lng: sample.lng },
          );
          if (
            moved < 3 &&
            prev.movementState === nextMovement &&
            prev.batteryLevel === bat.level &&
            prev.isCharging === bat.isCharging
          ) {
            return;
          }
        }
        setMyLocation({
          groupId: partnerGroupId ?? circleIds[0] ?? 'self',
          userId: profileId,
          lat: sample.lat,
          lng: sample.lng,
          accuracy: sample.accuracy,
          speedMps: sample.speedMps,
          movementState: nextMovement,
          batteryLevel: bat.level,
          isCharging: bat.isCharging,
          updatedAt: new Date(sample.timestamp).toISOString(),
        });
      });
    });

    void (async () => {
      try {
        await setTrackingTargets(targets);
      } catch (err) {
        console.warn('[App] setTrackingTargets failed:', err);
      }
      if (cancelled) return;
      try {
        const stop = await startBatteryMonitoring();
        if (cancelled) stop();
        else stopBattery = stop;
      } catch {
        // non-fatal
      }
      if (cancelled) return;
      try {
        const stop = await startForegroundTracking();
        if (cancelled) stop();
        else stopFg = stop;
      } catch (err) {
        console.warn('[App] startForegroundTracking failed:', err);
      }
      if (cancelled) return;
      if (targets.length > 0) {
        void startBackgroundTracking().catch((err) =>
          console.warn('[App] startBackgroundTracking failed:', err),
        );
      } else {
        void stopBackgroundTracking().catch(() => undefined);
      }
    })();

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

  // Keep OS geofences strictly synced with places in non-paused groups
  useEffect(() => {
    if (!onboarded || !profile) return;
    const allowedGroupIds = new Set<string>();
    if (partnerGroup?.id && profile.shareWithPartner) {
      allowedGroupIds.add(partnerGroup.id);
    }
    if (profile.shareWithFriends) {
      circleGroupIds.forEach((cid) => allowedGroupIds.add(cid));
    }
    const allowedPlaces = places.filter(
      (p) => p.alertsEnabled && allowedGroupIds.has(p.groupId),
    );
    void registerGeofences(allowedPlaces).catch((err) =>
      console.warn('[App] registerGeofences failed:', err),
    );
  }, [
    onboarded,
    profile,
    places,
    partnerGroup?.id,
    circleGroupIds,
  ]);

  // Subscribe to partner & all circle realtime streams
  useEffect(() => {
    const profileId = profile?.id;
    const partnerGroupId = partnerGroup?.id ?? null;
    const circleIds = circleGroupIdsKey ? circleGroupIdsKey.split(',') : [];
    if (!profileId) return;
    let cancelled = false;
    const unsubs: Array<() => void> = [];
    const groupIds: string[] = [];

    if (partnerGroupId) {
      groupIds.push(partnerGroupId);
      unsubs.push(
        subscribeToGroupMembers(partnerGroupId, (members) => {
          if (cancelled) return;
          if (!members.some((m) => m.userId === profileId)) {
            void refreshGroups();
            return;
          }
          setPartnerMembers(members);
        }),
        subscribeToGroupLocations(partnerGroupId, (locs) => {
          if (!cancelled) setPartnerLocations(locs);
        }),
        subscribeToStatuses(partnerGroupId, (statuses) => {
          if (!cancelled) setPartnerStatuses(statuses);
        }),
      );
      void fetchStatuses(partnerGroupId)
        .then((s) => {
          if (!cancelled) setPartnerStatuses(s);
        })
        .catch(() => undefined);
    } else {
      setPartnerLocations([]);
      setPartnerStatuses([]);
    }

    if (circleIds.length > 0) {
      const circleSet = new Set(circleIds);
      setCircleLocationsByGroup((prev) => {
        const next: Record<string, LocationSnapshot[]> = {};
        for (const k of Object.keys(prev)) {
          if (circleSet.has(k)) next[k] = prev[k];
        }
        return next;
      });
      setCircleStatusesByGroup((prev) => {
        const next: Record<string, UserStatus[]> = {};
        for (const k of Object.keys(prev)) {
          if (circleSet.has(k)) next[k] = prev[k];
        }
        return next;
      });
      for (const cid of circleIds) {
        groupIds.push(cid);
        unsubs.push(
          subscribeToGroupMembers(cid, (members) => {
            if (cancelled) return;
            // Refresh groups if removed OR if the creator left (triggering ownership transfer)
            const knownCreator = circleCreatedByRef.current[cid];
            if (
              !members.some((m) => m.userId === profileId) ||
              (knownCreator && !members.some((m) => m.userId === knownCreator))
            ) {
              void refreshGroups();
              return;
            }
            setCircleMembersByGroup((prev) => ({ ...prev, [cid]: members }));
          }),
          subscribeToGroupLocations(cid, (locs) => {
            if (!cancelled) {
              setCircleLocationsByGroup((prev) => ({ ...prev, [cid]: locs }));
            }
          }),
          subscribeToStatuses(cid, (statuses) => {
            if (!cancelled) {
              setCircleStatusesByGroup((prev) => ({ ...prev, [cid]: statuses }));
            }
          }),
        );
        void fetchStatuses(cid)
          .then((statuses) => {
            if (!cancelled) {
              setCircleStatusesByGroup((prev) => ({ ...prev, [cid]: statuses }));
            }
          })
          .catch(() => undefined);
      }
    } else {
      setCircleLocationsByGroup({});
      setCircleStatusesByGroup({});
    }

    if (groupIds.length > 0) {
      // Live profile updates (partner or circle member changed their animal/color/name)
      unsubs.push(
        subscribeToProfileChanges((changedUserId) => {
          if (cancelled || changedUserId === profileId) return;
          if (partnerGroupId) {
            void fetchGroupMembers(partnerGroupId)
              .then((m) => {
                if (!cancelled) setPartnerMembers(m);
              })
              .catch(() => undefined);
          }
          circleIds.forEach((cid) => {
            void fetchGroupMembers(cid)
              .then((members) => {
                if (!cancelled) {
                  setCircleMembersByGroup((prev) => ({ ...prev, [cid]: members }));
                }
              })
              .catch(() => undefined);
          });
        }),
      );

      // Saved places & place arrival/departure alerts
      void Promise.all(groupIds.map((gid) => fetchPlaces(gid)))
        .then((all) => {
          if (!cancelled) setPlaces(all.flat());
        })
        .catch(() => undefined);

      for (const gid of groupIds) {
        unsubs.push(
          subscribeToPlaces(gid, (groupPlaces) => {
            if (cancelled) return;
            setPlaces((prev) => [
              ...prev.filter((p) => p.groupId !== gid),
              ...groupPlaces,
            ]);
          }),
          subscribeToPlaceEvents(gid, (ev) => {
            if (cancelled) return;
            const member =
              membersRef.current.find(
                (m) => m.userId === ev.userId && m.groupId === gid,
              ) ?? membersRef.current.find((m) => m.userId === ev.userId);
            const place = placesRef.current.find((p) => p.id === ev.placeId);
            const actorName = member?.profile?.displayName ?? 'Someone';
            const placeName = place?.name ?? 'a saved place';
            const groupType: GroupType =
              gid === partnerGroupId ? 'partner' : 'circle';
            const targetBubbleId =
              groupType === 'circle' ? `circle:${gid}:${ev.userId}` : 'partner';
            const bubble = createPlaceSpeechBubble(
              actorName,
              placeName,
              ev.eventType,
            );
            if (ev.userId !== profileId && place?.alertsEnabled !== false) {
              setSpeechBubble(gid, ev.userId, bubble);
              void FloatingAvatarBridge.showSpeechBubble(
                groupType,
                bubble.text,
                5000,
                targetBubbleId,
              );
              const title = place ? `${place.icon} ${place.name}` : 'Place alert';
              void showLocalNotification(
                title,
                describePlaceEvent(ev, actorName, placeName),
                'placesAlerts',
              ).catch(() => undefined);
            }
            setActivityFeed((prev) => {
              if (prev.some((item) => item.id === ev.id)) return prev;
              return [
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
              ];
            });
          }),
        );
      }

      // Incoming buzzes (realtime + push notification listeners)
      unsubs.push(
        subscribeToIncomingBuzzes(
          groupIds,
          profileId,
          (buzz) => {
            if (!cancelled) handleReceivedBuzzEvent(buzz);
          },
          { vibrate: Platform.OS !== 'android' },
        ),
        addBuzzNotificationListeners((payload, source) => {
          if (cancelled) return;
          if (source === 'opened') {
            const nextTab =
              payload.groupType === 'circle' ? 'friends' : 'partner';
            if (payload.groupType === 'circle' && payload.groupId) {
              setSelectedCircleId(payload.groupId);
            }
            setDashboardTab(nextTab);
            if (navRef.isReady()) {
              navRef.navigate('MainTabs', {
                screen: 'Dashboard',
                params: { tab: nextTab },
              });
            }
            return;
          }
          const bubble = createBuzzSpeechBubble(
            payload.fromName,
            payload.pattern,
            payload.message,
          );
          if (payload.groupId && payload.fromUserId) {
            setSpeechBubble(payload.groupId, payload.fromUserId, bubble);
          }
          const targetBubbleId =
            payload.groupType === 'circle' && payload.groupId
              ? payload.fromUserId
                ? `circle:${payload.groupId}:${payload.fromUserId}`
                : `circle:${payload.groupId}`
              : 'partner';
          void FloatingAvatarBridge.showSpeechBubble(
            payload.groupType,
            payload.speechText,
            5000,
            targetBubbleId,
          );
        }),
      );
    } else {
      setPlaces([]);
    }

    return () => {
      cancelled = true;
      unsubs.forEach((u) => u());
    };
  }, [
    profile?.id,
    partnerGroup?.id,
    circleGroupIdsKey,
    resyncTick,
    setSpeechBubble,
    refreshGroups,
    handleReceivedBuzzEvent,
    navRef,
  ]);

  // Build Partner & Friend DashboardPerson view models
  const buildPerson = useCallback(
    (
      member: GroupMember,
      groupType: GroupType,
      groupId: string,
      locs: LocationSnapshot[],
      statuses: UserStatus[],
    ): DashboardPerson => {
      const loc = locs.find((l) => l.userId === member.userId) ?? null;
      const rawStatus = statuses.find((s) => s.userId === member.userId) ?? null;
      const status =
        rawStatus && isStatusActive(rawStatus, nowTick) ? rawStatus : null;
      const rawSpeech = speechByKey[`${groupId}:${member.userId}`] ?? null;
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

      const rawStale = loc ? isLocationStale(loc.updatedAt, nowTick) : false;
      const statusRecent =
        status != null &&
        Number.isFinite(Date.parse(status.updatedAt)) &&
        nowTick - Date.parse(status.updatedAt) <= 5 * 60 * 1000;
      const stale = rawStale && !statusRecent;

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
    [myLocation, profile?.distanceUnit, speechByKey, nowTick],
  );

  const partnerPerson = useMemo<DashboardPerson | null>(() => {
    if (!profile || !partnerGroup) return null;
    const other = partnerMembers.find((m) => m.userId !== profile.id);
    if (!other) return null;
    return buildPerson(
      other,
      'partner',
      partnerGroup.id,
      partnerLocations,
      partnerStatuses,
    );
  }, [
    profile,
    partnerGroup,
    partnerMembers,
    partnerLocations,
    partnerStatuses,
    buildPerson,
  ]);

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
        .map((m) => buildPerson(m, 'circle', cg.id, locs, statuses));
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

  // Guarantee a distinct floating mascot animal for EVERY circle member across all circles
  const memberWidgetAvatars = useMemo<Record<string, AvatarConfig>>(() => {
    const out: Record<string, AvatarConfig> = {};
    if (!profile) return out;
    const used = new Set<AnimalId>([profile.partnerAvatar.animal]);
    circleGroups.forEach((cg) => {
      const others = [...(friendsByCircle[cg.id] ?? [])].sort((a, b) =>
        a.userId.localeCompare(b.userId),
      );
      others.forEach((friend) => {
        const key = `${cg.id}:${friend.userId}`;
        const preferred = ANIMALS[friend.animal] ? friend.animal : undefined;
        const picked = pickDistinctAnimal(used, preferred);
        const color =
          picked === friend.animal && friend.color
            ? friend.color
            : ANIMALS[picked].defaultColor;
        out[key] = { animal: picked, color };
        used.add(picked);
      });
    });
    return out;
  }, [profile, circleGroups, friendsByCircle]);

  const settingsCircles = useMemo<CircleSettingsItem[]>(
    () =>
      circleGroups.map((cg) => {
        const av = circleAvatarsByGroup[cg.id] ?? {
          animal: 'shiba',
          color: ANIMALS.shiba.defaultColor,
        };
        const circleEnabled = Boolean(
          profile?.floatingFriendsEnabled && !hiddenCircleBubbles[cg.id],
        );
        const members = (friendsByCircle[cg.id] ?? []).map((f) => {
          const mKey = `${cg.id}:${f.userId}`;
          const mAv = memberWidgetAvatars[mKey] ?? {
            animal: f.animal,
            color: f.color ?? ANIMALS[f.animal].defaultColor,
          };
          return {
            userId: f.userId,
            displayName: f.displayName,
            avatar: mAv,
            floatingEnabled: Boolean(circleEnabled && !hiddenCircleBubbles[mKey]),
          };
        });
        return {
          id: cg.id,
          name: cg.name || 'Friend Circle',
          avatar: av,
          floatingEnabled: circleEnabled,
          memberCount: (circleMembersByGroup[cg.id] ?? []).length,
          members,
        };
      }),
    [
      circleGroups,
      circleAvatarsByGroup,
      circleMembersByGroup,
      friendsByCircle,
      memberWidgetAvatars,
      profile?.floatingFriendsEnabled,
      hiddenCircleBubbles,
    ],
  );

  // Evaluate ~1 km proximity speech bubbles for Partner and ALL Friend Circles (baseline-safe, deduped per user)
  useEffect(() => {
    if (!profile) return;
    const unit = profile.distanceUnit;
    const evaluatedUsers = new Set<string>();
    const checkPerson = (
      person: DashboardPerson,
      groupType: GroupType,
      groupId: string,
    ) => {
      if (person.distanceMeters == null) return;
      if (evaluatedUsers.has(person.userId)) return;
      evaluatedUsers.add(person.userId);
      const proxKey = person.userId;
      const prev = proximityStateRef.current[proxKey];
      if (!prev) {
        // Baseline initial distance without firing a false arrival alert on app open
        proximityStateRef.current[proxKey] = {
          within1Km: person.distanceMeters <= 1000,
          lastAlertAtMs: null,
        };
        return;
      }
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
        setSpeechBubble(groupId, person.userId, bubble);
        const targetBubbleId =
          groupType === 'circle'
            ? `circle:${groupId}:${person.userId}`
            : 'partner';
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
    setSpeechBubble,
  ]);

  const circlesBuzzKey = useMemo(
    () =>
      circleGroups
        .map(
          (cg) =>
            `${cg.id}:${cg.name ?? ''}:${(friendsByCircle[cg.id] ?? []).map((f) => f.userId).join(',')}`,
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
      name: cg.name || 'Friend Circle',
      userIds: (friendsByCircle[cg.id] ?? []).map((f) => f.userId),
    }));
    const trackedTargets: Array<{
      holderKey: string;
      groupId: string;
      userId: string;
      name: string;
      isPartner: boolean;
    }> = [];
    if (partnerGroupId && partnerUserId) {
      trackedTargets.push({
        holderKey: 'partner',
        groupId: partnerGroupId,
        userId: partnerUserId,
        name: partnerPerson?.displayName ?? 'Partner',
        isPartner: true,
      });
    }
    circleGroups.forEach((cg) => {
      (friendsByCircle[cg.id] ?? []).forEach((f) => {
        trackedTargets.push({
          holderKey: `circle:${cg.id}:${f.userId}`,
          groupId: cg.id,
          userId: f.userId,
          name: f.displayName,
          isPartner: false,
        });
      });
    });
    const shareGroupIds: string[] = [];
    if (partnerGroupId && profile?.shareWithPartner !== false) {
      shareGroupIds.push(partnerGroupId);
    }
    if (profile?.shareWithFriends !== false) {
      circleGroups.forEach((cg) => shareGroupIds.push(cg.id));
    }
    const activeCirclePayload =
      circlesPayload.find((c) => c.groupId === circleGroup?.id) ??
      circlesPayload[0] ??
      null;

    let cancelled = false;
    const sync = async (overrideSession?: {
      access_token?: string;
      refresh_token?: string | null;
    } | null) => {
      try {
        let accessToken = overrideSession?.access_token;
        let refreshToken = overrideSession?.refresh_token ?? null;
        if (!accessToken) {
          const { data } = await getSupabase().auth.getSession();
          accessToken = data.session?.access_token;
          refreshToken = data.session?.refresh_token ?? null;
        }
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
          trackedTargets,
          shareGroupIds,
        });
      } catch (err) {
        console.warn('[App] syncBuzzContext error:', err);
      }
    };

    void sync();
    const { data: authSub } = getSupabase().auth.onAuthStateChange(
      (event, session) => {
        if (
          event === 'TOKEN_REFRESHED' ||
          event === 'SIGNED_IN' ||
          event === 'INITIAL_SESSION'
        ) {
          void sync(session);
        }
      },
    );
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void sync();
      }
    });

    return () => {
      cancelled = true;
      authSub.subscription.unsubscribe();
      appStateSub.remove();
    };
  }, [
    profile?.id,
    profile?.shareWithPartner,
    profile?.shareWithFriends,
    partnerGroup?.id,
    partnerPerson?.userId,
    partnerPerson?.displayName,
    circleGroup?.id,
    circlesBuzzKey,
  ]);

  const myPartnerStatus = useMemo(() => {
    const s = partnerStatuses.find((st) => st.userId === profile?.id) ?? null;
    return s && isStatusActive(s, nowTick) ? s : null;
  }, [partnerStatuses, profile?.id, nowTick]);
  const myFriendsStatus = useMemo(() => {
    const s = circleStatuses.find((st) => st.userId === profile?.id) ?? null;
    return s && isStatusActive(s, nowTick) ? s : null;
  }, [circleStatuses, profile?.id, nowTick]);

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

  // Sync Android floating bubbles: 1 Partner widget + 1 distinct animal widget PER Circle Member (with full Partner parity!)
  useEffect(() => {
    if (!profile || !groupsLoaded) return;

    // One-time cleanup of legacy un-scoped 'circle' & per-circle 'circle:<gid>' widgets
    if (!legacyCircleClearedRef.current) {
      legacyCircleClearedRef.current = true;
      void FloatingAvatarBridge.hideBubble('circle', 'circle');
      circleGroups.forEach((cg) => {
        void FloatingAvatarBridge.hideBubble('circle', `circle:${cg.id}`);
      });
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

    // Build current per-member circle bubble IDs and hide any member/circle that left or was removed
    const currentCircleIds = circleGroups.map((cg) => cg.id);
    const currentMemberBubbleIds: string[] = [];
    circleGroups.forEach((cg) => {
      (friendsByCircle[cg.id] ?? []).forEach((f) => {
        currentMemberBubbleIds.push(`circle:${cg.id}:${f.userId}`);
      });
    });

    const currentCircleSet = new Set(currentCircleIds);
    prevCircleIdsRef.current.forEach((oldId) => {
      if (!currentCircleSet.has(oldId)) {
        void FloatingAvatarBridge.hideBubble('circle', `circle:${oldId}`);
      }
    });
    prevCircleIdsRef.current = currentCircleIds;

    const currentMemberSet = new Set(currentMemberBubbleIds);
    prevMemberBubbleIdsRef.current.forEach((oldBubbleId) => {
      if (!currentMemberSet.has(oldBubbleId)) {
        void FloatingAvatarBridge.hideBubble('circle', oldBubbleId);
      }
    });
    prevMemberBubbleIdsRef.current = currentMemberBubbleIds;

    // Update EVERY Friend Circle member's own independent floating mascot with full Partner features!
    circleGroups.forEach((cg) => {
      const otherFriends = friendsByCircle[cg.id] ?? [];
      otherFriends.forEach((friend) => {
        const mKey = `${cg.id}:${friend.userId}`;
        const bubbleId = `circle:${cg.id}:${friend.userId}`;
        const av = memberWidgetAvatars[mKey] ?? {
          animal: friend.animal,
          color: friend.color ?? ANIMALS[friend.animal].defaultColor,
        };
        const memberVisible = Boolean(
          profile.floatingFriendsEnabled &&
            !hiddenCircleBubbles[cg.id] &&
            !hiddenCircleBubbles[mKey],
        );
        const friendThoughtParts = friend.status
          ? [friend.status.emoji?.trim(), friend.status.message?.trim()].filter(
              Boolean,
            )
          : [];
        const friendThoughtText =
          friendThoughtParts.length > 0
            ? friendThoughtParts.join(' ').slice(0, 80)
            : null;
        void FloatingAvatarBridge.updateBubble({
          bubbleType: 'circle',
          bubbleId,
          visible: memberVisible,
          animal: av.animal,
          accentColor: av.color,
          label: friend.displayName,
          batteryLevel: friend.location?.batteryLevel ?? null,
          isCharging: friend.location?.isCharging ?? false,
          moodEmoji: friend.status?.emoji ?? null,
          reaction: friend.reaction ?? 'idle',
          speechText: friend.speechBubble?.text ?? null,
          thoughtText: friendThoughtText,
        });
      });
    });
  }, [
    profile,
    groupsLoaded,
    partnerPerson,
    partnerThoughtText,
    circleGroups,
    friendsByCircle,
    memberWidgetAvatars,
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
    // Also check every existing member's animal in this circle so every member gets a unique mascot!
    try {
      const existingMembers = await fetchGroupMembers(newGroupId);
      existingMembers.forEach((m) => {
        if (m.userId === profile.id) return;
        const a = m.avatarAnimal ?? m.profile?.friendAvatar.animal;
        if (a && ANIMALS[a]) used.add(a);
      });
    } catch {
      // non-fatal
    }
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
        const now = Date.now();
        setLastNormalBuzzAtMsByGroup((prev) => ({ ...prev, [group.id]: now }));
      }
    },
    [partnerGroup, circleGroups, circleGroup, friendsByCircle, partnerPerson],
  );

  // Listen for native floating bubble taps to send a quick short buzz to the exact friend or partner
  useEffect(() => {
    return addFloatingAvatarListener((ev) => {
      if (ev.event === 'tap') {
        const target: 'circle' | string[] =
          ev.bubbleType === 'circle'
            ? ev.memberId
              ? [ev.memberId]
              : 'circle'
            : partnerPerson
              ? [partnerPerson.userId]
              : [];
        void handleSendBuzz(
          ev.bubbleType,
          'short',
          target,
          ev.groupId ?? undefined,
        )
          .then(() => {
            const name =
              ev.bubbleType === 'partner'
                ? partnerPerson?.displayName
                : ev.groupId && ev.memberId
                  ? (friendsByCircle[ev.groupId] ?? []).find(
                      (f) => f.userId === ev.memberId,
                    )?.displayName
                  : null;
            const first = name?.trim().split(/\s+/)[0];
            void FloatingAvatarBridge.showSpeechBubble(
              ev.bubbleType,
              first ? `Buzzed ${first}! 🐾` : 'Buzzed! 🐾',
              2000,
              ev.bubbleId,
            );
          })
          .catch(() => {
            // Ignore BuzzCooldownError / unpaired errors on rapid playful taps
          });
      }
    });
  }, [handleSendBuzz, partnerPerson, friendsByCircle]);

  const applyOptimisticStatus = useCallback(
    (
      groupType: GroupType,
      groupId: string,
      nextStatus: UserStatus | null,
    ) => {
      if (!profile) return;
      const updateList = (prev: UserStatus[]) => {
        const filtered = prev.filter((s) => s.userId !== profile.id);
        return nextStatus ? [nextStatus, ...filtered] : filtered;
      };
      if (groupType === 'partner') {
        setPartnerStatuses(updateList);
      } else {
        setCircleStatusesByGroup((prev) => ({
          ...prev,
          [groupId]: updateList(prev[groupId] ?? []),
        }));
      }
    },
    [profile],
  );

  const handleSelectStatusPreset = useCallback(
    async (groupType: GroupType, preset: QuickStatusPreset) => {
      const group = groupType === 'partner' ? partnerGroup : circleGroup;
      if (!group || !profile) return;
      const now = Date.now();
      applyOptimisticStatus(groupType, group.id, {
        groupId: group.id,
        userId: profile.id,
        presetKey: preset.key,
        emoji: preset.emoji,
        message: preset.label,
        expiresAt: new Date(now + 4 * 60 * 60 * 1000).toISOString(),
        updatedAt: new Date(now).toISOString(),
      });
      try {
        const saved = await setStatus([group.id], {
          presetKey: preset.key,
          emoji: preset.emoji,
          message: preset.label,
        });
        if (saved[0]) applyOptimisticStatus(groupType, group.id, saved[0]);
      } catch (err) {
        Alert.alert(
          'Status Failed',
          err instanceof Error ? err.message : 'Could not update your status.',
        );
      }
    },
    [partnerGroup, circleGroup, profile, applyOptimisticStatus],
  );

  const handleSendCustomStatus = useCallback(
    async (groupType: GroupType, message: string, emoji: string) => {
      const group = groupType === 'partner' ? partnerGroup : circleGroup;
      if (!group || !profile) return;
      const now = Date.now();
      applyOptimisticStatus(groupType, group.id, {
        groupId: group.id,
        userId: profile.id,
        presetKey: null,
        emoji,
        message,
        expiresAt: new Date(now + 4 * 60 * 60 * 1000).toISOString(),
        updatedAt: new Date(now).toISOString(),
      });
      try {
        const saved = await setStatus([group.id], {
          presetKey: null,
          emoji,
          message,
        });
        if (saved[0]) applyOptimisticStatus(groupType, group.id, saved[0]);
      } catch (err) {
        Alert.alert(
          'Status Failed',
          err instanceof Error ? err.message : 'Could not update your status.',
        );
        throw err;
      }
    },
    [partnerGroup, circleGroup, profile, applyOptimisticStatus],
  );

  const handleClearStatus = useCallback(
    async (groupType: GroupType) => {
      const group = groupType === 'partner' ? partnerGroup : circleGroup;
      if (!group) return;
      applyOptimisticStatus(groupType, group.id, null);
      try {
        await clearStatus([group.id]);
      } catch (err) {
        Alert.alert(
          'Status Failed',
          err instanceof Error ? err.message : 'Could not clear your status.',
        );
      }
    },
    [partnerGroup, circleGroup, applyOptimisticStatus],
  );

  const handleOpenDirections = useCallback((lat: number, lng: number) => {
    const url = buildGoogleMapsDirectionsUrl(lat, lng);
    void Linking.openURL(url);
  }, []);

  const handleAddPlace = useCallback(
    async (payload: NewPlacePayload) => {
      const group =
        (payload.groupId
          ? [partnerGroup, ...circleGroups].find(
              (g): g is Group => Boolean(g && g.id === payload.groupId),
            )
          : null) ??
        (payload.groupType === 'partner' ? partnerGroup : circleGroup);
      if (!group) {
        throw new Error(
          payload.groupType === 'partner'
            ? 'Pair with a partner first before saving a Partner place.'
            : 'Join or create a Friend Circle first before saving a Circle place.',
        );
      }
      await createPlace({
        groupId: group.id,
        name: payload.name,
        icon: payload.icon,
        lat: payload.lat,
        lng: payload.lng,
        radiusMeters: payload.radiusMeters,
        alertsEnabled: payload.alertsEnabled,
      });
    },
    [partnerGroup, circleGroups, circleGroup],
  );

  const handleProfilePatch = useCallback(
    async (patch: Partial<UserProfile>) => {
      if (!profile) return;
      const safePatch: Partial<UserProfile> = { ...patch };
      // Ensure Postgres profiles_distinct_animals constraint never rejects partner avatar changes
      if (
        safePatch.partnerAvatar &&
        !safePatch.friendAvatar &&
        safePatch.partnerAvatar.animal === profile.friendAvatar.animal
      ) {
        const used = new Set<AnimalId>([safePatch.partnerAvatar.animal]);
        const fallbackAnimal = pickDistinctAnimal(used);
        safePatch.friendAvatar = {
          animal: fallbackAnimal,
          color: ANIMALS[fallbackAnimal].defaultColor,
        };
      }
      try {
        const updated = await updateMyProfile(safePatch);
        setProfile(updated);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Could not update settings.';
        Alert.alert('Update Failed', message);
        throw err;
      }
    },
    [profile],
  );

  const handleToggleCircleFloating = useCallback(
    (groupId: string, enabled: boolean) => {
      const turningOnFromMasterOff = Boolean(
        enabled && profile && !profile.floatingFriendsEnabled,
      );
      setHiddenCircleBubbles((prev) => {
        const next: Record<string, boolean> = { ...prev };
        if (turningOnFromMasterOff) {
          // Keep other circles hidden when enabling a single circle from master-off state
          circleGroups.forEach((cg) => {
            if (cg.id !== groupId) {
              next[cg.id] = true;
            }
          });
        }
        next[groupId] = !enabled;
        void writeJSON(HIDDEN_CIRCLES_STORAGE_KEY, next);
        return next;
      });
      if (turningOnFromMasterOff) {
        void updateMyProfile({ floatingFriendsEnabled: true })
          .then(setProfile)
          .catch(() => undefined);
      }
    },
    [profile, circleGroups],
  );

  const handleToggleCircleMemberFloating = useCallback(
    (groupId: string, userId: string, enabled: boolean) => {
      const mKey = `${groupId}:${userId}`;
      setHiddenCircleBubbles((prev) => {
        const next = { ...prev, [mKey]: !enabled };
        void writeJSON(HIDDEN_CIRCLES_STORAGE_KEY, next);
        return next;
      });
    },
    [],
  );

  const handleToggleVibrateInSilentMode = useCallback((enabled: boolean) => {
    setVibrateInSilentMode(enabled);
    void FloatingAvatarBridge.setVibrateInSilentMode(enabled);
  }, []);

  const handleTestBuzzVibration = useCallback(() => {
    if (Platform.OS === 'android' && FloatingAvatarBridge.isNativeOverlayAvailable()) {
      void FloatingAvatarBridge.testBuzzVibration();
    } else {
      void playBuzzFeedback('heartbeat');
    }
  }, []);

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
        if (
          circleGroups[0]?.id === groupId &&
          avatar.animal !== profile.partnerAvatar.animal
        ) {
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
      try {
        await leaveGroup(groupId);
        void FloatingAvatarBridge.hideBubble('circle', `circle:${groupId}`);
        setHiddenCircleBubbles((prev) => {
          if (!(groupId in prev)) return prev;
          const next = { ...prev };
          delete next[groupId];
          void writeJSON(HIDDEN_CIRCLES_STORAGE_KEY, next);
          return next;
        });
        setActivityFeed((prev) => prev.filter((item) => item.groupId !== groupId));
        proximityStateRef.current = {};
        await refreshGroups();
      } catch (err) {
        Alert.alert(
          'Could Not Leave Circle',
          err instanceof Error ? err.message : 'Please try again.',
        );
      }
    },
    [refreshGroups],
  );

  const handleUnpairPartner = useCallback(async () => {
    if (!partnerGroup) return;
    const oldId = partnerGroup.id;
    try {
      await leaveGroup(oldId);
      setActivityFeed((prev) => prev.filter((item) => item.groupId !== oldId));
      proximityStateRef.current = {};
      await refreshGroups();
    } catch (err) {
      Alert.alert(
        'Could Not Unpair',
        err instanceof Error ? err.message : 'Please try again.',
      );
    }
  }, [partnerGroup, refreshGroups]);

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

  const activeGroupIdForCooldown =
    dashboardTab === 'partner' ? partnerGroup?.id : circleGroup?.id;
  const activeLastNormalBuzzAtMs = activeGroupIdForCooldown
    ? (lastNormalBuzzAtMsByGroup[activeGroupIdForCooldown] ?? null)
    : null;

  // IMPORTANT: Keep all hooks ABOVE any conditional early return (React Rules of Hooks)
  const mainTabsCtxValue = useMemo<MainTabsContextValue | null>(() => {
    if (!profile) return null;
    return {
      dashboardTab,
      setDashboardTab,
      mapFocusUserId,
      setMapFocusUserId,
      profile,
      groupsLoaded,
      hasPartnerGroup: Boolean(partnerGroup),
      connection,
      myLocation,
      partnerGroup,
      circleGroup,
      circleGroups,
      circleGroupIds,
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
      lastNormalBuzzAtMs: activeLastNormalBuzzAtMs,
      overlayPermissionGranted: permissions.overlayGranted,
      batteryOptimizationIgnored: batteryOptIgnored,
      pushTokenRegistered: isPushTokenRegistered,
      usageStatsGranted,
      vibrateInSilentMode,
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
      onToggleCircleMemberFloating: handleToggleCircleMemberFloating,
      onToggleVibrateInSilentMode: handleToggleVibrateInSilentMode,
      onTestBuzzVibration: handleTestBuzzVibration,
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
      onOpenAutoStartSettings: () => {
        void FloatingAvatarBridge.openOemAutoStartSettings();
      },
      onRequestUsageStatsPermission: () => {
        void FloatingAvatarBridge.requestUsageStatsPermission().then(
          refreshPermissions,
        );
      },
      onUnpairPartner: handleUnpairPartner,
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
    groupsLoaded,
    connection,
    myLocation,
    partnerGroup,
    circleGroup,
    circleGroups,
    circleGroupIds,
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
    activeLastNormalBuzzAtMs,
    permissions.overlayGranted,
    batteryOptIgnored,
    usageStatsGranted,
    vibrateInSilentMode,
    isCircleCreator,
    handleRemoveCircleMember,
    handleToggleCircleFloating,
    handleToggleCircleMemberFloating,
    handleToggleVibrateInSilentMode,
    handleTestBuzzVibration,
    handleChangeCircleAvatar,
    handleLeaveCircleById,
    handleUnpairPartner,
    handleSelectStatusPreset,
    handleSendCustomStatus,
    handleClearStatus,
    handleOpenDirections,
    handleAddPlace,
    handleProfilePatch,
    isPushTokenRegistered,
    handleSendBuzz,
    navRef,
    refreshPermissions,
  ]);

  const pairingCtxValue = useMemo<PairingContextValue>(
    () => ({
      partnerGroup,
      partnerMemberName: partnerPerson?.displayName ?? null,
      circleGroup,
      circleGroups,
      circleMemberCount: circleMembers.length,
      circleMemberCounts,
      circleAvatars: circleAvatarsByGroup,
      activeInviteCode,
      isLoading: pairingBusy,
      errorMessage: pairingError,
      onGenerateInvite: handleGenerateInvite,
      onRedeemInvite: handleRedeemInvite,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      partnerGroup,
      partnerPerson?.displayName,
      circleGroup,
      circleGroups,
      circleMembers.length,
      circleMemberCounts,
      circleAvatarsByGroup,
      activeInviteCode,
      pairingBusy,
      pairingError,
    ],
  );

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
              permissions={{
                ...permissions,
                batteryGranted: batteryOptIgnored,
              }}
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
              onRequestBatteryPermission={async () => {
                await FloatingAvatarBridge.requestIgnoreBatteryOptimizations();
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
            <PairingContext.Provider value={pairingCtxValue}>
              <NavigationContainer ref={navRef}>
                <Stack.Navigator screenOptions={{ headerShown: false }}>
                  <Stack.Screen name="MainTabs" component={MainTabsHost} />
                  <Stack.Screen
                    name="Pairing"
                    component={PairingScreenRoute}
                    options={{ presentation: 'modal' }}
                  />
                </Stack.Navigator>
              </NavigationContainer>
            </PairingContext.Provider>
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
