import { useRef, useState } from 'react';
import { ActivityIndicator, Modal, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import * as FileSystem from 'expo-file-system/legacy';
import { usePreventScreenCapture } from 'expo-screen-capture';
import { Button, IconButton } from '@/components/ui';
import { t } from '@/lib/i18n';
import { passportCrop } from '@/lib/passport';
import { font, gutter } from '@/theme';
import { fitWithin } from '../payments/ReceiptCamera';

/**
 * Passport photo (spec M5 / §8), loaded on demand: the data page is cropped to its frame,
 * re-encoded as JPEG ≤ 1600 px (no EXIF), screenshots are blocked, and the raw camera file is
 * deleted at once. The caller uploads the result then deletes it too: nothing stays on the phone.
 */
export default function PassportCamera({ onDone, onClose }: { onDone: (uri: string) => void; onClose: () => void }) {
  usePreventScreenCapture('passport-scan');
  const insets = useSafeAreaInsets();
  const camera = useRef<CameraView>(null);
  const [permission, request] = useCameraPermissions();
  const [busy, setBusy] = useState(false);

  const shoot = async () => {
    if (!camera.current || busy) return;
    setBusy(true);
    try {
      const pic = await camera.current.takePictureAsync({ quality: 0.9, exif: false, skipProcessing: false });
      if (!pic) return;
      const crop = passportCrop(pic.width, pic.height);
      const resize = fitWithin(crop.width, crop.height);
      const out = await manipulateAsync(pic.uri, [{ crop }, ...(resize ? [{ resize }] : [])], { compress: 0.8, format: SaveFormat.JPEG });
      await FileSystem.deleteAsync(pic.uri, { idempotent: true }).catch(() => undefined);
      onDone(out.uri);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible animationType="slide" onRequestClose={onClose} presentationStyle="fullScreen">
      <View testID="passportCamera.screen" style={{ flex: 1, backgroundColor: '#0F0D0B' }}>
        {permission?.granted ? (
          <CameraView ref={camera} style={{ flex: 1 }} facing="back" />
        ) : (
          <View style={{ flex: 1, justifyContent: 'center', padding: gutter, gap: 16 }}>
            <Text style={[font.body, { color: '#FFFFFF', textAlign: 'center' }]}>{t('camera.permission')}</Text>
            <Button title={t('camera.allow')} onPress={() => void request()} testID="passportCamera.permission.allow" />
          </View>
        )}
        {permission?.granted ? (
          <View pointerEvents="none" style={{ position: 'absolute', top: '30%', start: '5%', end: '5%', aspectRatio: 125 / 88, borderWidth: 2, borderColor: '#FFFFFF', borderRadius: 12 }} />
        ) : null}
        <View style={{ position: 'absolute', top: insets.top + 8, start: 16, end: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <IconButton name="close" label={t('common.close')} testID="passportCamera.header.close" onPress={onClose} />
          <Text style={[font.caption, { color: '#FFFFFF', flex: 1 }]}>{t('scan.frame')}</Text>
        </View>
        {permission?.granted ? (
          <View style={{ position: 'absolute', bottom: insets.bottom + 24, start: gutter, end: gutter }}>
            {busy ? <ActivityIndicator color="#FFFFFF" /> : <Button title={t('camera.shoot')} icon="camera" onPress={shoot} testID="passportCamera.shoot.button" />}
          </View>
        ) : null}
      </View>
    </Modal>
  );
}
