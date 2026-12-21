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
  const bubbleId =
    payload.groupType === 'circle' && payload.groupId
      ? `circle:${payload.groupId}`
      : 'partner';
  await FloatingAvatarBridge.showSpeechBubble(
    payload.groupType,
    payload.speechText,
    5000,
    bubbleId,
  );
  if (payload.vibrationMs?.length) {
    await FloatingAvatarBridge.triggerBackgroundVibration(payload.vibrationMs);
  }
});

void registerBackgroundNotificationTask();

registerRootComponent(App);
