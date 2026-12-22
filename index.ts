import 'react-native-gesture-handler';
import { registerRootComponent } from 'expo';

// Register expo-task-manager background location, geofencing & notification tasks at module scope
import './src/services/locationService';
import {
  registerBackgroundNotificationTask,
  setBackgroundBuzzHandler,
} from './src/services/notificationService';
import { FloatingAvatarBridge } from './src/native/FloatingAvatarBridge';
import App from './App';

setBackgroundBuzzHandler(async (payload) => {
  if (payload.buzzId && !(await FloatingAvatarBridge.claimBuzzIfUnseen(payload.buzzId))) {
    return;
  }
  await FloatingAvatarBridge.restoreBubblesIfEnabled();
  const bubbleId =
    payload.groupType === 'circle' && payload.groupId
      ? payload.fromUserId
        ? `circle:${payload.groupId}:${payload.fromUserId}`
        : `circle:${payload.groupId}`
      : 'partner';
  await FloatingAvatarBridge.showSpeechBubble(
    payload.groupType,
    payload.speechText,
    5000,
    bubbleId,
  );
  if (payload.vibrationMs?.length) {
    await FloatingAvatarBridge.triggerBackgroundVibration(
      payload.vibrationMs,
      payload.pattern === 'sos',
    );
  }
});

void registerBackgroundNotificationTask();

registerRootComponent(App);
