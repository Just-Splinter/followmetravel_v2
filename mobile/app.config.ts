import type { ExpoConfig } from 'expo/config';

/**
 * Follow Me Agence — Expo configuration.
 *
 * Nothing secret lives here. The API URL comes from the EAS environment of the build profile
 * (EXPO_PUBLIC_API_URL, see README), never from the code. EAS_PROJECT_ID is the public id of the
 * EAS project (push tokens), also given by the environment.
 *
 * TODO(design): icon.png, adaptive-icon.png, splash.png and notification-icon.png are placeholders
 * generated from the web logo; the designer delivers the final files (1024 px, adaptive foreground
 * inside the 66 % safe zone, monochrome notification icon).
 */
const CAMERA = "La caméra sert à photographier les passeports des voyageurs et les reçus de paiement. Les photos sont envoyées au dossier et ne sont jamais gardées dans votre galerie.";
const FACE_ID = "Face ID déverrouille l'application Follow Me Agence sans retaper votre mot de passe.";

// Projet EAS (identifiant public, lié par `eas init`) : notifications push et EAS Update.
// EAS_PROJECT_ID peut le remplacer (autre projet, tests).
const EAS_PROJECT_ID = 'c59e55bc-4d6d-4b6a-8eca-26f665eafce2';
const projectId = process.env.EAS_PROJECT_ID || EAS_PROJECT_ID;

const config: ExpoConfig = {
  name: 'Follow Me Agence',
  slug: 'follow-me-agence',
  // Compte Expo propriétaire du projet (la session a accès à plusieurs comptes).
  owner: 'oneiroteams-team',
  scheme: 'fmtagence',
  version: '1.0.0',
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  icon: './assets/icon.png',
  backgroundColor: '#FFFFFF',
  // EAS Update (OTA JavaScript fixes) on the channels of eas.json (preview, production). Off
  // without an EAS project id (local builds); the app then reloads with React Native in dev.
  runtimeVersion: { policy: 'appVersion' },
  updates: projectId ? { url: `https://u.expo.dev/${projectId}`, enabled: true, checkAutomatically: 'ON_LOAD', fallbackToCacheTimeout: 0 } : { enabled: false },
  ios: {
    bundleIdentifier: 'ma.followmetravel.agence',
    supportsTablet: true,
    buildNumber: '1',
    infoPlist: {
      NSCameraUsageDescription: CAMERA,
      NSFaceIDUsageDescription: FACE_ID,
      ITSAppUsesNonExemptEncryption: false,
      ExpoLocalization_supportsRTL: true,
    },
  },
  android: {
    package: 'ma.followmetravel.agence',
    adaptiveIcon: { foregroundImage: './assets/adaptive-icon.png', backgroundColor: '#FFFFFF' },
    permissions: ['android.permission.CAMERA', 'android.permission.USE_BIOMETRIC', 'android.permission.USE_FINGERPRINT'],
    blockedPermissions: ['android.permission.RECORD_AUDIO', 'android.permission.READ_EXTERNAL_STORAGE', 'android.permission.WRITE_EXTERNAL_STORAGE'],
    // Android backups would copy the offline queue and the query cache off the phone.
    allowBackup: false,
  },
  plugins: [
    'expo-secure-store',
    'expo-font',
    ['expo-camera', { cameraPermission: CAMERA, recordAudioAndroid: false }],
    ['expo-local-authentication', { faceIDPermission: FACE_ID }],
    ['expo-localization', { supportsRTL: true }],
    ['expo-notifications', { icon: './assets/notification-icon.png', color: '#E8630A' }],
    'expo-updates',
    ['expo-splash-screen', { image: './assets/splash.png', resizeMode: 'contain', backgroundColor: '#FFFFFF', imageWidth: 200, dark: { backgroundColor: '#14110E' } }],
  ],
  extra: {
    apiUrl: process.env.EXPO_PUBLIC_API_URL ?? '',
    requestTimeoutSeconds: 20,
    uploadTimeoutSeconds: 120,
    eas: projectId ? { projectId } : undefined,
  },
};

export default config;
